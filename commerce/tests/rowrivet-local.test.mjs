import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inspector, inspectPrices } from "../../tools/rowrivet-inspect.mjs";

const current = {
  sku: "1211300000",
  price: "15.26",
  currency: "GBP",
  pack: "1",
  unit: "PC",
  per: "1",
};
const review = {
  supplier: "Weidmüller UK",
  date: "2026-08-01",
  rows: [current],
  previousDate: "2026-02-01",
  previousRows: [{ ...current, price: "1468.27", per: "100" }],
};
const cli = fileURLToPath(
  new URL("../../tools/rowrivet-local.mjs", import.meta.url),
);
function run(input, mode = "--check", status = 0) {
  const res = spawnSync(process.execPath, [cli, mode], {
    encoding: "utf8",
    input,
  });
  assert.equal(res.status, status, res.stderr);
  assert.equal(res.stderr, "");
  if (mode === "--config") return [JSON.parse(res.stdout)];
  return res.stdout
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
}
test("local API and stdin agree on real unit evidence without outputting raw cells", () => {
  const result = inspectPrices(review);
  assert.deepEqual(result.items, [
    {
      row: 1,
      priorRow: 1,
      action: "hold",
      reason: "Price unit changed",
      comparableChange: "+3.93%",
    },
  ]);
  assert.equal(JSON.stringify(result).includes("1211300000"), false);
  assert.deepEqual(run(JSON.stringify(review, null, 2)), [result]);
});
test("local config starts the same executable without a shell, host edit or path from input", () => {
  const [config] = run('{"path":"untrusted"}', "--config");
  assert.deepEqual(config, {
    mcpServers: {
      "rowrivet-local": { command: process.execPath, args: [cli, "--mcp"] },
    },
  });
});
test("the 100-row cap is per sheet and prior-only rows are never deletions", () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({
    ...current,
    sku: "AB" + i,
  }));
  const result = inspectPrices({
    ...review,
    rows,
    previousRows: rows.map((r) => ({ ...r, sku: "Z" + r.sku })),
  });
  assert.equal(result.items.length, 200);
  assert.equal(result.counts.missing, 100);
  assert.equal(result.counts.hold, 100);
  assert.match(result.items[0].reason, /No SKU overlap/);
  assert.deepEqual(result.items.at(-1), {
    row: null,
    priorRow: 100,
    action: "missing",
    reason: "Not supplied. Keep the last approved value.",
  });
  assert.deepEqual(
    run(
      JSON.stringify({ ...review, rows: [...rows, current] }),
      "--check",
      1,
    ).map((v) => !!v.error),
    [true],
  );
});
test("a separate operator decision cannot silently become a normal addition", () => {
  const earlier = { ...current, barcode: "4006381333931" };
  const pack = { ...current, barcode: "14006381333938", sku: "carton" };
  const result = inspectPrices({
    ...review,
    previousRows: [earlier],
    rows: [earlier, pack],
  });
  assert.equal(result.items[1].action, "hold");
  assert.match(result.items[1].reason, /packaging level/);
  const collision = inspectPrices({
    supplier: review.supplier,
    date: review.date,
    rows: [earlier, { ...earlier, sku: "loose" }],
  });
  assert.equal(collision.counts.hold, 2);
  assert.match(collision.items[1].reason, /shared barcode/);
  const lost = inspectPrices({
    ...review,
    rows: [current, { ...current, sku: "new" }],
    previousRows: [
      { ...current, internal: "K1" },
      { ...current, sku: "gone", internal: "K2" },
    ],
  });
  assert.equal(lost.items[1].action, "hold");
  assert.match(lost.items[1].reason, /internal SKU/);
  assert.doesNotMatch(
    JSON.stringify([result, collision, lost]),
    /400638133393|carton|loose|K[12]/,
  );
});
test("all six actions, ambiguous baselines, quotes and exact keys survive the adapter", () => {
  const item = (sku, price = "10") => ({
    ...current,
    sku,
    price,
    description: 'Never "forward" this text, ever',
  });
  const result = inspectPrices({
    ...review,
    previousRows: [
      item("a"),
      item("b"),
      item("c"),
      item("d"),
      item("e", "POA"),
      item("007"),
    ],
    rows: [
      item("d", "11.9999"),
      item("b"),
      item("c", "8"),
      item("e"),
      item("new"),
      item("7"),
    ],
  });
  assert.deepEqual(result.counts, {
    add: 1,
    update: 1,
    unchanged: 1,
    hold: 2,
    large: 1,
    missing: 2,
  });
  assert.equal(result.items[0].priorRow, 4);
  assert.equal(result.items[5].reason, "Check leading zeros");
  assert.equal(result.items[6].row, null);
  assert.deepEqual(result.unpricedOrUncertainPriorRows, [5]);
  assert.doesNotMatch(JSON.stringify(result), /forward|Never/);
});
test("no type guessing, partial silent schema changes or file/URL arguments", () => {
  for (const input of [
    null,
    [],
    { ...review, date: "2026-02-29" },
    { ...review, previousDate: review.date },
    { ...review, file: "/tmp/data" },
    { ...review, rows: [{ ...current, price: 0 }] },
    { ...review, rows: [{ ...current, sku: "XX\tYY" }] },
    { ...review, rows: [{ ...current, url: "https://example.invalid" }] },
    { ...review, rows: Array(101).fill(current) },
    { ...review, previousRows: Array(101).fill(current) },
    { ...review, previousDate: undefined },
    { ...review, rows: [] },
  ])
    assert.throws(() => inspectPrices(input));
  const result = inspectPrices({
    ...review,
    rows: [
      current,
      { sku: "new", price: "2", currency: "GBP", pack: "1", unit: "PC" },
    ],
  });
  assert.equal(result.counts.hold, 2);
  const bad = run('{"sku":"do not disclose"}', "--check", 1);
  assert.doesNotMatch(JSON.stringify(bad), /disclose/);
});
test("stdio negotiates supported structured-output clients and offers the preferred version otherwise", () => {
  for (const protocolVersion of ["2025-06-18", "unknown"]) {
    const lines = [
      {
        id: 1,
        method: "initialize",
        params: {
          protocolVersion,
          capabilities: {},
          clientInfo: { name: "client", version: "1" },
        },
      },
      { method: "notifications/initialized" },
      {
        id: 2,
        method: "tools/call",
        params: { name: inspector.name, arguments: review },
      },
    ].map((r) => JSON.stringify({ jsonrpc: "2.0", ...r }));
    const [hello, result] = run(lines.join("\n"), "--mcp");
    assert.equal(
      hello.result.protocolVersion,
      protocolVersion === "unknown" ? "2025-11-25" : protocolVersion,
    );
    assert.deepEqual(result.result.structuredContent, inspectPrices(review));
  }
});
test("stdio MCP requires handshake, offers one read-only operation and recovers on malformed input", () => {
  let i = 0;
  const req = (method, params) =>
    JSON.stringify({ jsonrpc: "2.0", id: ++i, method, params });
  const lines = [
    req("tools/list"),
    req("initialize", {
      protocolVersion: "2025-11-25",
      capabilities: {},
      clientInfo: { name: "test", version: "1" },
    }),
    req("tools/list"),
    '{"jsonrpc":"2.0","method":"notifications/initialized"}',
    req("tools/list"),
    req("tools/call", { name: inspector.name, arguments: review }),
    req("tools/call", { name: "write_to_erp", arguments: review }),
    req("tools/call", { name: inspector.name, arguments: { rows: [] } }),
    req("resources/read"),
    "}",
    "x".repeat(1024 * 1024 + 1),
    req("ping"),
  ];
  const out = run(lines.join("\n"), "--mcp");
  assert.equal(out.length, 11);
  assert.equal(out[0].error.code, -32002);
  assert.equal(out[1].result.protocolVersion, "2025-11-25");
  assert.equal(out[2].error.code, -32002);
  assert.deepEqual(out[3].result.tools, [inspector]);
  assert.deepEqual(out[4].result.structuredContent, inspectPrices(review));
  assert.deepEqual(JSON.parse(out[4].result.content[0].text), inspectPrices(review));
  assert.match(out[4].result.content[1].text, /mcpresult#reuse/);
  assert.ok(!JSON.stringify(out[6]).includes("rowrivet.com"));
  assert.equal(out[5].error.code, -32602);
  assert.equal(out[6].result.isError, true);
  assert.equal(out[7].error.code, -32601);
  assert.deepEqual(
    out.slice(8, 10).map((x) => x.error.code),
    [-32700, -32700],
  );
  assert.deepEqual(out[10].result, {});
});
