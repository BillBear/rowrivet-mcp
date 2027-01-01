// Only scalar text enters the workflow. No formula execution, file upload or type coercion.
export const MAX_ROWS = 20000;
export const MAX_CHARS = 4000000;
export const fields = {
  sku: [
    "Supplier SKU",
    "SKU",
    "supplier code",
    "article",
    "item code",
    "part number",
    "mpn",
    "code",
    "catalog number",
    "货号",
    "供应商货号",
  ],
  price: ["List price", "price", "unit price", "list", "标价", "价格", "单价"],
  currency: ["Currency", "curr", "ccy", "ISO currency", "币种", "货币"],
  pack: [
    "Pack qty",
    "pack",
    "pack quantity",
    "package quantity",
    "pack size",
    "unit size",
    "包装数量",
    "包装",
  ],
  unit: [
    "Price unit",
    "unit",
    "uom",
    "unit of measure",
    "basis",
    "price basis",
    "计价单位",
    "单位",
  ],
  per: ["Per", "price per", "price quantity", "prices per", "计价基数"],
  description: [
    "Description",
    "name",
    "item description",
    "product name",
    "品名",
    "描述",
  ],
  minimum: [
    "Minimum order",
    "min order qty",
    "minimum order quantity",
    "moq",
    "起订量",
  ],
  barcode: ["Barcode", "GTIN", "EAN", "UPC", "EAN13", "条码"],
  internal: [
    "Internal SKU",
    "ERP ID",
    "internal id",
    "item id",
    "your sku",
    "internal code",
    "内部货号",
  ],
};
const unsafe =
  /[\x00-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff\ufffe\uffff]/u;
export function literal(x, max = 240) {
  return (
    typeof x === "string" &&
    x.length <= max &&
    !unsafe.test(x) &&
    x.isWellFormed()
  );
}
export function safeCode(x) {
  return (
    literal(x, 160) &&
    x.trim() === x &&
    x !== "" &&
    !/^[=+\-@]/.test(x) &&
    !/^\d+(?:[.,]\d+)?e[+-]?\d+$/i.test(x)
  );
}
export function validDate(s) {
  if (typeof s !== "string" || !/^20\d\d-\d\d-\d\d$/.test(s)) return false;
  const stamp = Date.parse(s + "T00:00:00Z");
  return (
    Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === s
  );
}
export function must(ok, en, cn) {
  if (!ok) {
    const e = new Error(en);
    e.zh = cn;
    throw e;
  }
}
export const norm = (s) =>
  s
    .trim()
    .toLowerCase()
    .replace(/[\s._/-]+/g, " ");
