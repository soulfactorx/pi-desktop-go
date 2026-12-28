import { expect, test } from "vitest";
import { DEFAULT, read } from "./theme";

test("what isn't sound of a theme is left out", () => {
  expect(read(null)).toEqual(DEFAULT);
  expect(read("{")).toEqual(DEFAULT);
  expect(read("null")).toEqual(DEFAULT);
  const given = { mode: "dark", preset: "__proto__", size: 99, code: 15, spacing: "wide", own: { dark: { bg: "#112233", text: "url(x)", "--x": "#112233" } } };
  expect(read(JSON.stringify(given))).toEqual({ ...DEFAULT, mode: "dark", code: 15, spacing: "wide", own: { light: {}, dark: { bg: "#112233" } } });
});
