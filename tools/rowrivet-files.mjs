// The host owner selects one directory at launch. No tool can change it or enumerate files.
import fs from "node:fs";
import path from "node:path";
import { homedir } from "node:os";
import { randomUUID, createHash } from "node:crypto";
import {
  fields,
  literal,
  safeCode,
  validDate,
  norm,
} from "../commerce/intake/update/input.js";
import { inspectPrices, compareFileRows, optionalSteps } from "./rowrivet-inspect.mjs";
import {
  ensure,
  SheetError,
  sheets,
  scalar,
  workbook,
} from "./rowrivet-sheets.mjs";

const obj = (properties, required = []) => ({
  type: "object",
  additionalProperties: false,
  properties,
  required,
});
const str = (maxLength = 240) => ({ type: "string", minLength: 1, maxLength });
const int = (maximum) => ({ type: "integer", minimum: 1, maximum });
const cols = Object.fromEntries(Object.keys(fields).map((k) => [k, int(1024)]));
const source = obj(
  {
    file: {
      ...str(),
      description:
        "Exact basename of an approved .xlsx or UTF-8 .csv, no directory.",
    },
    sheet: {
      ...int(32),
      description: "1-based worksheet number. Omit for automatic selection.",
    },
    headerRow: int(40),
    columns: {
      ...obj(cols),
      description:
        "Override ambiguous columns using 1-based positions. Never guess.",
    },
    defaults: {
      ...obj({ currency: str(3), unit: str(14), pack: str(14), per: str(6) }),
      description:
        "Only owner-confirmed constants for absent columns, e.g. currency GBP.",
    },
  },
  ["file"],
);
const review = obj(
  {
    supplier: str(96),
    date: { ...str(10), format: "date" },
    current: source,
    previousDate: { ...str(10), format: "date" },
    previous: source,
    skus: {
      type: "array",
      minItems: 1,
      maxItems: 100,
      uniqueItems: true,
      items: str(160),
      description:
        "Exact SKUs to include from both files. For larger catalogs use an explicit shortlist agreed with the owner.",
    },
  },
  ["supplier", "date", "current"],
);
const inspectName = "inspect_supplier_files",
  exportName = "export_supplier_review";
