# RowRivet local supplier price review

Use the same price checks as the [interactive review](https://app.rowrivet.com/account/?update=1) in a Node.js workflow or an MCP client. This free local tool has no network calls, account, model key or access to your ERP. It never approves changes or writes to an ERP. File mode can create a local review report. Keep your original lists and review decisions before import.

## After a check

You can stop at the report. Review held rows against the originals. A selection only covers the named SKUs.

The MCP file tools return optional user links in `nextSteps`. The JSON inspector keeps its typed result and adds a separate text block. XLSX includes a **Next steps** tab with plain text URLs. CSV and CLI JSON stay data-only. No remote relationships, callbacks, automatic navigation or transfer of prices, filenames or mappings. Agents must not open links or send feedback on your behalf without an explicit request.

If you choose the browser, paste the original columns again. Approve verified rows, save the supplier file locally and reopen it on the next update. The MCP workbook cannot be used as an approved supplier file. The website can count visits, actions and voluntary feedback only with permission. An email draft is yours to review and send. Never include a price list or credentials.

## Compare Excel and CSV files with an agent

Start with the two public CSVs included in the kit. In the extracted folder, run the command below with Node.js 22.12 or later. It prints a configuration without changing your client.

```sh
node tools/rowrivet-local.mjs --config-reports ./examples
```

Review and merge the printed entry into your MCP client, then reconnect. For a bundle client that supports directory settings, choose a dedicated local folder and copy the two example CSVs there. Leaving the folder empty keeps file access off. If a client does not expose that setting, use the ZIP with the command above. Do not enable two copies of the server.

**Try this request**

> Compare feb.csv with the newer aug.csv and save an Excel report flagging price changes that need review before import.

Expect one hold (+3.93% per piece) and one comparable update (+3.50%). The files are two-row extracts of published list prices, not customer net costs. The spreadsheet includes both prices, exact IDs, source positions, pack quantities, units and price quantities. The report is for review only.

**Use your own lists**

1. Pick a dedicated folder containing only files approved for this client. Pass that folder instead of `./examples` to `--config-reports` and reconnect. A connected agent can request supported files in that folder and create reports there. Do not grant a home directory, entire drive or shared untrusted folder. No traversal, nested paths, file links, URLs or directory listing.
2. Give the agent the two filenames, supplier and actual effective dates. For one list, omit the earlier file and date. Dates are supplied by the operator, never inferred from file timestamps. Give a constant such as GBP only if confirmed for the entire list. Resolve ambiguous columns or worksheets by number. The checker compares like-for-like tiers and holds repeated SKUs for review. It never chooses a quantity break for you.
3. A report covers 1–100 rows per list. In a larger file, specify up to 100 exact SKUs to check across both versions. All occurrences count. The checker stops on overflow instead of truncating. An explicitly selected report covers those codes only. Each list needs at least one matching row. Review missing rows, holds, large changes and uncertain baselines. Never delete absent items automatically.
4. Ask for an XLSX or CSV review. Only the latest successful file check is available in the same session. A new file check invalidates it, including a failed attempt. Exports use unique filenames. Retrying the same export returns the same file. XLSX stores literal text and preserves identifiers. CSV prefixes formula-like values and numeric SKU strings with an apostrophe for safety. Use XLSX for exact spreadsheet display. Keep reports private and remove them when no longer needed.

**Choosing a mode**

Use `--config-reports` with a dedicated folder to expose only the combined comparison and export tool. For inspection without a write, use `--config` with a folder or the MCPB folder option. Those setups also provide the original separate tools. Keep file access off if unneeded. Check the exact file, scope, held items and large changes before using any agent summary.

**Tool contract for client authors**

- Call `compare_and_export_prices` only when the owner requests a report. Pass `old_file` and `new_file`. The optional `format` is xlsx by default or csv. Supply `currency` only if explicitly confirmed and absent from both lists. Omit `skus` to check all rows within the limit. For a subset, pass the requested exact codes as strings. No wildcard or automatic truncation. This direct comparison records filenames and leaves supplier and dates blank. Use the separate tools below if those fields or column overrides are necessary.
- Verify the saved filename and scope in the receipt. A short explicit shortlist can return decisions referencing caller-supplied numeric codes or their positions. Source rows stay local. An identical immediate retry reuses the report in the same session if its files are unchanged. A missing or changed export requires a fresh review. No automatic approval or ERP write.

- `inspect_supplier_files` accepts `supplier`, `date`, `current`, optional `previous` with `previousDate`, and optional `skus`. Each source has a plain `file` name, optional 1-based `sheet`, `headerRow`, `columns` (e.g. `{"price":7}`) and `defaults` (e.g. `{"currency":"GBP"}`). Do not use a default over an existing column. SKU, price, currency, pack and unit are required. If no Per column is present, the unit itself must express the price basis. Inspect the returned sheet, column positions, counts, exclusions and file row numbers. CSV numbers count records, including header and blank records. No raw rows are echoed.
- `export_supplier_review` requires the returned `reviewId` and `format` (`xlsx` or `csv`). It writes the snapshot to the same folder only when invoked. Ask for permission before writing. No ERP connection, prices sent to RowRivet, model call or telemetry. A host may retain tool messages.
- Use plain XLSX up to 20 MiB (128 MiB expanded, 64 MiB per part) or UTF-8 CSV up to 8 MiB with commas, semicolons or tabs. Headers must be within the first 40 rows. One table per sheet. No macros, encrypted files or formulas in selected fields. Save identifiers as text, amounts as decimal numbers with a dot and field values as single-line text. Convert legacy XLS locally before use. Input limits and malformed files return an error, never a clean review.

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

All cells are strings of up to 240 characters. Supply plain text without embedded newlines or tabs. This JSON tool accepts no paths, uploads or URLs. Stdin accepts one UTF-8 JSON document in check mode, limited to 1 MiB. Invalid input returns exit code 1 with a generic diagnostic. Supply unique JSON object keys. The JavaScript function throws on invalid input. Do not log untrusted input or use generated SKU values.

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

The adapter supports [MCP stdio](https://modelcontextprotocol.io/specification/2025-11-25/basic/transports) versions 2025-11-25 and 2025-06-18 with initialization, ping, tools/list and tools/call. By default it exposes one read-only tool, `inspect_supplier_prices`. Each line is one UTF-8 JSON-RPC message of at most 1 MiB. The same response appears in structuredContent and JSON text. Invalid tool input is an error, never an empty clean result. No resources, tokens, uploads, shell commands, billing or model calls are needed.

The process is local. An agent host can send your inputs or outputs to an external model, tracing service or conversation history. Use public or redacted records until the host’s policies and permissions are approved. Keep unredacted data inside your own controlled environment. Use the CLI directly for sensitive trials.

## Request hosted access

Local runs do not count against the website allowance of 50 checks in total per account or network. Each input list is limited to 100 rows. Keep the process local. Do not expose it as a public listener.

Hosted API and remote MCP are available for requests only. Ask the owner to review an email to [hello@rowrivet.com](mailto:hello@rowrivet.com) identifying the interface, system, task, frequency and approximate row count. Never send source files, business data, keys or local paths. Sending a request does not grant access. There is no public HTTP endpoint or integration entitlement in the web plans.
