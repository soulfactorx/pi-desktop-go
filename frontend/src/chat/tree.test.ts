import { expect, test } from "vitest";
import { layoutTree, userText, type TreeNode } from "./tree";

const node = (id: string, role: string, text: string, ...children: TreeNode[]): TreeNode => {
  for (const c of children) c.entry.parentId = id;
  return { entry: { id, parentId: null, type: "message", timestamp: id, message: { role, content: [{ type: "text", text }] } }, children };
};

test("moves in only where the conversation branches", () => {
  const tree = [node("1", "user", "첫\n질문", node("2", "assistant", "답", node("5", "user", "나중"), node("3", "user", "먼저", node("4", "toolResult", "x"))))];
  expect(layoutTree(tree, "4").map((r) => [r.id, r.depth, r.active, r.here])).toEqual([
    ["1", 0, true, false],
    ["2", 0, true, false],
    ["3", 1, true, true],
    ["5", 1, false, false],
  ]);
  expect(userText(tree, "1")).toBe("첫\n질문");
});

test("a very long conversation", () => {
  let last = node("n0", "user", "x");
  for (let i = 1; i < 20_000; i++) last = node(`n${i}`, "user", "x", last);
  expect(layoutTree([last], "n0")).toHaveLength(20_000);
  expect(layoutTree([], null)).toEqual([]);
});
