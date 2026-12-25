// How agentkit's permissions extension asks (agentkit/kit/src/approval.ts):
// what it is about is in the title, and who may answer in the options.

export interface Approval {
  tool: string;
  risk: string;
  summary: string;
  target: string;
}

const MARK = "[승인 요청] ";

export function approvalOf(title: string): Approval | undefined {
  if (!title.startsWith(MARK)) return undefined;
  const [head = "", ...target] = title.slice(MARK.length).split("\n");
  const [tool = "", risk = "", ...summary] = head.split(" · ");
  return { tool, risk, summary: summary.join(" · "), target: target.join("\n") };
}

/** "항상 허용: npm *" is 항상 허용, for npm *. */
export function optionOf(option: string): { label: string; pattern?: string } {
  const at = option.indexOf(": ");
  return at < 0 ? { label: option } : { label: option.slice(0, at), pattern: option.slice(at + 2) };
}
