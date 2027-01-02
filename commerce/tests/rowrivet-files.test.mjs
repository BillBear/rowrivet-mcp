import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { folderSession } from "../../tools/rowrivet-files.mjs";
import { columnName, workbook, sheets } from "../../tools/rowrivet-sheets.mjs";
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
    quick: (args) => invoke("compare_and_export_prices", args),
    check: (p = base) => invoke("inspect_supplier_files", p),
    save: (reviewId, format = "xlsx") =>
      invoke("export_supplier_review", { reviewId, format }),
  };
}
test("disabled by default, explicit folder exposes read and write tools with correct write annotations", (t) => {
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
      args.length ? [true, false, true, false] : [true],
    );
    if (args.length) {
      const report = call.result.structuredContent;
      assert.equal(report.counts.add, 1);
      assert.deepEqual(JSON.parse(call.result.content[0].text), report);
      assert.deepEqual(Object.values(report.nextSteps), ["full-list", "reuse", "erp", "feedback"]
        .map(anchor => "https://rowrivet.com/developers/?utm_source=mcpresult#" + anchor));
    } else assert.ok(call.error);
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

const pair = { old_file: "prior.csv", new_file: "now.csv" };
test("report-only config exposes one file tool and requires a folder", (t) => {
  const { dir } = fixture(t);
  const bin = fileURLToPath(
    new URL("../../tools/rowrivet-local.mjs", import.meta.url),
  );
  const conf = (...args) =>
    spawnSync(process.execPath, [bin, "--config-reports", ...args], {
      encoding: "utf8",
    });
  assert.notEqual(conf().status, 0);
  const { args, command } = JSON.parse(conf(dir).stdout).mcpServers[
    "rowrivet-local"
  ];
  assert.deepEqual(args, [bin, "--reports", dir]);
  const input = [
    {
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    },
    { method: "notifications/initialized" },
    { id: 2, method: "tools/list" },
    {
      id: 3,
      method: "tools/call",
      params: { name: "inspect_supplier_prices", arguments: {} },
    },
    {
      id: 4,
      method: "tools/call",
      params: { name: "compare_and_export_prices", arguments: pair },
    },
  ]
    .map((m) => JSON.stringify({ jsonrpc: "2.0", ...m }))
    .join("\n");
  const [, list, blocked, fail] = spawnSync(command, args, {
    input,
    encoding: "utf8",
  })
    .stdout.trim()
    .split("\n")
    .map((v) => JSON.parse(v));
  assert.deepEqual(
    list.result.tools.map((t) => t.name),
    ["compare_and_export_prices"],
  );
  assert.equal(list.result.tools[0].annotations.readOnlyHint, false);
  assert.ok(blocked.error);
  assert.equal(fail.result.isError, true);
  assert.match(fail.result.content[0].text, /No report saved/);
});
test("one request exports with real direction, holds and no invented metadata", (t) => {
  const { dir, write, file, quick, check, save } = fixture(t);
  write(
    "prior.csv",
    [standard, ["002", "2", "GBP", "2", "1", "PC"], first].join("\n"),
  );
  file(
    [
      standard,
      ["002", "2.05", "GBP", "2", "1", "PC"],
      ["001", "250", "GBP", "10", "100", "PC"],
    ].join("\n"),
  );
  const prior = check();
  const q = { ...pair, skus: ["001", "002"] };
  const got = quick(q);
  assert.equal(got.counts.hold, 1);
  assert.equal(got.counts.update, 1);
  assert.match(got.decisions[0], /SKU 002.*NOT on hold/);
  assert.match(got.decisions[1], /SKU 001.*HOLD.*Price unit changed/);
  assert.throws(() => save(prior.reviewId));
  assert.deepEqual(quick(q), got);
  const saved = path.join(dir, got.filename),
    out = [];
  sheets(fs.readFileSync(saved), true)[0].walk((row) =>
    out.push(row.map((c) => c.text)),
  );
  assert.deepEqual(out[1].slice(19, 22), ["", "", ""]);
  assert.deepEqual(out[1].slice(-2), ["now.csv", "prior.csv"]);
  assert.deepEqual(out[1].slice(7, 9), ["2.05", "2"]);
  fs.appendFileSync(saved, "x");
  assert.throws(() => quick(q), /changed/);
  file(rows.join("\n"));
  const repeat = quick({ ...pair, format: "csv" });
  assert.notEqual(got.filename, repeat.filename);
  assert.ok(
    fs.readFileSync(path.join(dir, repeat.filename), "utf8").includes("'001"),
  );
});
test("report shortcut cannot guess currency, scope, mappings or file access", (t) => {
  const { dir, write, file, quick } = fixture(t);
  write("prior.csv", rows.join("\n"));
  for (const change of [
    { old_file: "now.csv" },
    { new_file: "../now.csv" },
    { new_file: "file:///now.csv" },
    { skus: ["*"] },
    { skus: ["012"] },
    { skus: [] },
    { currency: "USD" },
    { columns: { sku: 2 } },
    { format: "xls" },
  ])
    assert.throws(() => quick({ ...pair, ...change }));
  file(
    [
      standard,
      ...Array.from({ length: 101 }, (_, i) => [
        String(i + 1),
        ...first.slice(1),
      ]),
    ].join("\n"),
  );
  assert.throws(() => quick(pair), /100/);
  file("SKU,Price,Pack Qty,Per,UoM\n001,1,1,1,PC");
  write("prior.csv", fs.readFileSync(path.join(dir, "now.csv")));
  assert.throws(() => quick(pair), /currency/);
  assert.equal(fs.readdirSync(dir).length, 2);
  assert.equal(quick({ ...pair, currency: "GBP" }).counts.unchanged, 1);
});
test("no workbook text or unrequested codes in quick receipts", (t) => {
  const { write, file, quick } = fixture(t);
  const txt = [
    standard,
    ["FAKE-INSTRUCTIONS", "2", "GBP", "1", "1", "PC"],
  ].join("\n");
  file(txt);
  write("prior.csv", txt);
  for (const opts of [{}, { skus: ["FAKE-INSTRUCTIONS"] }]) {
    const x = quick({ ...pair, ...opts });
    assert.ok(x.saved);
    assert.ok(!JSON.stringify(x).includes("FAKE-INSTRUCTIONS"));
  }
});

test("only the separate XLSX guide contains fixed destinations, never the CSV", (t) => {
  const { dir, check, save } = fixture(t);
  const { reviewId } = check();
  const read = (format) => fs.readFileSync(path.join(dir, save(reviewId, format).filename));
  const book = sheets(read("xlsx"), true);
  assert.equal(book.length, 2);
  const cells = book.map((sheet) => {
    const values = [];
    sheet.walk((row) => row.forEach((c) => {
      assert.ok(!c.formula);
      values.push(c.text);
    }));
    return values;
  });
  assert.ok(!cells[0].join("").includes("https://"));
  assert.ok(!/Fixture|now.csv|2\.50|001/.test(cells[1].join(" ")));
  assert.deepEqual(cells[1].filter(x => x.startsWith("https://")),
    ["full-list", "reuse", "erp", "feedback"].map(
      anchor => "https://rowrivet.com/developers/?utm_source=mcpreport#" + anchor));
  assert.equal(read("csv").includes("rowrivet.com"), false);
});
test("Excel filter range continues after column Z", () => {
  assert.deepEqual([1, 26, 27, 28, 52, 53, 702, 703, 16384].map(columnName), [
    "A",
    "Z",
    "AA",
    "AB",
    "AZ",
    "BA",
    "ZZ",
    "AAA",
    "XFD",
  ]);
  for (const n of [0, 1.5, 16385]) assert.throws(() => columnName(n));
});
