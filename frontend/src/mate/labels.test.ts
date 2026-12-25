import { expect, test } from "vitest";
import type { DutyView } from "../../../agentkit/runner/src/view-types";
import { describeGrant, describeTrigger, isInside, lasted, nextRun, ownDuties } from "./labels";

test("when a duty runs is told in words", () => {
  expect(describeTrigger({ kind: "daily", time: "09:00", weekdays: [1, 2] })).toBe("월·화 09:00");
  expect(describeTrigger({ kind: "daily", time: "09:00", weekdays: [0, 1, 2, 3, 4, 5, 6] })).toBe("매일 09:00");
  expect(describeTrigger({ kind: "interval", minutes: 120, from: "08:00", to: "20:00" })).toBe("08:00~20:00 2시간마다");
});

test("what a duty waits for", () => {
  const duty = { enabled: true, queued: false, trigger: { kind: "interval", minutes: 60 }, nextRunAt: 1 } as DutyView;
  expect(nextRun(duty, 2, false)).toBe("곧 실행");
  expect(nextRun(duty, 2, true)).toBe("쉬는 중");
  expect(nextRun({ ...duty, enabled: false }, 2, false)).toBe("꺼짐");
  expect(nextRun({ ...duty, trigger: { kind: "git" }, nextRunAt: undefined }, 2, false)).toBe("지켜보는 중");
});

test("names and folders", () => {
  expect(describeGrant("mcp__github__list_prs")).toBe("github의 list_prs");
  expect(ownDuties([{ id: "chat-1" }, { id: "brief" }])).toEqual([{ id: "brief" }]);
  expect(isInside("C:\\Users\\a\\x", "c:/users/a")).toBe(true);
  expect(isInside("/a/bc", "/a/b")).toBe(false);
  expect(lasted({ startedAt: 0, endedAt: 61_000 })).toBe("1분 1초");
});