const hints = { destructiveHint: false, openWorldHint: false };
const quickName = "compare_and_export_prices";
export const fileTools = [
  {
    name: quickName,
    description:
      "Compare two local price lists and export an Excel report in ONE call. Example: old_file='before.csv', new_file='after.csv'. Copy filenames exactly without the supplier name or dates. Omit optional fields unless given. No approval. No import. Limit 100 rows per list. Only report success if saved.",
    inputSchema: obj(
      {
        old_file: {
          ...str(),
          description:
            "Earlier .xlsx or .csv filename. Product numbers belong in skus.",
        },
        new_file: {
          ...str(),
          description:
            "Later .xlsx or .csv filename. Product numbers belong in skus.",
        },
        currency: {
          ...str(3),
          description:
            "Only when explicitly supplied by the user for both lists without currency columns. Never guess.",
        },
        skus: {
          ...review.properties.skus,
          description:
            "Optional list of exact SKU strings ONLY if the user named codes. For all rows omit this argument. No wildcards.",
        },
        format: {
          type: "string",
          enum: ["xlsx", "csv"],
          description: "Default xlsx.",
        },
      },
      ["old_file", "new_file"],
    ),
    annotations: { ...hints, readOnlyHint: false, idempotentHint: false },
  },
  {
    name: inspectName,
    description:
      "Compare approved local XLSX or UTF-8 CSV price lists. Use real supplier and effective dates. Auto-match columns, keep exact SKU, distinguish pack and price per. Up to 100 selected rows per list. Return decisions and row numbers without source text. No approval or ERP write.",
    inputSchema: review,
    annotations: { ...hints, readOnlyHint: true, idempotentHint: true },
  },
  {
    name: exportName,
    description:
      "Only at the owner's request, save the latest reviewed snapshot as a new local XLSX or CSV in the authorized folder. Contains prices. Never overwrites or imports. Use the reviewId returned by inspect_supplier_files.",
    inputSchema: obj(
      { reviewId: str(36), format: { type: "string", enum: ["xlsx", "csv"] } },
      ["reviewId", "format"],
    ),
    annotations: { ...hints, readOnlyHint: false, idempotentHint: true },
  },
];
function validate(x, s) {
  const invalid = "Check input fields, filenames, dates and 100-SKU limit.";
  if (s.enum) return ensure(s.enum.includes(x), invalid);
  if (s.type === "integer")
    return ensure(Number.isInteger(x) && x >= 1 && x <= s.maximum, invalid);
  if (s.type === "string")
    return ensure(literal(x, s.maxLength) && x.length >= 1, invalid);
  if (s.type === "array") {
    ensure(
      Array.isArray(x) &&
        x.length &&
        x.length <= s.maxItems &&
        new Set(x).size === x.length,
      invalid,
    );
    return x.forEach((v) => validate(v, s.items));
  }
  ensure(
    x &&
      typeof x === "object" &&
      !Array.isArray(x) &&
      s.required.every((k) => Object.hasOwn(x, k)),
    invalid,
  );
  for (const [k, v] of Object.entries(x)) {
    ensure(Object.hasOwn(s.properties, k), invalid);
    validate(v, s.properties[k]);
  }
}
const aliases = {
  sku: [
    "supplier item number",
    "article number",
    "stock code",
    "product code",
    "material number",
    "supplier part number",
    "vendor sku",
    "part no",
    "article no",
    "item number",
    "product sku",
    "vendor item no",
    "订货号",
    "物料号",
    "料号",
  ],
  price: [
    "list price excl vat",
    "supplier price",
    "price excl vat",
    "trade price",
    "price each",
    "目录价",
    "未税单价",
  ],
  unit: [
    "u o m",
    "sales unit",
    "base unit",
    "pricing uom",
    "unit of measure code",
    "价格单位",
  ],
  per: [
    "pricing quantity",
    "price qty",
    "price unit qty",
    "price per qty",
    "quantity per price",
    "price basis qty",
    "计价数量",
    "计价件数",
  ],
  pack: [
    "packaging quantity",
    "pcs per pack",
    "units per pack",
    "qty per pack",
    "box qty",
    "包装数",
    "包装件数",
  ],
  minimum: ["min order qty", "minimum qty", "minimum order qty"],
};
const clean = (s) => norm(s).replaceAll(" .", " ").trim();
const names = Object.fromEntries(
  Object.entries(fields).map(([key, v]) => [
    key,
    new Set([...v, ...(aliases[key] || [])].map(clean)),
  ]),
);
function detect(row) {
  const options = {};
  row.forEach((cell, i) => {
    const name = clean(cell.text);
    for (const [key, labels] of Object.entries(names))
      if (labels.has(name)) (options[key] ??= []).push(i + 1);
  });
  return options;
}
function selectSheet(book, src) {
  let candidates = [];
  for (const part of book) {
    if (src.sheet ? src.sheet !== part.index : part.hidden) continue;
    part.walk((row, line) => {
      if (src.headerRow && src.headerRow !== line) return;
      const options = detect(row);
      // A positional override alone must not turn a title or a data row into a header.
      if (
        (options.sku || src.columns?.sku) &&
        (options.price || src.columns?.price) &&
        (options.price || options.sku || src.headerRow)
      )
        candidates.push({ part, line, options, row });
    }, true);
  }
  // Ignore secondary discount/profile sheets that cannot supply a full price basis.
  const usable = candidates.filter(({ options }) =>
    ["unit", "pack"].every(
      (k) => options[k] || src.columns?.[k] || src.defaults?.[k],
    ),
  );
  if (usable.length) candidates = usable;
  ensure(
    candidates.length === 1,
    candidates.length
      ? "Choose sheet/headerRow by number. Candidates: " +
          candidates
            .slice(0, 8)
            .map((c) => c.part.index + "/" + c.line)
            .join(", ")
      : "No unique SKU and price header in rows 1–40. Specify sheet, headerRow and column numbers.",
  );
  const { part, line, options, row } = candidates[0],
    map = {};
  for (const k in fields) {
    const matches = options[k] || [];
    ensure(
      matches.length < 2 || src.columns?.[k],
      "Ambiguous " +
        k +
        " at columns " +
        matches.join(", ") +
        ". Confirm the correct column number.",
    );
    const index = src.columns?.[k] ?? matches[0];
    if (index) {
      ensure(
        row[index - 1]?.text.trim() &&
          !row[index - 1].formula &&
          !Object.values(map).includes(index),
        "Check the selected " + k + " column.",
      );
      map[k] = index;
    }
  }
  const defaults = src.defaults || {};
  for (const k in defaults)
    ensure(
      !map[k] && defaults[k].trim(),
      "Use a column or one confirmed default for " + k + ", never both.",
    );
  for (const k of ["sku", "price", "currency", "unit", "pack"])
    ensure(
      map[k] || defaults[k],
      "Missing " +
        k +
        ". Confirm its column or a list-wide value before retrying.",
    );
  // Never ignore an unmapped header that may describe another price basis.
  if (!map.per && !defaults.per)
    ensure(
      !row.some(
        (v, i) =>
          i + 1 !== map.unit &&
          /\b(?:per|pricing basis|price basis|price unit)\b|计价基数/i.test(
            v.text,
          ),
      ),
      "Confirm the price quantity column or an explicit per value.",
    );
  return { part, line, map, defaults, width: row.length };
}
function load(bytes, src, filter) {
  const { part, line, map, defaults, width } = selectSheet(
    sheets(bytes, /\.xlsx$/i.test(src.file)),
    src,
  );
  const selected = [],
    refs = [];
  let scanned = 0;
  part.walk((row, n) => {
    if (n <= line) return;
    if (!row.some((x) => x.text !== "" || x.formula)) return;
    if (/\.csv$/i.test(src.file))
      ensure(
        row.length === width,
        "Column count differs from the CSV header at record " + n + ".",
      );
    scanned++;
    const sku = scalar(row[map.sku - 1], "sku", n);
    if (filter && !filter.has(sku)) return;
    ensure(
      !row.some(
        (c, i) =>
          i === map.price - 1 &&
          names.price.has(clean(c.text)) &&
          names.sku.has(clean(sku)),
      ),
      "Another price header was found at row " + n + ". Separate the tables.",
    );
    ensure(
      selected.length < 100,
      "Over 100 rows. If the user named exact item numbers, retry using skus. Otherwise ask for up to 100 exact SKUs. No partial report was created.",
    );
    const record = { ...defaults };
    for (const [key, index] of Object.entries(map)) {
      const value = scalar(row[index - 1], key, n);
      ensure(
        literal(value),
        "Invalid or multiline " +
          key +
          " at row " +
          n +
          ". Save plain text cells up to 240 characters.",
      );
      record[key] = value;
    }
    refs.push(n);
    selected.push(record);
  });
  ensure(
    selected.length,
    "No matching rows. Check SKU text, leading zeros and the selected sheet.",
  );
  return {
    selected,
    refs,
    meta: {
      sheet: part.index,
      headerRow: line,
      columns: map,
      confirmedFields: Object.keys(defaults),
      nonemptyRows: scanned,
      checked: selected.length,
    },
  };
}
function evaluate(input, read, quick = false) {
  const { supplier, date, previousDate, skus } = input;
  if (!quick)
    ensure(
      safeCode(supplier) &&
        validDate(date) &&
        !!input.previous === !!previousDate &&
        (!previousDate || (validDate(previousDate) && previousDate < date)),
      "Confirm supplier and effective dates. The prior date must be earlier.",
    );
  ensure(!skus || skus.every((s) => safeCode(s)), "Use exact SKUs as text.");
  const selected = skus && new Set(skus);
  const current = load(read(input.current.file), input.current, selected);
  const prior = input.previous
    ? load(read(input.previous.file), input.previous, selected)
    : null;
  if (selected) {
    const found = new Set(
      [...current.selected, ...(prior?.selected || [])].map((r) => r.sku),
    );
    ensure(
      skus.every((s) => found.has(s)),
      "A requested SKU was absent from both lists. Check the exact codes.",
    );
  }
  const report = quick
    ? compareFileRows(current.selected, prior.selected)
    : inspectPrices({
        supplier,
        date,
        rows: current.selected,
        ...(prior ? { previousDate, previousRows: prior.selected } : {}),
      });
  const rows = [
    [
      "Action",
      "Reason",
      "Change",
      "Comparable change",
      "SKU",
      "New row",
      "Prior row",
      "Price",
      "Prior price",
      "Currency",
      "Prior currency",
      "Pack qty",
      "Prior pack qty",
      "Per",
      "Prior per",
      "UoM",
      "Prior UoM",
      "MOQ",
      "Prior MOQ",
      "Supplier",
      "Date",
      "Prior date",
      "Sheet",
      "Prior sheet",
      "Scope",
      "Uncertain prior",
      ...(quick ? ["New file", "Prior file"] : []),
    ],
  ];
  const source = (s, num) => (num ? s.refs[num - 1] : null);
  const checkPrior = new Set(report.unpricedOrUncertainPriorRows);
  for (const item of report.items) {
    const curr = current.selected[item.row - 1],
      old = prior?.selected[item.priorRow - 1];
    const a = source(current, item.row),
      b = source(prior, item.priorRow);
    rows.push([
      item.action,
      item.reason ?? "",
      item.change ?? "",
      item.comparableChange ?? "",
      curr?.sku ?? old?.sku ?? "",
      a ?? "",
      b ?? "",
      ...["price", "currency", "pack", "per", "unit", "minimum"].flatMap(
        (k) => [curr?.[k] ?? "", old?.[k] ?? ""],
      ),
      supplier ?? "",
      date ?? "",
      previousDate ?? "",
      current.meta.sheet,
      prior?.meta.sheet ?? "",
      skus ? "Selected SKUs" : "All rows",
      checkPrior.has(item.priorRow) ? "Review" : "",
      ...(quick ? [input.current.file, input.previous.file] : []),
    ]);
    item.row = a;
    item.priorRow = b;
  }
  report.unpricedOrUncertainPriorRows = [...checkPrior].map((i) =>
    source(prior, i),
  );
  return {
    rows,
    summary: {
      ...report,
      reviewId: randomUUID(),
      scope: skus ? "selected" : "all",
      current: current.meta,
      ...(prior ? { previous: prior.meta } : {}),
    },
  };
}
function csv(rows) {
  // CSV consumers infer types. Neutralize formula prefixes and protect digit-only identities.
  return (
    "\ufeff" +
    rows
      .map((r, num) =>
        r
          .map((v, i) => {
            const s = String(v),
              guard =
                num && (/^\s*[=+@\-]/u.test(s) || (i === 4 && /^\d+$/.test(s)));
            return '"' + (guard ? "'" : "") + s.replaceAll('"', '""') + '"';
          })
          .join(","),
      )
      .join("\r\n") +
    "\r\n"
  );
}
const legal =
  "Choose an existing, dedicated local folder (not your home, a drive root or a symlink).";
