import { expect, test } from "vitest";
import { fields, fromText, valueAt, withValue } from "./settings-form";

const schema = {
  $defs: { Level: { enum: ["low", "high"] } },
  properties: {
    $schema: { type: "string" },
    theme: { type: "string" },
    idle: { anyOf: [{ type: "number" }, { type: "string", const: "disabled" }] },
    models: { type: "object", patternProperties: { "^.*$": { type: "string" } } },
    tools: { type: "array", items: { type: "string" } },
    retry: { type: "object", properties: { enabled: { type: "boolean" }, provider: { type: "object", properties: { timeoutMs: { type: "number" } } } } },
    defaultThinkingLevel: { $ref: "#/$defs/Level", description: "처음" },
  },
};

test("a form is made from the schema, the common ones first", () => {
  const all = fields(schema);
  expect(all.map((f) => f.path.join("."))).toEqual(["defaultThinkingLevel", "retry.enabled", "theme", "idle", "tools", "retry.provider.timeoutMs"]);
  expect(all[0]).toMatchObject({ options: ["low", "high"], description: "처음" });
  const idle = all[3]!;
  expect([fromText(idle, "disabled"), fromText(idle, "50"), fromText(idle, " ")]).toEqual(["disabled", 50, undefined]);
  expect(() => fromText(idle, "곧")).toThrow();
  expect(fromText(all[4]!, "a\n\n b ")).toEqual(["a", "b"]);
});

test("one value changes and the others stay", () => {
  const data = { x: 1, retry: { maxRetries: 2 } };
  const on = withValue(data, ["retry", "provider", "timeoutMs"], 5);
  expect(on).toEqual({ x: 1, retry: { maxRetries: 2, provider: { timeoutMs: 5 } } });
  expect(valueAt(on, ["retry", "provider", "timeoutMs"])).toBe(5);
  expect(withValue(on, ["retry", "provider", "timeoutMs"], undefined)).toEqual(data);
  expect(withValue({ retry: { enabled: true } }, ["retry", "enabled"], undefined)).toEqual({});
});
