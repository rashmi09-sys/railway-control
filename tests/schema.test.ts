import { readFileSync } from "node:fs";
import { buildClientSchema, NoDeprecatedCustomRule, parse, validate, type IntrospectionQuery } from "graphql";
import { describe, expect, it } from "vitest";
import { DEPLOYMENT_STATUSES } from "@/domain/status";
import { NAMES_QUERY, START_MUTATION, STATE_QUERY, STOP_MUTATION } from "@/server/railway/operations";

/**
 * The vendored schema is Railway's own (railwayapp/cli src/gql/schema.json,
 * latest commit 5a07ac2 on 2026-11-06; the schema file itself was last refreshed
 * by Railway on 2026-09-28 in 4a13c46). If a field we select is renamed or removed,
 * this fails here instead of in production.
 */
const raw = JSON.parse(readFileSync("schema/railway.introspection.json", "utf8")) as { data?: IntrospectionQuery } & IntrospectionQuery;
const schema = buildClientSchema(raw.data ?? raw);

describe("GraphQL documents match Railway's schema", () => {
  it.each([
    ["ControlState", STATE_QUERY],
    ["ControlNames", NAMES_QUERY],
    ["ControlStart", START_MUTATION],
    ["ControlStop", STOP_MUTATION],
  ])("%s validates and uses no deprecated fields", (_name, doc) => {
    expect(validate(schema, parse(doc)).map((e) => e.message)).toEqual([]);
    expect(validate(schema, parse(doc), [NoDeprecatedCustomRule]).map((e) => e.message)).toEqual([]);
  });

  it("DeploymentStatus enum matches exactly", () => {
    const type = schema.getType("DeploymentStatus");
    const values = type && "getValues" in type ? type.getValues().map((v) => v.name) : [];
    expect([...values].sort()).toEqual([...DEPLOYMENT_STATUSES].sort());
  });

  it("start returns a deployment ID; stop returns a boolean", () => {
    const m = schema.getMutationType()!.getFields();
    expect(String(m.serviceInstanceDeployV2!.type)).toBe("String!");
    expect(String(m.deploymentRemove!.type)).toBe("Boolean!");
  });
});
