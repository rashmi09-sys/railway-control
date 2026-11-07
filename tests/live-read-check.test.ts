import { readFileSync } from "node:fs";
import { parse, print } from "graphql";
import { describe, expect, it } from "vitest";
import { NAMES_QUERY, STATE_QUERY } from "@/server/railway/operations";
// @ts-expect-error plain .mjs script without type declarations
import * as script from "../scripts/live-read-check.mjs";

// Normalise: same operations and fragments, regardless of whitespace or order.
const canonical = (doc: string) =>
  parse(doc)
    .definitions.map((d) => print(d))
    .sort()
    .join("\n");

describe("scripts/live-read-check.mjs", () => {
  it("sends exactly the app's read queries", () => {
    expect(canonical(script.STATE_QUERY)).toBe(canonical(STATE_QUERY));
    expect(canonical(script.NAMES_QUERY)).toBe(canonical(NAMES_QUERY));
  });

  it("contains no mutation", () => {
    const source = readFileSync("scripts/live-read-check.mjs", "utf8");
    expect(source).not.toMatch(/^\s*mutation\b/m);
    expect(source).not.toMatch(/\b(serviceInstanceDeploy\w*|deploymentRemove|deploymentStop|deploymentRestart|deploymentRedeploy|serviceDelete)\b/);
  });
});
