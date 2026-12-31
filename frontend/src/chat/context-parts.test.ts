import { expect, test } from "vitest";
import { compactionOf, estimateTokens, partsOf } from "./context-parts";

test("글의 길이로 토큰을 어림한다", () => {
  expect(["", "abcdefgh", "가나다라"].map(estimateTokens)).toEqual([0, 2, 3]);
});

test("대화를 종류별로 나누고, 나머지는 시스템 몫으로 둔다", () => {
  const messages = [
    { role: "user", content: "a".repeat(400) },
    { role: "user", content: [{ type: "image", data: "x".repeat(9000) }] },
    { role: "assistant", content: [{ type: "thinking", thinking: "b".repeat(200) }, { type: "text", text: "c".repeat(400) }, { type: "toolCall", name: "bash", arguments: { command: "ls" } }] },
    { role: "toolResult", content: [{ type: "text", text: "d".repeat(800) }] },
    { role: "bashExecution", command: "pwd", output: "/x" },
    { role: "bashExecution", command: "cat", output: "z".repeat(4000), excludeFromContext: true },
    { role: "compactionSummary", summary: "e".repeat(400) },
  ];
  const parts = partsOf(messages, 5000);
  expect(Object.fromEntries(parts.map((p) => [p.key, p.tokens]))).toEqual({ system: 3243, user: 1300, assistant: 100, thinking: 50, toolCall: 5, toolResult: 200, bash: 2, summary: 100 });
  expect(parts.reduce((n, p) => n + p.tokens, 0)).toBe(5000);
});

test("어림이 전체보다 크면 줄이고, 전체를 모르면 어림만 둔다", () => {
  const messages = [{ role: "user", content: "a".repeat(4000) }];
  expect(partsOf(messages, 500)).toEqual([{ key: "user", tokens: 500 }]);
  expect(partsOf(messages, null)).toEqual([{ key: "user", tokens: 1000 }]);
});

test("요약 설정은 모델, 폴더, 사용자의 순서로 정한다", () => {
  expect(compactionOf(undefined, undefined, "a/b")).toEqual({ reserve: 16384, keep: 20000 });
  const user = { compaction: { reserveTokens: 30000, modelOverrides: { "a/b": { reserveTokens: 400000 } } } };
  const project = { compaction: { reserveTokens: -1, keepRecentTokens: 10000 } };
  expect(compactionOf(user, project, "x/y")).toEqual({ reserve: 30000, keep: 10000 });
  expect(compactionOf(user, project, "a/b")).toEqual({ reserve: 400000, keep: 10000 });
});
