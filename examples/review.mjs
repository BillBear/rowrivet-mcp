// Run from the extracted kit with Node.js 22.12 or later.
import { inspectPrices } from "../tools/rowrivet-inspect.mjs";
import input from "./price-basis.json" with { type: "json" };

console.log(JSON.stringify(inspectPrices(input), null, 2));
