# RowRivet local supplier price review

Use the same price checks as the [interactive review](https://app.rowrivet.com/account/?update=1) in a Node.js workflow or an MCP client. This free local tool has no network calls, account, model key or access to your ERP. It never approves or exports prices. Keep your original lists and review decisions before import.

## Try one public example

Use Node.js 22.12 or later. From the repository root, or the unzipped integration kit, run the following commands. No package installation is needed.

```sh
node examples/review.mjs
node --test commerce/tests/rowrivet-local.test.mjs
```

The example comes from the [Weidmüller UK public price lists](https://www.weidmuller.co.uk/en/sales/price_list.jsp). The same part changes from GBP 1,468.27 for 100 pieces to GBP 15.26 for one piece. Both cartons contain one. The response holds the row, reports a +3.93% comparable change and returns no price file. This is a check against public list prices. It says nothing about anyone’s net purchase cost.

Compare the output with `examples/price-basis-result.json` in the download. For your own data, pipe one JSON object into the CLI. On macOS or Linux use `node tools/rowrivet-local.mjs --check < examples/price-basis.json`. In PowerShell use `Get-Content -Raw -Encoding utf8 examples/price-basis.json | node tools/rowrivet-local.mjs --check` with UTF-8 output encoding.

## Use it in a Node process

```js
import { inspectPrices, inspector } from "./tools/rowrivet-inspect.mjs";
const publicExample = {
  supplier: "Weidmüller UK",
  date: "2026-08-01",
  rows: [{sku:"1211300000", price:"15.26", currency:"GBP", pack:"1", unit:"PC", per:"1"}],
  previousDate: "2026-02-01",
  previousRows: [{sku:"1211300000", price:"1468.27", currency:"GBP", pack:"1", unit:"PC", per:"100"}]
};
const result = inspectPrices(publicExample);
console.log(result.counts, inspector.name);
```

See `inspector.inputSchema` and `inspector.outputSchema` or [the machine-readable manifest](https://rowrivet.com/developers/manifest.json). Pass rows for one supplier. Verify the earlier list is the baseline for the same supplier and currency before comparing. With no earlier list, an addition is a candidate for review, never proof an ERP item is missing.

| Field | Meaning |
|---|---|
| supplier, date, rows | Supplier name, effective date in YYYY-MM-DD and 1–100 product rows |
| previousDate, previousRows | Optional earlier effective date and 1–100 rows. Supply both together |
| sku, price, currency, pack, unit | Required text values. Use exact supplier SKU, decimal price, 3-letter currency, pack quantity and price unit. Preserve leading zeros |
| per | Optional pricing quantity separate from the pack. For a price per 100 pieces use unit PC with per 100 |
| description, barcode, minimum, internal | Optional evidence columns. Include a consistent set of fields for all rows. Missing values in a supplied column can result in a hold |

All cells are strings of up to 240 characters. Supply plain text without embedded newlines or tabs. No path, file upload, URL-fetch parameter or arbitrary tool is supported. Stdin accepts one UTF-8 JSON document in check mode, limited to 1 MiB. Invalid input returns exit code 1 with a generic diagnostic. Supply unique JSON object keys. The JavaScript function throws on invalid input. Do not log untrusted input or use generated SKU values.

A result includes counts and 1-based array positions `row` and `priorRow`, excluding any spreadsheet header. A missing position is null. Keep both source arrays on the caller’s side. A prior row without a reliable price or unique key is listed in `unpricedOrUncertainPriorRows`. Results do not echo the supplier name, codes, customer data or free-form descriptions. Percentages can still be commercially sensitive.

| Action | How to handle it |
|---|---|
| update | Comparable change below the 20% alert. Review with other updates |
| large | Absolute change of 20% or more on comparable terms. Review separately |
| hold | Resolve missing or conflicting information. This includes new items that require a separate decision in the browser, such as a shared barcode, possible packaging level change, lost internal key or no overlap in SKU columns. Never clear a hold using a calculated hint |
| add | Confirm a new item before adding it separately |
| unchanged | Keep the current value |
| missing | The row is absent this time. Preserve the existing item |

## Use it with an MCP host

Get the current bundle and SHA-256 from [RowRivet](https://rowrivet.com/developers/). If your client accepts local MCP bundles, inspect the .mcpb file and its permissions before importing. Otherwise extract the ZIP into a permanent folder. Run `node tools/rowrivet-local.mjs --config` there. Review the printed entry and merge it into your client's configuration, preserving existing servers. For clients with a different format, copy the command and argument list into the corresponding stdio fields. Keep the paths private. Restart the client if required.

```json
{
  "mcpServers": {
    "rowrivet-local": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/tools/rowrivet-local.mjs", "--mcp"]
    }
  }
}
```

The adapter supports [MCP stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) versions 2025-11-25 and 2025-06-18 with initialization, ping, tools/list and tools/call. It exposes one read-only tool, `inspect_supplier_prices`. Each line is one UTF-8 JSON-RPC message of at most 1 MiB. The same response appears in structuredContent and JSON text. Invalid tool input is an error, never an empty clean result. No resources, tokens, uploads, shell commands, billing or model calls are needed.

The process is local. An agent host can send your inputs or outputs to an external model, tracing service or conversation history. Use public or redacted records until the host’s policies and permissions are approved. Keep unredacted data inside your own controlled environment. Use the CLI directly for sensitive trials.

## Request hosted access

Local runs do not count against the website allowance of 50 checks in total per account or network. Each input list is limited to 100 rows. Keep the process local. Do not expose it as a public listener.

Hosted API and remote MCP are available for requests only. Ask the owner to review an email to [hello@rowrivet.com](mailto:hello@rowrivet.com) identifying the interface, system, task, frequency and approximate row count. Never send source files, business data, keys or local paths. Sending a request does not grant access. There is no public HTTP endpoint or integration entitlement in the web plans.
