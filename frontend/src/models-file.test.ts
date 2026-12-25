import { expect, test } from "vitest";
import { emptyModel, isSecret, servers, withoutServer, withServer } from "./models-file";

const data = {
  providers: {
    mine: { baseUrl: "http://a/v1", api: "openai-completions", apiKey: "sk", compat: { x: 1 }, models: [{ id: "m", cost: 3 }, { id: "p", type: "image" }] },
    other: { baseUrl: "http://b/v1" },
  },
};

test("a server is changed, and what the form doesn't show stays", () => {
  const [form] = servers(data);
  expect(form!.models).toEqual([emptyModel("m")]);
  const next = withServer(data, { ...form!, id: "ours", models: [{ ...form!.models[0]!, image: true, contextWindow: "128,000" }] }, "mine");
  expect(next).toEqual({
    providers: {
      ours: { ...data.providers.mine, models: [{ id: "m", cost: 3, input: ["text", "image"], contextWindow: 128000 }, { id: "p", type: "image" }] },
      other: data.providers.other,
    },
  });
  expect(() => withServer(data, { ...form!, id: "other" }, "mine")).toThrow("이미");
  expect(withServer(data, servers(data)[1]!, "other")).toEqual(data);
  expect(withoutServer(data, "mine")).toEqual({ providers: { other: data.providers.other } });
});

test("a key that is written out is a secret", () => {
  expect(["sk-1", "$KEY", "${KEY}", "!pass show x", "", undefined].map(isSecret)).toEqual([true, false, false, false, false, false]);
});
