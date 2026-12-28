import { expect, test } from "vitest";
import type { ChatItem } from "./chat-state";
import { fromFolder, placeOf, touched } from "./touched";

const tool = (toolName: string, path: string, status = "done") =>
  ({ kind: "tool", key: path, toolCallId: path, toolName, args: { path }, status, output: "" }) as ChatItem;

test("files a conversation used", () => {
  const items = [tool("read", "a.ts"), tool("edit", "/w/b.ts"), tool("edit", "./a.ts"), tool("write", "/else/c", "error"), tool("bash", "x"), tool("read", "/else/d")];
  expect(touched(items, "/w").map((f) => [f.shown, f.did.join()])).toEqual([
    ["/else/d", "읽음"],
    ["a.ts", "읽음,고침"],
    ["b.ts", "고침"],
  ]);
});

test("paths of either system", () => {
  expect(placeOf({ file_path: "src/a.ts" }, "C:\\w")).toBe("C:\\w\\src/a.ts");
  expect(fromFolder("c:\\W\\src\\a.ts", "C:\\w")).toBe("src/a.ts");
  expect(placeOf({}, "/w")).toBeUndefined();
});
