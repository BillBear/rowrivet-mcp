import { table, mapped, must, infer, checkMap, safeCode } from "./input.js";
import { readPrice } from "../price-rules.js";

const labels = {
  sku: ["Supplier SKU", "SKU", "货号"],
  ref: ["Quote", "Quote ID", "Quote number", "报价单"],
  sale: ["Sell", "Sell price", "Selling price", "售价"],
  qty: ["Qty", "Quantity", "报价数量"],
  currency: ["Currency", "币种"],
  unit: ["Unit", "Price unit", "计价单位"],
  old: ["Old cost", "Old net cost", "旧成本"],
  net: ["New cost", "New net cost", "新成本"],
};
const fixed = (n, digits = 2) => {
  const scale = 10n ** BigInt(digits),
    abs = n < 0n ? -n : n;
  return (
    (n < 0n ? "-" : "") +
    abs / scale +
    "." +
    String(abs % scale).padStart(digits, "0")
  );
};
function roundPct(profit, revenue) {
  const n = profit * 10000n;
  return fixed((n + (n >= 0n ? 1n : -1n) * (revenue / 2n)) / revenue);
}
function money(s, currency) {
  const { cell, amount } = readPrice(s, currency);
  return amount && !cell.conflict ? BigInt(amount) : null;
}
export function prepareQuotes({ text, target, confirmed }) {
  must(
    confirmed === true,
    "Confirm that quote amounts use actual costs on the same tax and price basis.",
    "请先确认报价使用相同税费与计价口径下的实际净成本。",
  );
  must(
    typeof target === "string" && /^\d{1,2}(?:\.\d{1,2})?$/.test(target),
    "Enter a margin target between 0 and 99.99%.",
    "毛利率目标范围为 0 到 99.99%。",
  );
  const x = table(text),
    { matches } = infer(x.heads, {}, labels);
  checkMap(x.heads, matches, Object.keys(labels), labels);
  must(
    x.heads.length === Object.keys(labels).length,
    "Use exactly the eight quote columns shown.",
    "报价单只需使用所列八个字段。",
  );
  return { target, rows: mapped(x, matches) };
}
// Integer ten-thousandths of a currency unit. Never derive net cost from a
// published list price. No aggregation across currencies or overlapping quotes.
export function quoteReview({ rows, target }, bySku) {
  const [whole, fraction = ""] = target.split(".");
  const threshold = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
  const set = new Set(),
    dupes = new Set();
  for (const r of rows) {
    const k = JSON.stringify([r.ref.toUpperCase(), r.sku.toUpperCase()]);
    if (set.has(k)) dupes.add(k);
    set.add(k);
  }
  return rows.map((r) => {
    const row = bySku.get(r.sku);
    const out = {
      source: r.source,
      sku: r.sku,
      ref: r.ref,
      currency: r.currency,
      qty: r.qty,
      unit: r.unit,
      target,
      sale: r.sale,
      old: r.old,
      net: r.net,
    };
    const hold = (note) => ({ ...out, status: "hold", note });
    if (!safeCode(r.ref) || !safeCode(r.sku))
      return hold("Check quote and supplier SKU");
    if (dupes.has(JSON.stringify([r.ref.toUpperCase(), r.sku.toUpperCase()])))
      return hold("Repeated item on this quote");
    if (row?.unmatched) return hold("Check supplier codes in both lists");
    if (row?.packaging) return hold("Check the packaging level before using this cost");
    if (row?.shared) return hold("Confirm the pack and price unit for this shared barcode");
    if (!row || row.kind === "held" || row.kind === "missing")
      return hold("No clear supplier match");
    if (r.currency !== row.item.currency || r.unit !== row.item.unit)
      return hold("Confirm currency and price unit");
    if (!/^[1-9]\d{0,7}$/.test(r.qty))
      return hold("Confirm the quantity in price units");
    const before = money(r.old, r.currency),
      after = money(r.net, r.currency),
      sell = money(r.sale, r.currency);
    if (!before || !after || !sell)
      return hold("Actual old cost, new cost and selling price required");
    if (before >= 5n * after || after >= 5n * before)
      return hold("Check cost basis");
    const profit = sell - after,
      below = profit * 10000n < threshold * sell;
    // Ceiling in cents avoids a proposed selling price below the requested margin.
    const cents = (after * 100n + 9999n - threshold) / (10000n - threshold);
    return {
      ...out,
      status: profit < 0n ? "loss" : below ? "below" : "ok",
      before: roundPct(sell - before, sell),
      after: roundPct(profit, sell),
      delta: fixed((before - after) * BigInt(r.qty), 4),
      suggested: fixed(cents),
      note: "",
    };
  });
}
