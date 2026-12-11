// Writes sample-10k.gpx: a synthetic 10.2 km run (see samples.mjs).
import { writeFileSync } from "node:fs";
import { honestRun } from "./samples.mjs";

writeFileSync(new URL("./sample-10k.gpx", import.meta.url), honestRun(Date.parse("2026-12-12T10:00:00Z") / 1000));
console.log("sample-10k.gpx written");
