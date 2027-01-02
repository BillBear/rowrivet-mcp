// Read-only, in-process integration. No account, network, approval, export or ERP writes.
// The human workflow and this adapter deliberately share all price and identity rules.
import {
  SMALL,
  compareLists,
  defaultThreshold,
  prepare,
  analyze,
} from "../commerce/intake/update/engine.js";
import {
  fields,
  literal,
  safeCode,
  validDate,
} from "../commerce/intake/update/input.js";

export const serverInfo = { name: "rowrivet-local", version: "1.4.0" };
export const protocolVersions = ["2025-11-25", "2025-06-18"];
export const maxMessageBytes = 1024 * 1024;
// A closed list of public destinations. Never interpolate tool arguments or results.
export function optionalSteps(workbook = false) {
  const source = workbook ? "mcpreport" : "mcpresult";
  const base = "https://rowrivet.com/developers/?utm_source=" + source + "#";
  return {
    "Check a full list in the browser": base + "full-list",
    "Save approved prices for next time": base + "reuse",
    "Plan an ERP connection": base + "erp",
    "Share a verdict without prices": base + "feedback",
  };
}
const required = ["sku", "price", "currency", "pack", "unit"];
const columns = [
  ...required,
  "per",
  "minimum",
  "barcode",
  "internal",
  "description",
];
const props = Object.fromEntries(
  columns.map((key) => [
    key,
    { type: "string", maxLength: 240, description: fields[key][0] },
  ]),
);
props.per.description =
  "Number of units priced, e.g. 100 for a price per 100 PC. Separate from pack.";
props.sku.description =
  "Exact supplier item code as text, including any leading zeros.";
props.price.description =
  "Decimal price for the quantity in per. Use plain text, e.g. 15.26.";
props.currency.description = "Three-letter currency code such as GBP.";
props.pack.description =
  "Units in one pack, independent of the pricing quantity.";
