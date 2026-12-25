import { expect, test } from "vitest";
import { approvalOptions, formatApprovalTitle } from "../../../agentkit/kit/src/approval";
import { approvalOf, optionOf } from "./approval";

test("what the extension asks is read as it means it", () => {
  const request = { toolName: "bash", risk: "exec", summary: "명령 실행", target: "npm test\nls", pattern: "npm: *" } as const;
  expect(approvalOf(formatApprovalTitle(request))).toEqual({ tool: "bash", risk: "실행", summary: "명령 실행", target: "npm test\nls" });
  expect(approvalOptions(request).map(optionOf)).toEqual([{ label: "이번만 허용" }, { label: "이 세션에서 계속 허용", pattern: "npm: *" }, { label: "항상 허용", pattern: "npm: *" }, { label: "거부" }]);
  expect(approvalOf("고르세요")).toBeUndefined();
});
