# RowRivet · Supplier price checks for MCP

A supplier changes a part from **£1,468.27 per 100** to **£15.26 each**. A spreadsheet comparing the two price cells shows a 98.96% drop. The price per piece actually **rose 3.93%**.

RowRivet compares price lists by exact SKU and flags changes in currency, pack size and pricing units before an ERP import. Run it locally from an MCP client, a Node.js script or the command line. The checker is read-only and never writes prices.

[Try the example with your agent](https://rowrivet.com/developers/?utm_source=github&utm_medium=repository&utm_campaign=local_mcp#agent) · [Download the MCP bundle](https://github.com/BillBear/rowrivet-mcp/releases/download/v1.1.0/rowrivet-local-1.1.0.mcpb) · [Input and output guide](./USAGE.md) · [中文指南](https://rowrivet.com/zh/developers/?utm_source=github&utm_medium=repository&utm_campaign=local_mcp)

## Run one real comparison

Use Node.js 22.12 or later. Review the files in this repository or the [official ZIP](https://rowrivet.com/developers/rowrivet-local-1.1.0.zip) before running them. No package installation, network, account or API key is required by the checker.

```sh
node examples/review.mjs
```

[Input](./examples/price-basis.json) and [expected output](./examples/price-basis-result.json) use one article from two [Weidmüller UK published price lists](https://www.weidmuller.co.uk/en/sales/price_list.jsp). The example uses list prices, which may differ from a buyer's net cost.

| SKU | February 2026 | August 2026 | Result |
| --- | --- | --- | --- |
| 1211300000 | £14.6827 per piece | £15.26 per piece | `hold` with a +3.93% comparable change |

The change in pricing quantity needs a buyer’s review. The calculated percentage never clears a hold.

## Connect a local MCP client

**Bundle import.** Use the [release](https://github.com/BillBear/rowrivet-mcp/releases/tag/v1.1.0) if your client accepts unsigned MCP bundles. Follow your organization's installation policy. Compare the SHA-256 with the [publisher's manifest](https://rowrivet.com/developers/manifest.json) before importing. The .mcpb and website ZIP have identical bytes.

```text
c882472687cf8ec473cd5ac83521335836aff7ad206b9d4d513ba7b6ae073c4b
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

Use **one** installation method per client. These are local installation options from RowRivet’s own repository. Review the checkout, including the manifests, before trusting a plugin or running a command. Keep the directory in place. Client or model fees can apply separately.

```sh
git clone --depth 1 https://github.com/BillBear/rowrivet-mcp.git
```

**Codex.** From the parent directory of the checkout, add the local plugin catalog and install the checker. Restart the client, then look for `inspect_supplier_prices`.

```sh
codex plugin marketplace add ./rowrivet-mcp
codex plugin add rowrivet@rowrivet-tools
codex mcp list
```

**Claude Code.** Run the following commands from the project where you want to use the tool. This example assumes the checkout is in `./rowrivet-mcp`. Approve the project and tool only if you trust them.

```sh
claude plugin marketplace add ./rowrivet-mcp
claude plugin install rowrivet@rowrivet-tools --scope local
claude mcp list
```

If your organization only permits direct stdio setup, use `codex mcp add rowrivet -- node /absolute/path/to/rowrivet-mcp/tools/rowrivet-local.mjs --mcp` or `claude mcp add --scope local rowrivet -- node /absolute/path/to/rowrivet-mcp/tools/rowrivet-local.mjs --mcp` instead. Replace the path with the real location.

Run the [public example](./examples/price-basis.json) first. Check for one hold and **+3.93%**, then [share your outcome](https://rowrivet.com/developers/?utm_source=github&utm_medium=setup&utm_campaign=local_mcp#feedback) if you wish. No supplier data is needed for feedback. To remove the local plugin, run `codex plugin remove rowrivet@rowrivet-tools` or `claude plugin uninstall rowrivet@rowrivet-tools --scope local`.

## Gemini CLI

Use Node.js 22.12 or newer. Review the repository and `gemini-extension.json` first. From the parent of a fresh checkout, install the **local folder** and check the connection:

```sh
git clone --depth 1 https://github.com/BillBear/rowrivet-mcp.git
gemini extensions validate ./rowrivet-mcp
gemini extensions install ./rowrivet-mcp
gemini mcp list
```

Look for `rowrivet` and `Connected`. If you already added this server manually, keep one connection. This setup uses the current Git checkout. The original v1.1.0 MCPB is for bundle clients.

For a first check, open [the public example](https://rowrivet.com/developers/?utm_source=geminicli&utm_medium=setup&utm_campaign=local_mcp#example) and copy its JSON arguments. Ask the agent to run `inspect_supplier_prices` on that JSON alone. Expect a hold for SKU 1211300000 and a **+3.93%** comparable change. Never share a supplier file with a model unless authorized. Your client or model may have its own charges.

To remove the extension, run `gemini extensions uninstall rowrivet`.

## Scope

- One supplier, one current list and an optional earlier list. Each list accepts 1–100 rows. Send structured text fields, preserving leading zeros. The caller selects columns and verifies the effective dates.
- Input is JSON. A path to a spreadsheet cannot be passed to the tool. The CLI and each MCP message accept up to 1 MiB.
- Keep source rows in your own system. The report returns 1-based positions, flags and percentages. Review holds, large movements and uncertain prior records. Preserve missing rows.
- The process has no telemetry. Your agent, model provider or host may transmit or retain data you provide. Start with the public example. Only share authorized inputs. Use the local CLI directly for sensitive work.
- Local calls do not use the website’s free allowance. Hosted API and remote MCP access are [by request](https://rowrivet.com/developers/?utm_source=github&utm_medium=repository&utm_campaign=local_mcp#hosted). There is no public remote endpoint.

## Tell us how it went

[Share private feedback](mailto:hello@rowrivet.com?subject=RowRivet%20%7C%20Local%20MCP%20feedback%20%5Bgithub%5D&body=Client%20or%20ERP%3A%20%0AStage%20%28setup%2C%20example%2C%20own%20list%2C%20repeat%29%3A%20%0AWhat%20worked%20or%20blocked%20you%3A%20) or [report a reproducible issue](https://github.com/BillBear/rowrivet-mcp/issues). Include your client and the step where you got stuck. Leave out customer data, price sheets, credentials, local paths and private logs. GitHub issues are public.

This repository publishes the RowRivet local distribution and usage instructions. No additional open-source license is granted. See [RowRivet terms](https://rowrivet.com/terms/) and [data handling](https://rowrivet.com/data-handling/).
