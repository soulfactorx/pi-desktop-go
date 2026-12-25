import { expect, test } from "vitest";
import { keyCode, wheel, withCtrl } from "./terminal-keys";

test("keys", () => {
  expect([keyCode("↑", false), keyCode("↑", true), keyCode("Esc", true), keyCode("^C", false)]).toEqual(["\x1b[A", "\x1bOA", "\x1b", "\x03"]);
  expect(["c", "D", "[", " ", "가", "ab", "?"].map(withCtrl)).toEqual(["\x03", "\x04", "\x1b", "\x00", "가", "ab", "\x7f"]);
  expect(wheel(-2, 0, 5)).toBe("\x1b[<64;1;5M\x1b[<64;1;5M");
});
