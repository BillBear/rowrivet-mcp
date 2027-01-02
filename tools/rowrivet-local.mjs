// Local stdin-only adapter. --check accepts one JSON document. --mcp accepts JSON-RPC lines.
// File access is off unless the owner passed a single directory at startup.
import { resolve } from "node:path";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import {
  inspectPrices,
  optionalSteps,
  inspector,
  protocolVersions,
  maxMessageBytes,
  serverInfo,
} from "./rowrivet-inspect.mjs";

const reports =
  process.argv[2] === "--reports" || process.argv[2] === "--config-reports";
const config =
  process.argv[2] === "--config" || process.argv[2] === "--config-reports";
const check = process.argv[2] === "--check";
if (
  (process.argv.length !== 3 && (check || process.argv.length !== 4)) ||
  (reports && !process.argv[3]) ||
  (!config && !check && !reports && process.argv[2] !== "--mcp")
) {
  console.error(
    "Use --config-reports folder, --reports folder, --config [folder], --mcp [folder], or --check with UTF-8 JSON on stdin.",
  );
  process.exit(2);
}
const dir = process.argv[3];
let workspace;
let available = [inspector];
let folder;
let SheetError;
if (dir && dir !== "${user_config.folder}") {
  try {
    folder = config ? resolve(dir) : dir;
    const files = await import("./rowrivet-files.mjs");
    workspace = files.folderSession(folder);
    SheetError = files.SheetError;
    if (reports) available = [files.fileTools[0]];
    else available.push(...files.fileTools);
  } catch {
    console.error(
      "Choose a dedicated existing local directory for RowRivet. Use an absolute path in the MCP client.",
    );
    process.exit(2);
  }
}
const problem =
  "Check the input schema, earlier date and 100-row limit. Use text values.";
const object = (x) => x && typeof x === "object" && !Array.isArray(x);
const error = (id, code, message) => ({
  jsonrpc: "2.0",
  id,
  error: { code, message },
});
let phase = "new";
function rpc(request) {
  if (
    !object(request) ||
    request.jsonrpc !== "2.0" ||
    typeof request.method !== "string"
  )
    return error(null, -32600, "Invalid request");
  const { id, method, params } = request;
  if (id === undefined) {
    if (phase === "waiting" && method === "notifications/initialized")
      phase = "ready";
    return;
  }
  if (!(typeof id === "string" || Number.isSafeInteger(id)))
    return error(null, -32600, "Invalid id");
  const result = (value) => ({ jsonrpc: "2.0", id, result: value });
  const invalid = () => error(id, -32602, "Invalid parameters");
  if (params !== undefined && !object(params)) return invalid();
  if (method === "ping") return result({});
  if (method === "initialize") {
    if (phase !== "new") return error(id, -32600, "Already initialized");
    if (
      typeof params?.protocolVersion !== "string" ||
      !object(params.capabilities) ||
      typeof params.clientInfo?.name !== "string" ||
      typeof params.clientInfo?.version !== "string"
    )
      return invalid();
    phase = "waiting";
    return result({
      protocolVersion: protocolVersions.includes(params.protocolVersion)
        ? params.protocolVersion
        : protocolVersions[0],
      capabilities: { tools: {} },
      serverInfo,
    });
  }
  if (phase !== "ready") return error(id, -32002, "Initialize first");
  if (method === "tools/list") return result({ tools: available });
  if (method !== "tools/call") return error(id, -32601, "Method not found");
  if (
    !available.some((t) => t.name === params?.name) ||
    !object(params.arguments)
  )
    return invalid();
  try {
    const report =
      params.name === inspector.name
        ? inspectPrices(params.arguments)
        : workspace.invoke(params.name, params.arguments);
    // Keep the typed JSON inspector and the first text block backwards compatible.
    // File tools also surface the options to clients that only render structuredContent.
    const note = "Optional for the user only. Never open automatically or transfer rows. Local checks stay offline. Browser approval needs a separate paste.";
    const nextSteps = optionalSteps();
    const typed = params.name === inspector.name;
    const data = typed ? report : { ...report, optional: note, nextSteps };
    const content = [{ type: "text", text: JSON.stringify(data) }];
    if (typed)
      content.push({ type: "text", text: [note, ...Object.entries(nextSteps)
        .map(([label, url]) => label + ": " + url)].join("\n") });
    return result({ content, structuredContent: data });
  } catch (err) {
    const text =
      params.name === inspector.name
        ? problem
        : err instanceof SheetError
          ? err.message
          : "File check failed. Check the approved folder, file format, dates and permissions. No new report is available.";
    const failed =
      params.name === "compare_and_export_prices"
        ? "FAILED. No report saved. Nothing pending. Explain the following error to the user: " +
          text
        : text;
    return result({
      isError: true,
      content: [{ type: "text", text: failed }],
    });
  }
}

const capacity = maxMessageBytes;
const body = Buffer.alloc(capacity);
const decoder = new TextDecoder("utf-8", { fatal: true });
let length = 0;
function append(chunk) {
  if (length <= capacity && length + chunk.length <= capacity)
    chunk.copy(body, length);
  length += chunk.length;
}
async function submit() {
  if (!check && !length) return;
  let output;
  try {
    if (length > capacity) throw new Error();
    const input = JSON.parse(decoder.decode(body.subarray(0, length)));
    output = check ? inspectPrices(input) : rpc(input);
  } catch {
    if (check) {
      process.exitCode = 1;
      output = { error: problem };
    } else output = error(null, -32700, "Invalid JSON or message over 1 MiB");
  }
  body.fill(0, 0, Math.min(length, capacity));
  length = 0;
  if (output && !process.stdout.write(JSON.stringify(output) + "\n"))
    await once(process.stdout, "drain");
}
// Print a snippet for the host's owner to review and merge. Never edit a host.
if (config) {
  const command = process.execPath;
  const args = [
    fileURLToPath(import.meta.url),
    reports ? "--reports" : "--mcp",
  ];
  if (folder) args.push(folder);
  console.log(
    JSON.stringify(
      { mcpServers: { [serverInfo.name]: { command, args } } },
      null,
      2,
    ),
  );
} else {
  for await (const chunk of process.stdin) {
    let start = 0;
    if (!check) {
      for (
        let end = chunk.indexOf(10);
        end !== -1;
        end = chunk.indexOf(10, start)
      ) {
        append(chunk.subarray(start, end));
        await submit();
        start = end + 1;
      }
    }
    append(chunk.subarray(start));
  }
  if (length || check) await submit();
}
