// Read only selected, bounded in-memory parts. Never unpack workbook paths on disk.
import { inflateRawSync, crc32 } from "node:zlib";
import { Papa, SaxesParser, zipSync } from "./rowrivet-codecs.mjs";

export class SheetError extends Error {}
export function ensure(
  ok,
  msg = "Unsupported or damaged spreadsheet. Save a plain XLSX or UTF-8 CSV.",
) {
  if (!ok) throw new SheetError(msg);
}
const utf8 = new TextDecoder("utf-8", { fatal: true });
const MiB = 1024 * 1024;
const standard = "http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel =
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
function parts(buf) {
  const u16 = (i) => buf.readUInt16LE(i),
    u32 = (i) => buf.readUInt32LE(i);
  let end = buf.length - 22;
  while (end >= Math.max(0, buf.length - 65557) && u32(end) !== 0x06054b50)
    end--;
  ensure(
    end >= 0 &&
      u32(end) === 0x06054b50 &&
      end + 22 + u16(end + 20) === buf.length &&
      u32(end + 4) === 0,
  );
  let pos = u32(end + 16),
    total = 0;
  const base = pos,
    count = u16(end + 10),
    index = new Map();
  ensure(
    count > 0 &&
      count <= 512 &&
      count === u16(end + 8) &&
      pos + u32(end + 12) === end,
  );
  for (let i = 0; i < count; i++) {
    ensure(pos + 46 <= end && u32(pos) === 0x02014b50);
    const mode = u16(pos + 10),
      size = u32(pos + 24),
      packed = u32(pos + 20),
      off = u32(pos + 42),
      n = u16(pos + 28),
      crc = u32(pos + 16);
    const name = utf8.decode(buf.subarray(pos + 46, pos + 46 + n));
    total += size;
    ensure(
      size <= 64 * MiB &&
        total <= 128 * MiB &&
        !(u16(pos + 8) & 1) &&
        [0, 8].includes(mode) &&
        !index.has(name) &&
        !name.includes("..") &&
        !/vbaProject\.bin$/i.test(name),
    );
    ensure(
      off + 30 <= base &&
        u32(off) === 0x04034b50 &&
        mode === u16(off + 8) &&
        u16(off + 6) === u16(pos + 8) &&
        u16(off + 26) === n &&
        utf8.decode(buf.subarray(off + 30, off + 30 + n)) === name,
    );
    const start = off + 30 + n + u16(off + 28);
    ensure(start + packed <= base);
    index.set(name, () => {
      const src = buf.subarray(start, start + packed);
      const data = mode
        ? inflateRawSync(src, { maxOutputLength: size || 1 })
        : src;
      ensure(data.length === size && crc32(data) === crc);
      return utf8.decode(data);
    });
    pos += 46 + n + u16(pos + 30) + u16(pos + 32);
  }
  ensure(pos === end);
  return (name, optional = false) => {
    ensure(index.has(name) || optional);
    return index.get(name)?.();
  };
}
const stop = Symbol("header scan complete");
function xml(text, start, close, chunk) {
  if (text === undefined) return;
  ensure(!/<!DOCTYPE|<!ENTITY/i.test(text));
  let depth = 0;
  const parser = new SaxesParser();
  parser.on("opentag", (t) => {
    ensure(++depth <= 48);
    start(t.name, t.attributes);
  });
  parser.on("closetag", (t) => {
    depth--;
    close?.(t.name);
  });
  if (chunk) {
    parser.on("text", chunk);
    parser.on("cdata", chunk);
  }
  try {
    parser.write(text).close();
  } catch (err) {
    if (err !== stop) throw err;
  }
}
function col(s) {
  let i = 0;
  for (const c of s) i = i * 26 + c.charCodeAt(0) - 64;
  return i;
}
function excel(buf) {
  const read = parts(buf),
    sheets = [],
    links = new Map(),
    strings = [],
    formats = new Map(),
    styles = [];
  xml(read("xl/_rels/workbook.xml.rels"), (n, a) => {
    if (n === "Relationship" && a.Type?.endsWith("/worksheet")) {
      ensure(
        !a.TargetMode &&
          /^\/?(?:xl\/)?worksheets\/[a-zA-Z0-9_-]+\.xml$/.test(a.Target) &&
          !links.has(a.Id),
      );
      links.set(a.Id, a.Target.replace(/^\/?(?:xl\/)?/, "xl/"));
    }
  });
  xml(read("xl/workbook.xml"), (n, a) => {
    if (n === "sheet") {
      const target = links.get(a["r:id"]);
      ensure(
        target &&
          !sheets.some((s) => s.target === target) &&
          sheets.length < 32,
      );
      sheets.push({ target, hidden: !!a.state && a.state !== "visible" });
    }
  });
  ensure(sheets.length);
  let value,
    inside = false,
    phonetic = false;
  xml(
    read("xl/sharedStrings.xml", true),
    (n) => {
      if (n === "si") value = "";
      if (n === "rPh") phonetic = true;
      if (n === "t" && !phonetic) inside = true;
    },
    (n) => {
      if (n === "t") inside = false;
      if (n === "rPh") phonetic = false;
      if (n === "si") {
        ensure(strings.length < 600000);
        strings.push(value);
      }
    },
    (t) => {
      if (inside) value += t;
    },
  );
  let xf = false;
  xml(
    read("xl/styles.xml", true),
    (n, a) => {
      if (n === "numFmt") formats.set(+a.numFmtId, a.formatCode);
      if (n === "cellXfs") xf = true;
      if (xf && n === "xf") styles.push(Number(a.numFmtId || 0));
    },
    (n) => {
      if (n === "cellXfs") xf = false;
    },
  );
  return sheets.map(({ target, hidden }, ix) => ({
    index: ix + 1,
    hidden,
    walk(visit, head = false) {
      let row = 0,
        cells,
        cell,
        c = 0,
        grab = false,
        reads = 0;
      xml(
        read(target),
        (n, a) => {
          if (n === "row") {
            const next = +(a.r || row + 1);
            ensure(
              !cells && Number.isInteger(next) && next > row && next <= 1048576,
            );
            if (head && next > 40) throw stop;
            row = next;
            cells = [];
            c = 0;
          } else if (n === "c") {
            const ref = a.r && /^([A-Z]{1,3})([1-9]\d*)$/.exec(a.r);
            ensure(cells && !cell && (!a.r || (ref && +ref[2] === row)));
            const next = ref ? col(ref[1]) : c + 1;
            ensure(next > c && next <= 1024 && ++reads <= 2500000);
            c = next;
            cell = { text: "", type: a.t || "n", style: +(a.s || 0) };
          } else if (cell && n === "f") cell.formula = true;
          else if (cell && (n === "v" || n === "t")) grab = true;
        },
        (n) => {
          if (n === "t" || n === "v") grab = false;
          if (n === "c") {
            if (cell.type === "s") {
              ensure(
                /^\d+$/.test(cell.text) && Number(cell.text) < strings.length,
              );
              cell.text = strings[+cell.text];
            }
            if (cell.type === "n" && cell.text !== "") {
              cell.numFmt = styles[cell.style] ?? (cell.style === 0 ? 0 : -1);
              cell.format = formats.get(cell.numFmt);
            }
            cells[c - 1] = cell;
            cell = null;
          }
          if (n === "row") {
            visit(cells, row);
            cells = null;
          }
        },
        (t) => {
          if (grab) cell.text += t;
        },
      );
    },
  }));
}
function csv(buf) {
  ensure(buf.length <= 8 * MiB, "CSV exceeds 8 MiB.");
  const text = utf8.decode(buf);
  ensure(!text.includes("\0"));
  // Bound the parser before allocation, including intentionally delimiter-heavy input.
  for (const line of text.split(/\r\n?|\n/))
    ensure(
      line.length < 262144 && (line.match(/[,;\t]/g)?.length || 0) < 2048,
      "CSV line exceeds safety limits.",
    );
  const candidates = [",", ";", "\t"]
    .map((delimiter) => {
      const parsed = Papa.parse(text, {
        delimiter,
        preview: 40,
        skipEmptyLines: false,
        fastMode: false,
      });
      return {
        delimiter,
        score: Math.max(...parsed.data.map((r) => r.length)),
      };
    })
    .sort((a, b) => b.score - a.score);
  ensure(
    candidates[0].score > 1 && candidates[0].score > candidates[1].score,
    "Ambiguous CSV delimiter. Save as comma-separated UTF-8 CSV.",
  );
  const delimiter = candidates[0].delimiter;
  return [
    {
      index: 1,
      walk(visit, head = false) {
        let row = 0;
        Papa.parse(text, {
          delimiter,
          preview: head ? 40 : 0,
          fastMode: false,
          step({ data, errors }) {
            ensure(
              !errors.length && data.length <= 1024 && ++row <= 150000,
              "Malformed CSV or row limit exceeded.",
            );
            visit(
              data.map((text) => ({ text, type: "inlineStr" })),
              row,
            );
          },
        });
      },
    },
  ];
}
export const sheets = (bytes, xlsx) => (xlsx ? excel(bytes) : csv(bytes));
export function scalar(cell, key, line) {
  if (!cell) return "";
  const text = cell.text;
  ensure(
    !cell.formula && ["n", "s", "inlineStr"].includes(cell.type),
    "Use literal values, not formulas or errors. Check " +
      key +
      " at row " +
      line +
      ".",
  );
  if (!text || cell.type !== "n") return text;
  const number = Number(text);
  ensure(
    /^-?\d+(?:\.\d*)?(?:[Ee][+-]?\d+)?$/.test(text) && Number.isFinite(number),
  );
  if (["sku", "internal", "barcode"].includes(key)) {
    ensure(
      /^\d{1,15}$/.test(text) &&
        ([0, 1, 49].includes(cell.numFmt) || /^0{1,32}$/.test(cell.format)),
      "Save identity columns as text. Check " + key + " at row " + line + ".",
    );
    return cell.format ? text.padStart(cell.format.length, "0") : text;
  }
  ensure(
    ![
      9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47,
    ].includes(cell.numFmt) &&
      !/(?:%|[ydh])/i.test((cell.format || "").replace(/"[^"]*"/g, "")),
    "Unexpected number format at row " + line + ".",
  );
  return String(number);
}
const escape = (s) =>
  String(s)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
const relationType =
  "http://schemas.openxmlformats.org/package/2006/relationships";
// A1 columns use bijective base 26. The report includes source references after Z.
export function columnName(index) {
  ensure(Number.isInteger(index) && index > 0 && index <= 16384);
  let result = "";
  while (index > 0) {
    index--;
    result = String.fromCharCode(65 + (index % 26)) + result;
    index = Math.floor(index / 26);
  }
  return result;
}
export function workbook(rows, steps) {
  const zip = {};
  const add = (path, text) =>
    (zip[path] = Buffer.from('<?xml version="1.0" encoding="UTF-8"?>' + text));
  add(
    "[Content_Types].xml",
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
      (steps ? '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' : "") +
      '</Types>',
  );
  const relationships = (kind, target) =>
    '<Relationships xmlns="' +
    relationType +
    '"><Relationship Id="rId1" Type="' +
    rel +
    "/" +
    kind +
    '" Target="' +
    target +
    '"/>' +
    (steps && kind === "worksheet"
      ? '<Relationship Id="rId2" Type="' + rel + '/worksheet" Target="worksheets/sheet2.xml"/>'
      : "") + '</Relationships>';
  add("_rels/.rels", relationships("officeDocument", "xl/workbook.xml"));
  add(
    "xl/workbook.xml",
    '<workbook xmlns="' +
      standard +
      '" xmlns:r="' +
      rel +
      '"><sheets><sheet name="Review" sheetId="1" r:id="rId1"/>' +
      (steps ? '<sheet name="Next steps" sheetId="2" r:id="rId2"/>' : "") +
      '</sheets></workbook>',
  );
  add(
    "xl/_rels/workbook.xml.rels",
    relationships("worksheet", "worksheets/sheet1.xml"),
  );
  const body = (table) => table.map(
      (r, i) =>
        '<row r="' +
        (i + 1) +
        '">' +
        r
          .map(
            (v) =>
              '<c t="inlineStr"><is><t xml:space="preserve">' +
              escape(v) +
              "</t></is></c>",
          )
          .join("") +
        "</row>",
    )
    .join("");
  add(
    "xl/worksheets/sheet1.xml",
    '<worksheet xmlns="' +
      standard +
      '"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="32" width="21" customWidth="1"/></cols><sheetData>' +
      body(rows) +
      '</sheetData><autoFilter ref="A1:' +
      columnName(rows[0].length) +
      rows.length +
      '"/></worksheet>',
  );
  // Literal text only. No external relationships, remote content, formulas or
  // tracking IDs. Review remains the first sheet and CSV remains data-only.
  if (steps) {
    const options = [
      ["RowRivet  /  Next steps", "Optional · Copy a URL into your browser to continue."],
      ["Review first", "Confirm held rows and the selected scope. This file never approves or imports prices."],
      ["Local checks", "Up to 100 rows per list. Your prices and mappings are not carried over by these links."],
      ...Object.entries(steps),
      ["Your privacy", "Keep both lists private. Share just a field name and what was right or wrong."],
    ];
    add("xl/worksheets/sheet2.xml",
      '<worksheet xmlns="' + standard + '"><sheetFormatPr defaultRowHeight="26"/>' +
      '<cols><col min="1" max="1" width="43" customWidth="1"/><col min="2" max="2" width="102" customWidth="1"/></cols>' +
      '<sheetData>' + body(options) + '</sheetData></worksheet>');
  }
  return zipSync(zip);
}
