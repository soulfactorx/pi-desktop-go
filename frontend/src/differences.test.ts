import { expect, test } from "vitest";
import type { Resource } from "./bridge";
import { missingPackages, placeThere, serverDifferences, serverFor, settingDifferences, withServerOf } from "./differences";

test("settings are compared whatever their order, without those of one machine alone", () => {
  expect(settingDifferences({ a: { x: 1, y: 2 }, b: 1, shellPath: "/z", packages: ["npm:x"] }, { a: { y: 2, x: 1 }, b: 2 })).toEqual([{ key: "b", mine: 1, theirs: 2 }]);
});

test("a key that is written out never goes to another machine", () => {
  const mine = { baseUrl: "u", apiKey: "sk-mine", headers: { "x-key": "secret", "x-env": "$K" }, models: [{ id: "m", headers: { a: "secret" } }] };
  const { server, left } = serverFor(mine, undefined);
  expect(JSON.stringify(server)).not.toMatch(/sk-mine|secret/);
  expect([left, server.headers]).toEqual([true, { "x-env": "$K" }]);
  const theirs = { providers: { s: { baseUrl: "old", apiKey: "sk-theirs", headers: { "x-key": "own" } }, other: {} } };
  expect(withServerOf(theirs, "s", mine).providers).toMatchObject({ s: { baseUrl: "u", apiKey: "sk-theirs", headers: { "x-key": "own", "x-env": "$K" } }, other: {} });
  // Only their keys differ: that is no difference.
  expect(serverDifferences({ providers: { s: { baseUrl: "u", apiKey: "sk-1" } } }, { providers: { s: { baseUrl: "u", apiKey: "sk-2" } } })).toEqual([]);
});

test("packages and places on the other machine", () => {
  expect(missingPackages({ packages: ["npm:a", { source: "git:b" }, "./c"] }, { packages: ["npm:a"] })).toEqual(["git:b"]);
  const r = { root: "/home/a/.pi/agent/skills/one", builtin: false } as Resource;
  expect(placeThere(r, "/home/a/.pi/agent", "C:\\Users\\b\\.pi\\agent")).toBe("C:\\Users\\b\\.pi\\agent\\skills\\one");
  expect(placeThere(r, "/home/a/.pi/agen", "/x")).toBeUndefined();
});
