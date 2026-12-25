import { expect, test } from "vitest";
import { hardKey, keyCode, Mirror, wheel, withCtrl } from "./terminal-keys";

test("keys", () => {
  expect([keyCode("↑", false), keyCode("↑", true), keyCode("Esc", true), keyCode("^C", false)]).toEqual(["\x1b[A", "\x1bOA", "\x1b", "\x03"]);
  expect(["c", "D", "[", " ", "가", "ab", "?"].map(withCtrl)).toEqual(["\x03", "\x04", "\x1b", "\x00", "가", "ab", "\x7f"]);
  expect(wheel(-2, 0, 5)).toBe("\x1b[<64;1;5M\x1b[<64;1;5M");
});

test("a touch keyboard is followed by what its field holds", () => {
  const m = new Mirror("\n\n");
  const steps = (...values: string[]) => values.map((v) => m.update(`\n\n${v}`, false));
  expect(steps("ㅎ", "하", "한", "한ㄱ", "한글")).toEqual(["ㅎ", "\x7f하", "\x7f한", "ㄱ", "\x7f글"]);
  expect(steps("한글", "한", "한 the", "한 then", "한 then\n")).toEqual(["", "\x7f", " the", "n", "\r"]);
  expect(m.update("\n", false)).toBe("\x7f".repeat("한 then\n".length + 1)); // and one that was there before
});

test("a character that went with Ctrl is not deleted later", () => {
  const m = new Mirror("\n");
  expect(m.update("\na", false)).toBe("a");
  expect(m.update("\nac", true)).toBe("\x03");
  expect(m.update("\na", false)).toBe("");
  expect(m.update("\n", false)).toBe("\x7f");
});

test("keys of a real keyboard", () => {
  const key = (key: string, ctrlKey = false) => hardKey({ key, ctrlKey }, false);
  expect([key("ArrowUp"), key("c", true), key("v", true), key("c"), key("Unidentified"), key("Enter"), key("Shift", true)]).toEqual(["\x1b[A", "\x03", "", "", "", "", ""]);
});