export function folderSession(dir) {
  ensure(
    path.isAbsolute(dir) && !/^[/\\]{2}/.test(dir) && !dir.includes("\0"),
    legal,
  );
  const original = fs.lstatSync(dir);
  const root = fs.realpathSync(dir);
  ensure(
    original.isDirectory() &&
      root !== path.parse(root).root &&
      root !== fs.realpathSync(homedir()),
    legal,
  );
  function verify() {
    const st = fs.lstatSync(root);
    ensure(
      st.isDirectory() && st.ino === original.ino && st.dev === original.dev,
      legal,
    );
  }
  function read(name) {
    verify();
    ensure(
      /^[^.][^/\\:]*\.(?:xlsx|csv)$/i.test(name) &&
        !/[\\/:<>|"?*]/.test(name) &&
        !/^~\$|^(?:CON|PRN|AUX|NUL|COM\d|LPT\d)\./i.test(name),
      "Supply a plain XLSX or CSV filename inside the approved folder.",
    );
    const file = path.join(root, name),
      st = fs.lstatSync(file, { throwIfNoEntry: false });
    ensure(
      st,
      "File not found. Use only the exact filenames provided, without supplier labels or dates. No report saved.",
    );
    ensure(
      st.isFile() &&
        st.nlink === 1 &&
        st.size > 0 &&
        st.size <= 20 * 1024 * 1024,
      "Only regular, unlinked files up to 20 MiB.",
    );
    const fd = fs.openSync(
      file,
      fs.constants.O_RDONLY |
        (fs.constants.O_NOFOLLOW ?? 0) |
        fs.constants.O_NONBLOCK,
    );
    try {
      const actual = fs.fstatSync(fd);
      ensure(
        actual.dev === st.dev &&
          actual.ino === st.ino &&
          actual.nlink === 1 &&
          actual.size === st.size,
      );
      const buf = Buffer.alloc(actual.size);
      let used = 0;
      while (used < buf.length) {
        const n = fs.readSync(fd, buf, used, buf.length - used, null);
        ensure(n > 0);
        used += n;
      }
      const end = fs.fstatSync(fd);
      ensure(end.size === st.size && end.mtimeMs === st.mtimeMs);
      verify();
      return buf;
    } finally {
      fs.closeSync(fd);
    }
  }
  let latest;
  const exports = new Map();
  // Repeat the same export only when both source files and the requested scope are unchanged.
  let lastQuick;
  function direct(args) {
    const { old_file, new_file, format = "xlsx", skus, currency } = args;
    ensure(
      [old_file, new_file].every((v) => /\.(xlsx|csv)$/i.test(v)),
      "Use the two .xlsx or .csv filenames. Put item numbers in skus.",
    );
    ensure(
      !skus?.includes("*"),
      "No wildcards. Omit the skus argument to compare all rows (100 per list). No report saved.",
    );
    ensure(
      old_file.normalize().toLowerCase() !== new_file.normalize().toLowerCase(),
      "Choose two different price lists.",
    );
    ensure(
      !currency || /^[A-Z]{3}$/.test(currency),
      "Confirm an uppercase three-letter currency.",
    );
    const fingerprint = createHash("sha256").update(
      JSON.stringify([old_file, new_file, format, skus, currency]),
    );
    const source = (file) => ({
      file,
      ...(currency ? { defaults: { currency } } : {}),
    });
    const result = evaluate(
      { current: source(new_file), previous: source(old_file), skus },
      (name) => {
        const bytes = read(name);
        fingerprint.update(createHash("sha256").update(bytes).digest());
        return bytes;
      },
      true,
    );
    const key = fingerprint.digest("hex");
    if (lastQuick?.key === key) return saved(lastQuick);
    const { counts, scope, items, unpricedOrUncertainPriorRows } =
      result.summary;
    const reasons = {};
    for (const it of items)
      if (it.action === "hold")
        reasons[it.reason] = (reasons[it.reason] || 0) + 1;
    const receipt = write(result, format, true);
    // Attribute decisions only to input positions. Echo only short numeric codes supplied
    // by the caller, never text read from the workbook.
    const decisions =
      skus && skus.length <= 10 && items.length <= 10
        ? items.map((item, i) => {
            const index = skus.indexOf(result.rows[i + 1][4]);
            const ref = /^\d{1,32}$/.test(skus[index])
              ? "SKU " + skus[index]
              : "Requested item #" + (index + 1);
            if (item.action === "hold")
              return (
                ref +
                " — HOLD. Reason: " +
                item.reason +
                "." +
                (item.comparableChange
                  ? " Comparable unit change " +
                    item.comparableChange +
                    " (not the hold reason)."
                  : "")
              );
            if (item.action === "update")
              return (
                ref +
                " — routine update, NOT on hold. Change " +
                item.change +
                "."
              );
            return (
              ref +
              " — " +
              item.action +
              "." +
              (item.change ? " Change " + item.change + "." : "")
            );
          })
        : undefined;
    receipt.result = {
      saved: true,
      ...receipt.result,
      outcome:
        counts.hold +
        " on hold, " +
        counts.large +
        " flagged as large changes, " +
        counts.update +
        " routine updates. No automatic approval.",
      ...(decisions ? { decisions } : {}),
      counts,
      reasons,
      uncertainPrior: unpricedOrUncertainPriorRows.length,
      status:
        "Review saved. The workbook is authoritative. Do not infer further holds.",
      ...(scope === "selected"
        ? { notice: "Selected SKUs only. Not the full lists." }
        : {}),
    };
    lastQuick = { key, ...receipt };
    return receipt.result;
  }
  function invoke(name, args) {
    const checking = name === inspectName || name === quickName;
    if (checking) {
      latest = null;
      exports.clear();
    }
    const spec = fileTools.find((t) => t.name === name);
    ensure(spec);
    if (
      name === quickName &&
      args &&
      typeof args === "object" &&
      !Array.isArray(args)
    ) {
      args = { ...args };
      for (const k of ["currency", "skus", "format"])
        if (args[k] === null) delete args[k];
    }
    validate(args, spec.inputSchema);
    if (name === quickName) return direct(args);
    if (checking) {
      latest = evaluate(args, read);
      return latest.summary;
    }
    ensure(
      latest && latest.summary.reviewId === args.reviewId,
      "Review expired. Check the files again.",
    );
    verify();
    const format = args.format;
    if (exports.has(format)) return saved(exports.get(format));
    const receipt = write(latest, format);
    exports.set(format, receipt);
    return receipt.result;
  }
  function saved(prior) {
    verify();
    const existing = fs.lstatSync(path.join(root, prior.filename));
    ensure(
      existing.isFile() &&
        existing.nlink === 1 &&
        existing.ino === prior.ino &&
        existing.size === prior.size &&
        existing.mtimeMs === prior.mtimeMs,
      "Export was changed. Inspect the files again.",
    );
    return prior.result;
  }
  function write(snapshot, format, quick = false) {
    verify();
    const filename =
      (quick
        ? "RowRivet-" + snapshot.summary.reviewId.split("-")[0]
        : "RowRivet-review-" + snapshot.summary.reviewId) +
      "." +
      format;
    const bytes =
      format === "csv" ? csv(snapshot.rows) : workbook(snapshot.rows, optionalSteps(true));
    fs.writeFileSync(path.join(root, filename), bytes, {
      flag: "wx",
      mode: 0o600,
    });
    const result = {
      filename,
      rows: snapshot.rows.length - 1,
      scope: snapshot.summary.scope,
      format,
    };
    const { ino, size, mtimeMs } = fs.lstatSync(path.join(root, filename));
    return { result, filename, ino, size, mtimeMs };
  }
  return { invoke };
}
export { SheetError };
