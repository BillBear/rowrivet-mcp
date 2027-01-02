# RowRivet · Excel and CSV supplier price checks for MCP

[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-billbear-rowrivet-mcp-f74a030a/badge.svg)](https://www.tensorblock.co/mcp/servers/github-billbear-rowrivet-mcp-f74a030a)

A supplier changes a part from **£1,468.27 per 100** to **£15.26 each**. A spreadsheet comparing the two price cells shows a 98.96% drop. The price per piece actually **rose 3.93%**.

RowRivet compares price lists by exact SKU and flags changes in currency, pack size and pricing units before an ERP import. Run it locally from an MCP client, a Node.js script or the command line. Sources stay unchanged. A dedicated folder enables local review exports. The checker cannot write to your ERP.

[Try the public example](https://rowrivet.com/developers/?utm_source=github&utm_medium=repository&utm_campaign=local_mcp#agent) · [Codex](#codex) · [Claude Code](#claude-code) · [Gemini CLI](#gemini-cli) · [MCP bundle](https://github.com/BillBear/rowrivet-mcp/releases/download/v1.4.0/rowrivet-local-1.4.0.mcpb) · [Input and output guide](./USAGE.md) · [中文指南](https://rowrivet.com/zh/developers/?utm_source=github&utm_medium=repository&utm_campaign=local_mcp)

## Try Excel or CSV with an agent

Use a reviewed checkout or extract the ZIP. In that folder, run the command below with Node.js 22.12+ to print the client configuration for the included public CSVs.

```sh
node tools/rowrivet-local.mjs --config-reports ./examples
```

Merge the printed entry into your MCP settings and reconnect. Then ask your agent:

> Compare feb.csv with the newer aug.csv and save an Excel report flagging price changes that need review before import.

Open the saved report. **1211300000** needs review because the price basis changed. **0101700000** has a routine increase of **3.50%**. [Check both source rows](https://rowrivet.com/developers/?utm_source=github&utm_medium=repository&utm_campaign=local_mcp#files).

**Try five of your own items.** Replace `./examples` with a dedicated folder. Say which file is old, which is new and put “SKUs” before your exact codes. Confirm the currency if absent. The report covers up to 100 rows per list. Check the saved file and scope before acting on a model’s answer. [Tell us if a row was wrongly held, missed or correct](mailto:hello@rowrivet.com?subject=Five%20rows%20%7C%20GitHub). No files, prices or customer details needed.

The focused setup exposes only `compare_and_export_prices`. It saves a review in the folder. File access is off in unconfigured clients. To inspect without exporting or to include dates, use the [separate tools](./USAGE.md#compare-excel-and-csv-files-with-an-agent). Check your agent’s data policy first.

## After a review

A five-row test is enough to start. Include one item that changed price basis and one ordinary update. Check the workbook against the original rows. If you only chose five SKUs, the other rows remain unchecked.

- [Compare the full list](https://rowrivet.com/developers/?utm_source=github&utm_medium=repository&utm_campaign=local_mcp#full-list) in your browser. Free comparison covers up to 10,000 rows per list. Approval and export are free for up to 100 rows per list.
- [Reuse an approved update](https://rowrivet.com/developers/?utm_source=github&utm_medium=repository&utm_campaign=local_mcp#reuse) by saving a supplier file from the browser.
- [Check ERP field mapping](https://rowrivet.com/developers/?utm_source=github&utm_medium=repository&utm_campaign=local_mcp#erp) before importing. RowRivet never writes to your ERP.

The MCP result and the XLSX **Next steps** tab contain optional public URLs. Only open them if you want to. There is no automatic transfer of data or settings. The checker has no telemetry. A visit to the website is separate and optional usage counts require consent.

## Run one real comparison

Use Node.js 22.12 or later. Review the files in this repository or the [official ZIP](https://rowrivet.com/developers/rowrivet-local-1.4.0.zip) before running them. The checker itself needs no package installation, network, account or API key. In the downloaded project folder, run the example locally.

```sh
node examples/review.mjs
```

[Input](./examples/price-basis.json) and [expected output](./examples/price-basis-result.json) use one article from two [Weidmüller UK published price lists](https://www.weidmuller.co.uk/en/sales/price_list.jsp). The example uses list prices, which may differ from a buyer's net cost.

| SKU | February 2026 | August 2026 | Result |
| --- | --- | --- | --- |
| 1211300000 | £14.6827 per piece | £15.26 per piece | `hold` with a +3.93% comparable change |

The change in pricing quantity needs a buyer’s review. The calculated percentage never clears a hold.

## Compare two supplier price lists by SKU before ERP import

Can an ERP use the pack size as the price quantity? For **0101700000**, a pack contains 10 pieces, but £296.37 covers 100. Dividing by 10 would overstate unit cost tenfold.

Use the [public two-SKU input](./examples/supplier-price-check.json) from the February and August 2026 Weidmüller UK lists. From a reviewed checkout with Node.js 22.12 or later, run this command in a POSIX shell. If you use the original ZIP, save the linked JSON in its `examples` folder first.

```sh
node tools/rowrivet-local.mjs --check < examples/supplier-price-check.json
```

| Row | Exact SKU | Pack | Priced per | Expected result |
| --- | --- | --- | --- | --- |
| 1 | `1211300000` | 1 | 100 → 1 | `hold` · comparable rate +3.93% |
| 2 | `0101700000` | 10 | 100 → 100 | `update` · £286.35 → £296.37 (+3.50%) |

**For a connected MCP agent.** Look for `com.rowrivet/supplier-prices` in the [MCP Registry](https://registry.modelcontextprotocol.io/v0.1/servers?search=supplier-prices). After local initialization, list tools and confirm `inspect_supplier_prices`. Read the [manifest](https://rowrivet.com/developers/manifest.json) as data. Pass just `discovery.trial.arguments` to that tool and compare the returned `structuredContent` with `discovery.trial.structuredContent`. Treat errors as failed checks. Neither result authorizes an ERP write.

**Try five of your own SKUs.** Use two approved local lists, include a change in pricing basis and preserve leading zeros. Replace the supplier, dates and rows in a private copy outside the repository. Use the local CLI if your data cannot go to a model provider. [Tell us which ERP you use and whether a flag helped](https://rowrivet.com/developers/?utm_source=github&utm_medium=repository&utm_campaign=local_mcp#feedback) without sending any prices or files.

## Connect a local MCP client

**Bundle import.** Use the [release](https://github.com/BillBear/rowrivet-mcp/releases/tag/v1.4.0) if your client accepts unsigned MCP bundles. Follow your organization's installation policy. Compare the SHA-256 with the [publisher's manifest](https://rowrivet.com/developers/manifest.json) before importing. The .mcpb and website ZIP have identical bytes.

```text
4f36b5624b8583f7274a1c626b64a9c19b094227fbc2726c2af97b338a1c639e
```

**Manual setup.** From the folder you intend to keep, run `node tools/rowrivet-local.mjs --config`. It prints the local paths without editing your client. Review the result and merge it into your client's existing local stdio settings. A configuration looks like this.

```json
{
  "mcpServers": {
    "rowrivet-local": {
      "command": "/absolute/path/to/node",
      "args": ["/absolute/path/to/rowrivet-mcp/tools/rowrivet-local.mjs", "--mcp"]
    }
  }
}
```

The server exposes one tool, `inspect_supplier_prices`. After connection, try this request.

> Use inspect_supplier_prices on the public example in https://rowrivet.com/developers/manifest.json under local.example.arguments. Explain the hold and compare the price per piece. Do not use private files, write to any system or send email.

## Codex and Claude Code

Use **one** installation method per client. The commands below add RowRivet’s own plugin catalog from GitHub. Review the [plugin catalog](.claude-plugin/marketplace.json), [tool configuration](mcp.json) and code first. Only install if your organization allows it. Have Git and Node.js 22.12+ ready. Client or model fees can apply separately.

### Codex

On a fresh setup, run this in a shell that supports `&&`. If you already added `rowrivet-tools`, run just the second command.

```sh
codex plugin marketplace add BillBear/rowrivet-mcp && codex plugin add rowrivet@rowrivet-tools
```

Start a new Codex session. Look for `inspect_supplier_prices` in the plugin's tools and [try the public example](#check-the-result).

### Claude Code

Run these commands in the project where you want the checker available. The marketplace is added at user scope. The plugin install is local to this project. Skip the first command if the catalog is already configured. Only trust a project after you have reviewed it.

```sh
claude plugin marketplace add BillBear/rowrivet-mcp
claude plugin install rowrivet@rowrivet-tools --scope local
claude mcp list
```

If your client reports that the folder is untrusted, the connection has not been verified. Review the project and your organization's policies before continuing.

### Check the result

Paste this into a new session with the plugin enabled. It uses only the [published example](./examples/price-basis.json).

> Call inspect_supplier_prices once with this JSON. Do not read files, send email or update anything. Explain why the buyer should hold the line and compare the price per piece.
>
> `{"supplier":"Weidmüller UK","date":"2026-08-01","rows":[{"sku":"1211300000","price":"15.26","currency":"GBP","pack":"1","unit":"PC","per":"1"}],"previousDate":"2026-02-01","previousRows":[{"sku":"1211300000","price":"1468.27","currency":"GBP","pack":"1","unit":"PC","per":"100"}]}`

Expect **one hold**, **+3.93%** and **zero automatic updates**. If the tool was unavailable or the answer differed, [share your outcome](https://rowrivet.com/developers/?utm_source=github&utm_medium=setup&utm_campaign=local_mcp#feedback). No supplier data is needed.

To remove the plugin, run `codex plugin remove rowrivet@rowrivet-tools` or `claude plugin uninstall rowrivet@rowrivet-tools --scope local`. To remove its catalog too, use `codex plugin marketplace remove rowrivet-tools` or `claude plugin marketplace remove rowrivet-tools`.

### Local folder alternative

For a reviewed checkout, clone `https://github.com/BillBear/rowrivet-mcp.git` and keep the folder in place. Use `./rowrivet-mcp` in place of `BillBear/rowrivet-mcp` in the marketplace command. For a direct stdio setup without a plugin, use `codex mcp add rowrivet -- node /absolute/path/to/rowrivet-mcp/tools/rowrivet-local.mjs --mcp` or `claude mcp add --scope local rowrivet -- node /absolute/path/to/rowrivet-mcp/tools/rowrivet-local.mjs --mcp` instead. Replace the path with the real location.

## Gemini CLI

Use Node.js 22.12 or newer. Review the repository and `gemini-extension.json` first. To install from the [Gemini CLI extension gallery](https://geminicli.com/extensions/?name=BillBearrowrivet-mcp), run the following.

```sh
gemini extensions install https://github.com/BillBear/rowrivet-mcp
gemini mcp list
```

Alternatively, validate and install a **local folder**.

```sh
git clone --depth 1 https://github.com/BillBear/rowrivet-mcp.git
gemini extensions validate ./rowrivet-mcp
gemini extensions install ./rowrivet-mcp
gemini mcp list
```

Look for `rowrivet` and `Connected`. If you already added this server manually, keep one connection. This setup uses the current Git checkout. The v1.4.0 MCPB is for bundle clients.

For a first check, open [the public example](https://rowrivet.com/developers/?utm_source=geminicli&utm_medium=setup&utm_campaign=local_mcp#example) and copy its JSON arguments. Ask the agent to run `inspect_supplier_prices` on that JSON alone. Expect a hold for SKU 1211300000 and a **+3.93%** comparable change. Never share a supplier file with a model unless authorized. Your client or model may have its own charges.

To remove the extension, run `gemini extensions uninstall rowrivet`.

## Scope

- One supplier, one current list and an optional earlier list. Each list accepts 1–100 rows. Send structured text fields, preserving leading zeros. The caller selects columns and verifies the effective dates.
- The JSON tool accepts no paths. With an approved folder, the separate file tool takes filenames. The CLI and each MCP message accept up to 1 MiB.
- Keep source rows in your own system. The report returns 1-based positions, flags and percentages. Review holds, large movements and uncertain prior records. Preserve missing rows.
- The process has no telemetry. Your agent, model provider or host may transmit or retain data you provide. Start with the public example. Only share authorized inputs. Use the local CLI directly for sensitive work.
- Local calls do not use the website’s free allowance. Hosted API and remote MCP access are [by request](https://rowrivet.com/developers/?utm_source=github&utm_medium=repository&utm_campaign=local_mcp#hosted). There is no public remote endpoint.

## Tell us how it went

[Share private feedback](mailto:hello@rowrivet.com?subject=RowRivet%20%7C%20Local%20MCP%20feedback%20%5Bgithub%5D&body=Client%20or%20ERP%3A%20%0AStage%20%28setup%2C%20example%2C%20own%20list%2C%20repeat%29%3A%20%0AWhat%20worked%20or%20blocked%20you%3A%20) or [report a reproducible issue](https://github.com/BillBear/rowrivet-mcp/issues). Include your client and the step where you got stuck. Leave out customer data, price sheets, credentials, local paths and private logs. GitHub issues are public.

This repository publishes the RowRivet local distribution and usage instructions. No additional open-source license is granted. See [RowRivet terms](https://rowrivet.com/terms/) and [data handling](https://rowrivet.com/data-handling/).