const scalar = (s) => literal(s) && !/^"(?:.*)"$/u.test(s);
// Excel tab-delimited copy, or CSV with quotes and doubled quotes. Embedded line
// breaks are rejected so source row references always match the pasted sheet.
function split(line, sep, at) {
  if (!line.includes('"')) return line.split(sep);
  const cells = [];
  let value = "",
    quote = false,
    closed = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quote) {
      if (c !== '"') value += c;
      else if (line[i + 1] === '"') {
        i++;
        value += '"';
      } else {
        closed = true;
        quote = false;
      }
    } else if (c === sep) {
      cells.push(value);
      value = "";
      closed = false;
    } else if (c === '"' && !value && !closed) {
      quote = true;
    } else if (!closed && (c !== '"' || sep === "\t")) value += c;
    else {
      quote = true;
      break;
    }
  }
  must(
    !quote,
    "Row " + at + " has unmatched quotes or more than one line in a cell.",
    "第 " + at + " 行有未配对的引号或单元格换行。",
  );
  cells.push(value);
  return cells;
}
export function headerFor(text) {
  const first = text
    .slice(0, 8192)
    .split(/[\r\n]/, 1)[0]
    .replace(/^\ufeff/, "");
  const sep = first.includes("\t") ? "\t" : ",";
  const heads = split(first, sep, 1);
  must(
    heads.length >= 2 &&
      heads.length <= 28 &&
      heads.every(
        (h) => literal(h, 80) && h.trim() && !/^[=+\-@]/.test(h.trim()),
      ),
    "Include a header row with 2–28 named columns. Copy complete columns from Excel.",
    "请从 Excel 复制带表头的 2 到 28 列，每列均需有名称。",
  );
  must(
    new Set(heads.map(norm)).size === heads.length,
    "Give each column a unique name.",
    "请确保每列表头的名称唯一。",
  );
  return { heads, sep };
}
export function table(text, limit = MAX_ROWS) {
  must(
    typeof text === "string" && text.length <= MAX_CHARS && text.trim(),
    "Paste a list with a header, up to 4 million characters.",
    "请粘贴含表头的清单，最多 400 万字符。",
  );
  const { heads, sep } = headerFor(text);
  const lines = text
    .replace(/\r\n?/g, "\n")
    .replace(/\n$/, "")
    .split("\n", limit + 2);
  must(
    lines.length >= 2 && lines.length <= limit + 1,
    "Include a header and 1–" +
      limit.toLocaleString("en-US") +
      " data rows. No rows were dropped.",
    "请提供表头和 1 到 " + limit + " 行数据。系统不会截断。",
  );
  const rows = lines.slice(1).map((line, i) => {
    const row = split(line, sep, i + 2);
    must(
      row.length === heads.length && row.every(scalar),
      "Row " +
        (i + 2) +
        " needs " +
        heads.length +
        " cells. Check quotes, hidden characters and the 240-character cell limit.",
      "第 " +
        (i + 2) +
        " 行应有 " +
        heads.length +
        " 列，请检查引号、隐藏字符和单元格长度（最多 240 字符）。",
    );
    return row;
  });
  return { heads, rows };
}
export function infer(heads, saved = {}, labels = fields) {
  const matches = {},
    reused = [];
  for (const [key, names] of Object.entries(labels)) {
    const prior = saved[key];
    const choices = heads.filter((h) => names.some((a) => norm(a) === norm(h)));
    if (prior && heads.includes(prior)) {
      matches[key] = prior;
      reused.push(key);
    } else if (choices.length === 1) matches[key] = choices[0];
  }
  return { matches, reused };
}
export function checkMap(
  heads,
  map,
  required = ["sku", "price"],
  labels = fields,
) {
  must(
    map &&
      typeof map === "object" &&
      !Array.isArray(map) &&
      Object.keys(map).every(
        (k) => Object.hasOwn(labels, k) && heads.includes(map[k]),
      ),
    "Match your columns again. The header has changed.",
    "表头已改变，请重新对应每一列。",
  );
  must(
    required.every((k) => Object.hasOwn(map, k)),
    "Select the missing columns before continuing.",
    "请先选择缺失的列。",
  );
  must(
    new Set(Object.values(map)).size === Object.keys(map).length,
    "One column can only have one meaning.",
    "同一列不能对应两个字段。",
  );
}
export function mapped({ heads, rows }, map) {
  const indexes = Object.entries(map).map(([k, v]) => [k, heads.indexOf(v)]);
  return rows.map((raw, i) => ({
    source: i + 2,
    raw,
    ...Object.fromEntries(indexes.map(([k, j]) => [k, raw[j]])),
  }));
}
export function readList(text, config = {}, previous = {}) {
  const data = table(text),
    auto = infer(data.heads, previous);
  const map = config.map ?? auto.matches;
  checkMap(data.heads, map);
  const defaults = config.defaults ?? {};
  must(
    defaults &&
      typeof defaults === "object" &&
      Object.entries(defaults).every(
        ([k, x]) =>
          ["unit", "pack", "currency"].includes(k) &&
          !(k in map) &&
          literal(x, 14) &&
          x.trim(),
      ),
    "Use a column or a constant for each field, never both.",
    "每个字段只能指定一列或一个固定值。",
  );
  must(
    ["currency", "unit", "pack"].every((k) => map[k] || defaults[k]),
    "Map currency, pack quantity and price unit, or confirm a value for the entire list.",
    "请选择币种、包装数量和计价单位列，或为整表指定已确认的值。",
  );
  for (const k of [
    "per",
    "currency",
    "unit",
    "pack",
    "minimum",
    "barcode",
    "internal",
    "description",
  ]) {
    const needs = data.heads.some((h) =>
      fields[k].some((a) => norm(a) === norm(h)),
    );
    must(
      !needs || !!map[k],
      "Map the " +
        fields[k][0] +
        " column. It affects whether prices can be used.",
      "请对应 " + fields[k][0] + " 列，该字段影响价格能否使用。",
    );
  }
  const reused = auto.reused.filter((k) => map[k] === previous[k]);
  return {
    heads: data.heads,
    map,
    defaults,
    reused,
    rows: mapped(data, map).map((v) => ({ ...defaults, ...v })),
  };
}
