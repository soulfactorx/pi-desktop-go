import { expect, test } from "vitest";
import { flatten, layoutTree, userText, type Entry, type TreeNode } from "./tree";

const entry = (id: string, parentId: string | null, role: string, text: string): Entry => ({ id, parentId, type: "message", timestamp: id, message: { role, content: [{ type: "text", text }], timestamp: Number(id) } });

test("moves in only where the conversation branches", () => {
  const entries = [
    entry("1", null, "user", "첫\n질문"),
    entry("2", "1", "assistant", "답"),
    entry("5", "2", "user", "나중"),
    entry("3", "2", "user", "먼저"),
    entry("4", "3", "toolResult", "x"),
    { id: "6", parentId: "5", type: "label", targetId: "2", label: "여기" },
  ];
  const rows = layoutTree(entries, "4");
  expect(rows.map((r) => [r.id, r.depth, r.active, r.here])).toEqual([
    ["1", 0, true, false],
    ["2", 0, true, false],
    ["3", 1, true, true],
    ["5", 1, false, false],
  ]);
  expect(rows[1]).toMatchObject({ label: "여기", at: 2 });
  expect(layoutTree([...entries, { id: "7", parentId: "6", type: "label", targetId: "2" }], "4")[1]!.label).toBeUndefined();
  expect(userText(entries, "1")).toBe("첫\n질문");
});

test("an older Pi's tree is the same", () => {
  const node = (e: Entry, ...children: TreeNode[]): TreeNode => ({ entry: e, children });
  const tree = [{ ...node(entry("1", null, "user", "하나"), node(entry("2", "1", "assistant", "답")), node(entry("3", "1", "assistant", "다른 답"))), label: "처음" }];
  expect(layoutTree(flatten(tree), "2").map((r) => [r.id, r.depth, r.label])).toEqual([
    ["1", 0, "처음"],
    ["2", 1, undefined],
    ["3", 1, undefined],
  ]);
});

test("a very long conversation", () => {
  const entries = Array.from({ length: 20_000 }, (_, i) => entry(String(i), i ? String(i - 1) : null, "user", "x"));
  expect(layoutTree(entries, "19999").filter((r) => r.active)).toHaveLength(20_000);
  expect(layoutTree([], null)).toEqual([]);
});
