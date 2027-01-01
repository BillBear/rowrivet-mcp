import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { folderSession } from "../../tools/rowrivet-files.mjs";
import { workbook, sheets } from "../../tools/rowrivet-sheets.mjs";
import { zipSync } from "../../tools/rowrivet-codecs.mjs";
const standard = ["SKU", "Price", "Currency", "Pack Qty", "Per", "UoM"];
const first = ["001", "2.50", "GBP", "10", "1", "PC"];
const rows = [standard, first];
const base = {
  supplier: "Fixture",
  date: "2026-06-01",
  current: { file: "now.csv" },
};
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rowrivet-files-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, b) => fs.writeFileSync(path.join(dir, name), b);
  const file = (b) => write("now.csv", b);
  file(rows.join("\n"));
  const { invoke } = folderSession(dir);
  return {
    dir,
    file,
    write,
    check: (p = base) => invoke("inspect_supplier_files", p),
    save: (reviewId, format = "xlsx") =>
      invoke("export_supplier_review", { reviewId, format }),
  };
}
test("disabled by default, explicit folder exposes only two extra tools with correct write annotations", (t) => {
  const { dir } = fixture(t);
  const bin = fileURLToPath(
    new URL("../../tools/rowrivet-local.mjs", import.meta.url),
  );
  const req = [
    {
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "qa", version: "1" },
      },
    },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list" },
    {
      id: 3,
      method: "tools/call",
      params: { name: "inspect_supplier_files", arguments: base },
    },
  ]
    .map((x) => JSON.stringify({ jsonrpc: "2.0", ...x }))
    .join("\n");
  for (const args of [[], [dir]]) {
    const run = spawnSync(process.execPath, [bin, "--mcp", ...args], {
      input: req,
      encoding: "utf8",
    });
    assert.equal(run.status, 0, run.stderr);
    const [, list, call] = run.stdout
      .trim()
      .split("\n")
      .map((x) => JSON.parse(x));
    assert.deepEqual(
      list.result.tools.map((t) => t.annotations.readOnlyHint),
      args.length ? [true, true, false] : [true],
    );
    if (args.length) assert.equal(call.result.structuredContent.counts.add, 1);
    else assert.ok(call.error);
  }
});
test("BOM, delimiter, quoted commas, multilingual header and exact text", (t) => {
  const { file, check } = fixture(t);
  for (const sep of [",", ";", "\t"]) {
    file(
      "\ufeff" +
        [
          ["货号", "价格", "币种", "包装数量", "计价件数", "单位", "说明"],
          [...first, '"abc, xyz"'],
        ]
          .map((row) => row.join(sep))
          .join("\r\n"),
    );
    const result = check();
    assert.equal(result.counts.add, 1);
    assert.equal(result.current.columns.per, 5);
    assert.ok(!JSON.stringify(result).includes("abc"));
  }
});
test("XLSX title, mapped columns, actual source rows, no raw SKU/price in model response", (t) => {
  const { write, check, save, dir } = fixture(t);
  write(
    "prior.xlsx",
    workbook([["title"], standard, ["001", "250", "GBP", "10", "100", "PC"]]),
  );
  const r = check({
    ...base,
    previousDate: "2026-01-01",
    previous: { file: "prior.xlsx" },
  });
  assert.equal(r.items[0].action, "hold");
  assert.equal(r.items[0].priorRow, 3);
  assert.equal(r.items[0].comparableChange, "0.00%");
  assert.ok(!JSON.stringify(r.items).includes("250"));
  const result = save(r.reviewId);
  const before = fs.readFileSync(path.join(dir, result.filename));
  assert.deepEqual(save(r.reviewId), result);
  const table = [];
  sheets(before, true)[0].walk((row) => table.push(row.map((x) => x.text)));
  assert.equal(table[1][4], "001");
  assert.equal(table[1][13], "1");
  assert.equal(table[1][14], "100");
});
test("missing fields and duplicate headings require an explicit choice", (t) => {
  const { file, check } = fixture(t);
  file("SKU,Price,Price,Pack,Unit\n001,50,80,1,PC");
  assert.throws(() => check(), /Ambiguous price/);
  const current = { file: "now.csv", columns: { price: 3 } };
  assert.throws(() => check({ ...base, current }), /Missing currency/);
  assert.equal(
    check({ ...base, current: { ...current, defaults: { currency: "GBP" } } })
      .current.columns.price,
    3,
  );
  assert.throws(
    () =>
      check({
        ...base,
        current: { ...current, defaults: { currency: "GBP", pack: "1" } },
      }),
    /never both/,
  );
});
test("100-row limit rejects rather than truncates. All repeated selected rows are retained", (t) => {
  const { file, check } = fixture(t);
  file(
    [
      standard,
      ...Array.from({ length: 101 }, (_, i) => [
        i % 47 === 0 ? "001" : String(i),
        ...first.slice(1),
      ]),
    ].join("\n"),
  );
  assert.throws(() => check(), /100/);
  assert.equal(check({ ...base, skus: ["001"] }).counts.hold, 3);
  assert.throws(() => check({ ...base, skus: ["001", "X"] }), /absent/);
});
test("invalidates stale sessions and cannot clobber a report", (t) => {
  const { file, check, save, write, dir } = fixture(t);
  const r = check(),
    name = "RowRivet-review-" + r.reviewId + ".csv";
  write(name, "keep");
  assert.throws(() => save(r.reviewId, "csv"));
  assert.equal(fs.readFileSync(path.join(dir, name), "utf8"), "keep");
  file('SKU,Price\n001,"unclosed');
  assert.throws(() => check());
  assert.throws(() => save(r.reviewId), /expired/);
});
test("no traversal, URL, symlink, hardlink, extra arguments or oversized inputs", (t) => {
  const { file, check, dir } = fixture(t);
  for (const name of [
    "../now.csv",
    "/tmp/s.csv",
    "a:b.csv",
    "dir\\x.csv",
    "https://a.com/x.csv",
    ".x.csv",
    "err.xlsm",
    "z.xls",
  ]) {
    assert.throws(() => check({ ...base, current: { file: name } }));
  }
  assert.throws(() => check({ ...base, output: "x.xlsx" }));
  assert.throws(() => folderSession(os.homedir()));
  const target = path.join(dir, "now.csv");
  if (process.platform !== "win32") {
    fs.symlinkSync(target, path.join(dir, "link.csv"));
    assert.throws(() => check({ ...base, current: { file: "link.csv" } }));
    fs.linkSync(target, path.join(dir, "hard.csv"));
    assert.throws(() => check());
    fs.unlinkSync(path.join(dir, "hard.csv"));
  }
  file("a");
  fs.truncateSync(target, 22 * 1024 * 1024);
  assert.throws(() => check());
});
test("literal CSV formula enters HOLD and cannot produce an executable spreadsheet cell", (t) => {
  const { file, check, save, dir } = fixture(t);
  file([standard, ["=1+1", ...first.slice(1)]].join("\n"));
  const r = check();
  assert.equal(r.counts.hold, 1);
  assert.match(
    fs.readFileSync(path.join(dir, save(r.reviewId, "csv").filename), "utf8"),
    /"'=1\+1"/,
  );
  const bytes = fs.readFileSync(path.join(dir, save(r.reviewId).filename));
  sheets(bytes, true)[0].walk((row) => assert.ok(!row.some((c) => c.formula)));
});
test("corrupt ZIP, DTD and cached formulas stop the check", (t) => {
  const { write, check } = fixture(t);
  const open = (b) => {
    write("x.xlsx", b);
    return check({ ...base, current: { file: "x.xlsx" } });
  };
  const bad = workbook(rows);
  bad[0] ^= 1;
  assert.throws(() => open(bad));
  function mock(sheet) {
    return zipSync(
      Object.fromEntries(
        Object.entries({
          "xl/_rels/workbook.xml.rels":
            '<Relationships><Relationship Id="a" Type="x/worksheet" Target="worksheets/sheet1.xml"/></Relationships>',
          "xl/workbook.xml": '<workbook><sheet r:id="a"/></workbook>',
          "xl/worksheets/sheet1.xml": sheet,
        }).map(([k, v]) => [k, Buffer.from(v)]),
      ),
    );
  }
  assert.throws(() => open(mock("<!DOCTYPE t><t/>")));
  const line = (r, n) =>
    "<row>" +
    r.map((v) => '<c t="inlineStr"><is><t>' + v + "</t></is></c>").join("") +
    "</row>";
  const xml =
    "<worksheet>" +
    line(standard) +
    line(first).replace("<t>2.50", "<f>1+1</f><t>2.50") +
    "</worksheet>";
  assert.throws(() => open(mock(xml)), /formulas/);
});
