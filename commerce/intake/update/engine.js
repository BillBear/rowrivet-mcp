import { readPrice, priceIssue, provisionalSku } from "../price-rules.js";
import { readList, must, safeCode, validDate, MAX_ROWS } from "./input.js";
import { quoteReview } from "./impact.js";

export const SMALL = 100;
export const PREVIEW_ROWS = 20;
export const thresholds = Object.freeze([5, 10, 15, 20, 25, 30, 50, 100]);
export const defaultThreshold = 20;
export function decimal(n) {
  const v = BigInt(n),
    x = v < 0n ? -v : v;
  const digits = String(x % 10000n)
    .padStart(4, "0")
    .replace(/0{1,2}$/, "");
  return (v < 0n ? "-" : "") + String(x / 10000n) + "." + digits;
}
export function priceBasis(unit, per) {
  const basis = unit.trim().toUpperCase();
  if (per === undefined) return basis;
  if (!/^[1-9]\d{0,5}$/.test(per.trim()) || /^\d/.test(basis)) return "";
  return (per.trim() === "1" ? "" : per.trim() + " ") + basis;
}
// Show the effect of a changed denominator, but never convert the offer
// for approval. Keep the original prices and require the buyer to check.
function basisHint(old, item, note) {
  if (
    note !== "Price unit changed" ||
    old.minimum !== item.minimum ||
    old.description !== item.description ||
    old.internal !== item.internal ||
    old.barcode !== item.barcode
  )
    return;
  const [a, b] = [old, item].map((x) => /^(?:(\d+) )?([A-Z]+)$/.exec(x.unit));
  if (!a || !b || a[2] !== b[2]) return;
  const u = BigInt(a[1] || 1),
    v = BigInt(b[1] || 1);
  const before = BigInt(old.amount),
    after = BigInt(item.amount);
  if (!before || !after) return;
  const change = after * u - before * v;
  const diff =
    ((change < 0n ? -change : change) * 10000n + (before * v) / 2n) /
    (before * v);
  return {
    unit: a[2],
    from: decimal((before + u / 2n) / u),
    to: decimal((after + v / 2n) / v),
    percent:
      (change === 0n ? "" : change > 0n ? "+" : "-") +
      String(diff / 100n) +
      "." +
      String(diff % 100n).padStart(2, "0") +
      "%",
  };
}
export function gtin(s) {
  if (
    typeof s !== "string" ||
    !/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(s) ||
    /^(\d)\1+$/.test(s)
  )
    return false;
  return (
    [...s].reverse().reduce((v, d, i) => v + Number(d) * (i % 2 ? 3 : 1), 0) %
      10 ===
    0
  );
}
// GS1 allows the same company prefix and item reference under different
// packaging indicators. This is a reason to review, never an identity key.
// Only call with a valid check digit. Variable measures (9) are out of scope.
function packageReference(barcode) {
  if (barcode.length < 12) return "";
  const digits = barcode.padStart(14, "0");
  return digits[0] === "9" ? "" : digits.slice(1, 13);
}
function earlierCodes(rows) {
  const exact = new Map(), packages = new Map();
  for (const { sku, barcode } of rows) {
    if (!gtin(barcode)) continue;
    noteKey(exact, barcode.padStart(14, "0"), sku);
    const ref = packageReference(barcode);
    if (!ref) continue;
    const seen = packages.get(ref);
    if (!seen) packages.set(ref, { sku, barcode });
    else if (seen.sku !== sku || seen.barcode !== barcode)
      packages.set(ref, { sku: "", barcode: "" });
  }
  return { exact, packages };
}
export function asItem(x) {
  const currency = x.currency.trim().toUpperCase(),
    unit = priceBasis(x.unit, x.per),
    pack = x.pack.trim();
  const value = readPrice(x.price, currency);
  return {
    sku: x.sku,
    price: x.price,
    currency,
    unit,
    pack,
    description: x.description ?? "",
    minimum: x.minimum ?? "",
    barcode: x.barcode ?? "",
    internal: x.internal ?? "",
    source: x.source,
    ...value,
    basis: [currency, pack, unit],
  };
}
export function itemIssue(x) {
  if (!safeCode(x.sku)) return "Check the exact supplier SKU";
  if (x.internal && !safeCode(x.internal)) return "Check the internal SKU";
  if (x.minimum && !/^[1-9]\d{0,7}$/.test(x.minimum))
    return "Confirm minimum order";
  if (x.barcode && !gtin(x.barcode)) return "Check barcode digits";
  return priceIssue(x, x);
}
function incomplete(x, map) {
  return (
    (map.description && !x.description.trim()
      ? "Check item description"
      : "") ||
    (map.minimum && !x.minimum ? "Confirm minimum order" : "") ||
    (map.barcode && !x.barcode ? "Check barcode digits" : "") ||
    (map.internal && !x.internal ? "Check the internal SKU" : "")
  );
}
function issue(x, old) {
  if (!old) return "";
  const comparison = priceIssue(old, x);
  if (comparison) return comparison;
  if (x.internal !== old.internal && old.internal)
    return "Internal SKU changed";
  if (x.description !== old.description && old.description)
    return "Check item description";
  if (x.minimum !== old.minimum && old.minimum) return "Minimum order changed";
  if (x.barcode !== old.barcode && old.barcode) return "Barcode changed";
  return "";
}
const key = (x) => x.trim().toUpperCase();
function noteKey(map, id, sku) {
  if (!id) return;
  const k = key(id);
  if (map.has(k) && map.get(k) !== sku) map.set(k, null);
  else if (!map.has(k)) map.set(k, sku);
}
function group(incoming, prior) {
  const skuKeys = new Map(),
    erp = new Map(),
    freq = new Map(),
    digits = new Map();
  for (const x of [...prior, ...incoming]) {
    noteKey(skuKeys, x.sku, x.sku);
    noteKey(erp, x.internal, x.sku);
    if (/^\d+$/.test(x.sku))
      noteKey(digits, x.sku.replace(/^0+(?=\d)/, ""), x.sku);
  }
  for (const x of incoming) freq.set(x.sku, 1 + (freq.get(x.sku) || 0));
  return (x) =>
    provisionalSku(x.sku) || (x.internal && provisionalSku(x.internal))
      ? "Confirm the placeholder SKU"
      : freq.get(x.sku) > 1
      ? "Repeated supplier SKU"
      : skuKeys.get(key(x.sku)) === null
        ? "Case or space conflict"
        : digits.get(x.sku.replace(/^0+(?=\d)/, "")) === null
          ? "Check leading zeros"
          : x.internal && erp.get(key(x.internal)) === null
            ? "Internal SKU maps to multiple items"
            : "";
}
function project(x, date) {
  return {
    sku: x.sku,
    price: x.price,
    currency: x.currency,
    unit: x.unit,
    pack: x.pack,
    description: x.description,
    minimum: x.minimum,
    barcode: x.barcode,
    internal: x.internal,
    source: x.source,
    approved: x.approved || date,
  };
}
export function identify(supplier, date) {
  must(
    safeCode(supplier) && supplier.length <= 96 && validDate(date),
    "Enter a supplier name and a valid effective date.",
    "请填写供应商名称和有效的生效日期。",
  );
}
// The optional ERP extract is supplied and confirmed by the operator. It is
// never treated as a previous approval by this application.
function seed(list, date) {
  const items = list.rows.map(asItem),
    duplicate = group(items, []);
  const prior = [],
    unresolved = [];
  for (const x of items) {
    must(
      safeCode(x.sku),
      "Previous list, row " + x.source + " · Fix the supplier SKU first.",
      "旧表第 " + x.source + " 行货号无法识别，请先核实。",
    );
    if (duplicate(x) || itemIssue(x) || incomplete(x, list.map)) {
      unresolved.push({
        source: x.source,
        sku: x.sku,
        internal: safeCode(x.internal) ? x.internal : "",
        ...(gtin(x.barcode) ? { barcode: x.barcode } : {}),
      });
    } else prior.push(project(x, date));
  }
  // Keep the identity of unpriced or ambiguous ERP rows separate from approved
  // prices. A later valid price must never be treated as a brand new product.
  return { prior, unresolved };
}
// File-to-file comparison only. No supplier identity, ledger, approval or inferred dates.
export function compareLists(current, previous) {
  const reference = readList(previous.text, previous);
  return analyze({
    list: readList(current.text, current), reference, priorColumns: reference.map,
    ...seed(reference, ""), threshold: defaultThreshold,
  });
}
export function prepare(input, profile = null) {
  const { supplier, date } = input;
  identify(supplier, date);
  if (profile) {
    must(
      profile.supplier === supplier,
      "Supplier does not match the saved update.",
      "供应商与保存的更新不符。",
    );
    must(
      !input.previous && date > profile.date,
      "Use a later date with this saved update. Do not add a second baseline.",
      "使用保存记录时请选择更晚的日期，不能再提供第二份旧表。",
    );
  }
  const list = readList(input.text, input, profile?.map);
  let prior = profile?.items || [],
    unresolved = profile?.unresolved || [],
    reference = null;
  if (input.previous) {
    must(
      validDate(input.previous.date) && input.previous.date < date,
      "The previous effective date must be earlier.",
      "旧表日期应早于本次生效日期。",
    );
    reference = readList(input.previous.text, input.previous);
    ({ prior, unresolved } = seed(reference, input.previous.date));
  }
  return {
    supplier,
    date,
    list,
    prior,
    reference,
    priorColumns: reference?.map || profile?.map,
    unresolved,
    priorDate: profile?.date || input.previous?.date || "",
    history: profile?.history ?? [],
    threshold: profile?.threshold ?? defaultThreshold,
  };
}
// Threshold comparisons use exact amounts. Rounded display percentages never
// decide whether a row is in the ordinary approval group.
export function setThreshold(r, threshold) {
  must(
    thresholds.includes(threshold),
    "Choose a price alert threshold.",
    "请选择价格变动提醒阈值。",
  );
  let flagged = 0;
  const entries = r.entries.map((e) => {
    if (e.kind !== "change") return e;
    const { amount } = e.old;
    const delta = e.item.amount - amount;
    const basis = BigInt(amount),
      size = BigInt(Math.abs(delta));
    const large = size * 100n >= BigInt(threshold) * basis;
    if (large) flagged++;
    const bp = (size * 10000n + basis / 2n) / basis;
    const percent =
      (delta > 0 ? "+" : "-") +
      (bp
        ? String(bp / 100n) + "." + String(bp % 100n).padStart(2, "0")
        : "<0.01") +
      "%";
    return { ...e, large, percent };
  });
  return { ...r, entries, threshold, flagged };
}
export function analyze(prepared, quotes = null) {
  const { list, prior } = prepared,
    previous = new Map(prior.map((rec) => [rec.sku, asItem(rec)]));
  const incoming = list.rows.map(asItem);
  for (const item of incoming) {
    const was = previous.get(item.sku);
    if (!list.map.internal && was) item.internal = was.internal;
  }
  const blocked = new Set(prepared.unresolved.map((x) => key(x.sku)));
  // A GTIN can rule out an unattended addition. It never supplies a price,
  // internal ID or confirmed replacement. Keep the literal SKU as the only key.
  const earlier = [...prior, ...prepared.unresolved, ...(prepared.carried || [])];
  const { exact, packages } = earlierCodes(earlier);
  // A total loss of SKU overlap can also mean a different identifier column.
  // Never guess a match from adjacent numbers, a similar name or a price.
  const seen = new Set(incoming.map((x) => x.sku));
  // When earlier codes vanish along with their ERP column, a matching
  // neighbour says nothing about a new SKU. Keep verified updates separate.
  let check = "";
  if (!prepared.applied && prior.length) {
    if (!incoming.some((row) => previous.has(row.sku))) check = "columns";
    else if (!list.map.internal && prior.some((row) => row.internal && !seen.has(row.sku)))
      check = "internal";
  }
  // A case and a single piece can share a barcode. Flag first-time additions
  // even when the other line is unpriced. Keep both SKUs and their raw GTINs.
  const incomingCodes = new Map();
  for (const x of incoming)
    if (gtin(x.barcode))
      noteKey(incomingCodes, x.barcode.padStart(14, "0"), x.sku);
  const badReference =
    !prior.length && prepared.unresolved.length > 0 && !prepared.applied;
  const conflict = group(incoming, earlier),
    stats = { add: 0, change: 0, same: 0, held: 0, missing: 0 };
  let matched = 0,
    links = 0,
    shared = 0,
    packaging = 0,
    unmatched = 0;
  const entries = incoming.map((item, i) => {
    const old = previous.get(item.sku),
      source = list.rows[i];
    const code = gtin(item.barcode) ? item.barcode.padStart(14, "0") : "";
    // The only exception is a rejected line with the same, already reviewed
    // SKU and barcode as in this batch. Its sibling was imported successfully.
    const retry = prepared.reviewed?.get(item.sku);
    const priorCode = !old?.barcode && code && !retry
      ? exact.get(code)
      : undefined;
    const sharedCode = !!retry?.shared || incomingCodes.get(code) === null;
    const note =
      conflict(item) ||
      itemIssue(item) ||
      incomplete(item, list.map) ||
      (badReference || blocked.has(key(item.sku))
        ? "Replace the unclear previous reference"
        : "") ||
      (priorCode === null
        ? "Multiple earlier SKUs share this barcode"
        : priorCode !== undefined
          ? "Same barcode as an earlier SKU"
          : "") ||
      (old && !old.barcode && sharedCode
        ? "Confirm a new shared barcode on this SKU"
        : "") ||
      issue(item, old);
    const kind = note
      ? "held"
      : !old
        ? "add"
        : old.amount !== item.amount
          ? "change"
          : "same";
    if (!note && old) {
      matched++;
      if (old.internal && !list.map.internal) links++;
    }
    stats[kind]++;
    // A literal GTIN collision has already been held above. A different
    // level is only a review candidate, with its own explicit opt-in.
    // A shared package goes in this group once, never in ordinary additions.
    const related = kind === "add" && code && !retry
      ? packages.get(packageReference(item.barcode))
      : undefined;
    const pack = retry?.packaging || (related && { ...related, shared: sharedCode });
    let review = {};
    if (kind === "add") {
      if (pack) {
        review = { packaging: pack };
        packaging++;
      } else if (sharedCode) {
        review = { shared: code };
        shared++;
      } else if (check || retry?.unmatched) {
        review = { unmatched: check || retry.unmatched };
        unmatched++;
      }
    }
    return {
      kind,
      item,
      old,
      note,
      ...review,
      ...(priorCode !== undefined && priorCode !== item.sku ? { priorCode } : {}),
      hint: basisHint(old, item, note),
      source: source.source,
    };
  });
  for (const x of prior)
    if (!seen.has(x.sku)) {
      stats.missing++;
      entries.push({
        kind: "missing",
        old: previous.get(x.sku),
        note: "Not supplied. Keep the last approved value.",
      });
    }
  const bySku = new Map(
    entries.filter((e) => e.item).map((e) => [e.item.sku, e]),
  );
  const impact = quotes ? quoteReview(quotes, bySku) : [];
  return setThreshold(
    {
      ...prepared, stats, entries, matched, links, impact, shared, packaging, unmatched,
      checkInternal: !!unmatched && entries.some((e) => e.unmatched === "internal"),
    },
    prepared.threshold,
  );
}