props.unit.description = "Unit of measure, e.g. PC for a piece.";
const date = {
  type: "string",
  format: "date",
  pattern: "^20[0-9]{2}-[0-9]{2}-[0-9]{2}$",
};
const rows = {
  type: "array",
  minItems: 1,
  maxItems: SMALL,
  items: {
    type: "object",
    required,
    properties: props,
    additionalProperties: false,
  },
};
const actions = {
  add: "add",
  change: "update",
  same: "unchanged",
  held: "hold",
  missing: "missing",
};
const outcomes = [...Object.values(actions), "large"];
const index = { type: "integer", minimum: 1, maximum: SMALL };
const position = { ...index, type: ["integer", "null"] };
export const inspector = {
  name: "inspect_supplier_prices",
  description:
    "Review 1–100 text rows per list for one supplier. Supply previousRows and an earlier previousDate together. Positions are 1-based. Treat hold, large and uncertain prior rows as requiring review. Never delete missing rows. No approval, ERP write or quotation.",
  inputSchema: {
    type: "object",
    additionalProperties: false,
    required: ["supplier", "date", "rows"],
    properties: {
      supplier: { type: "string", minLength: 1, maxLength: 96 },
      date,
      rows,
      previousDate: date,
      previousRows: rows,
    },
    dependentRequired: {
      previousDate: ["previousRows"],
      previousRows: ["previousDate"],
    },
  },
  outputSchema: {
    type: "object",
    additionalProperties: false,
    required: [
      "version",
      "readOnly",
      "counts",
      "alertPercent",
      "unpricedOrUncertainPriorRows",
      "items",
    ],
    properties: {
      version: { type: "integer", const: 1 },
      readOnly: { type: "boolean", const: true },
      counts: {
        type: "object",
        additionalProperties: false,
        required: outcomes,
        properties: Object.fromEntries(
          outcomes.map((key) => [
            key,
            { type: "integer", minimum: 0, maximum: SMALL },
          ]),
        ),
      },
      alertPercent: { type: "integer", const: defaultThreshold },
      unpricedOrUncertainPriorRows: {
        type: "array",
        items: index,
        maxItems: SMALL,
      },
      items: {
        type: "array",
        minItems: 1,
        maxItems: 2 * SMALL,
        items: {
          type: "object",
          additionalProperties: false,
          required: ["row", "priorRow", "action"],
          properties: {
            row: position,
            priorRow: position,
            action: { type: "string", enum: outcomes },
            reason: { type: "string" },
            comparableChange: {
              type: "string",
              description:
                "Indicative change on a common basis. Never clears a hold.",
            },
            change: { type: "string" },
          },
        },
      },
    },
  },
  annotations: {
    title: "Review a supplier price update",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
};
const record = (v) =>
  v !== null &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  Object.getPrototypeOf(v) === Object.prototype;
function requireInput(ok) {
  if (!ok)
    throw new TypeError(
      "Invalid price review. Check dates, text fields and the 100-row limit.",
    );
}
function sheet(list) {
  requireInput(Array.isArray(list) && list.length >= 1 && list.length <= SMALL);
  for (const row of list) {
    requireInput(record(row) && required.every((k) => Object.hasOwn(row, k)));
    requireInput(
      Object.entries(row).every(([k, v]) => columns.includes(k) && literal(v)),
    );
  }
  // Keep mapped but blank cells. The browser engine must see omissions and hold them.
  const keys = columns.filter((k) => list.some((r) => Object.hasOwn(r, k)));
  const map = Object.fromEntries(keys.map((k) => [k, fields[k][0]]));
  const quote = (v) => '"' + (v ?? "").replaceAll('"', '""') + '"';
  const text = [
    Object.values(map).join("\t"),
    ...list.map((r) => keys.map((k) => quote(r[k])).join("\t")),
  ].join("\n");
  return { text, map };
}

// The browser has separate opt-ins for these additions. A read-only caller
// cannot provide that confirmation. Keep the reason without exposing the GTIN.
function pendingAddition(entry) {
  if (entry.kind !== "add") return "";
  if (entry.packaging)
    return entry.packaging.shared
      ? "Check packaging level and shared barcode"
      : "Check packaging level against earlier items";
  if (entry.shared) return "Check shared barcode, pack and price unit";
  if (entry.unmatched === "internal")
    return "Check internal SKU for a possible replacement";
  if (entry.unmatched) return "No SKU overlap. Check both code columns";
  return "";
}

export function inspectPrices(input) {
  requireInput(
    record(input) &&
      Object.keys(input).every((k) =>
        Object.hasOwn(inspector.inputSchema.properties, k),
      ),
  );
  const { supplier, date, rows, previousDate, previousRows } = input;
  requireInput(safeCode(supplier) && supplier.length <= 96 && validDate(date));
  requireInput(
    Object.hasOwn(input, "previousRows") ===
      Object.hasOwn(input, "previousDate"),
  );
  const options = { supplier, date, ...sheet(rows) };
  if (Object.hasOwn(input, "previousRows")) {
    requireInput(validDate(previousDate) && previousDate < date);
    options.previous = { date: previousDate, ...sheet(previousRows) };
  }
  return summarize(analyze(prepare(options)));
}
export function compareFileRows(current, previous) {
  return summarize(compareLists(sheet(current), sheet(previous)));
}
function summarize(review) {
  const counts = Object.fromEntries(outcomes.map((name) => [name, 0]));
  const items = review.entries.map((entry) => {
    const pending = pendingAddition(entry);
    const action = pending
      ? "hold"
      : entry.large
        ? "large"
        : actions[entry.kind];
    const reason = entry.note || pending;
    counts[action]++;
    // Return row references and controlled explanations only. Never relay supplier free text to an agent.
    return {
      row: entry.item ? entry.source - 1 : null,
      priorRow: entry.old ? entry.old.source - 1 : null,
      action,
      ...(reason && { reason }),
      ...(entry.hint && { comparableChange: entry.hint.percent }),
      ...(entry.percent && { change: entry.percent }),
    };
  });
  return {
    version: 1,
    readOnly: true,
    counts,
    alertPercent: review.threshold,
    unpricedOrUncertainPriorRows: review.unresolved.map(
      (entry) => entry.source - 1,
    ),
    items,
  };
}
