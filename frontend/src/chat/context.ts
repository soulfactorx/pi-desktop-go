/**
 * What fills a conversation's context, and when Pi sums it up by itself.
 * Ported from pi-desktop's context-breakdown.ts. Pi only tells how much is
 * used in all: the parts are estimated from the messages.
 */
import { isObject, type Json } from "../json";

/** In the order they are shown */
export const PARTS = {
  system: "시스템 프롬프트와 도구 설명 등",
  user: "질문",
  assistant: "답",
  thinking: "생각",
  toolCall: "도구에 시킨 것",
  toolResult: "도구의 결과",
  bash: "직접 실행한 명령",
  summary: "앞 대화의 요약",
} as const;
export type PartKey = keyof typeof PARTS;
export type Part = { key: PartKey; tokens: number };

/** Four bytes are about a token: an English word, or a Korean letter and a third. */
export function estimateTokens(text: string): number {
  return Math.ceil(new TextEncoder().encode(text).length / 4);
}

/** Models count them differently; about right for one the size of a screen */
const IMAGE = 1200;

const lengthOf = (value: unknown): number => (value === undefined || value === null ? 0 : estimateTokens(typeof value === "string" ? value : JSON.stringify(value)));

/**
 * The parts of Pi's get_messages. With what Pi says is used in all, the rest
 * is what isn't in the messages: the system prompt, the tools, AGENTS.md.
 */
export function partsOf(messages: readonly unknown[], total: number | null | undefined): Part[] {
  const sums = Object.fromEntries(Object.keys(PARTS).map((k) => [k, 0])) as Record<PartKey, number>;
  const read = (content: unknown, words: PartKey) => {
    for (const block of Array.isArray(content) ? content : [content]) {
      if (!isObject(block)) sums[words] += lengthOf(block);
      else if (block.type === "text") sums[words] += lengthOf(block.text);
      else if (block.type === "image") sums[words] += IMAGE;
      else if (block.type === "thinking") sums.thinking += lengthOf(block.thinking);
      else if (block.type === "toolCall") sums.toolCall += lengthOf(block.name) + lengthOf(block.arguments);
      else sums[words] += lengthOf(block);
    }
  };
  for (const m of messages) {
    if (!isObject(m)) continue;
    if (m.role === "assistant" || m.role === "toolResult") read(m.content, m.role);
    else if (m.role === "user" || m.role === "custom") read(m.content, "user");
    else if (m.role === "bashExecution") {
      // One run with `!!` isn't told to the model.
      if (!m.excludeFromContext) sums.bash += lengthOf(m.command) + lengthOf(m.output);
    } else if (m.role === "compactionSummary" || m.role === "branchSummary") sums.summary += lengthOf(m.summary);
    else if (m.role === "system") {
      read(m.content, "system");
      sums.system += lengthOf(m.sections) + lengthOf(m.toolsAdded);
    }
  }
  const known = Object.values(sums).reduce((a, b) => a + b, 0);
  if (total && known > total) for (const key of Object.keys(sums) as PartKey[]) sums[key] = Math.round((sums[key] * total) / known);
  else if (total) sums.system += total - known;
  return (Object.keys(PARTS) as PartKey[]).map((key) => ({ key, tokens: sums[key] })).filter((p) => p.tokens > 0);
}

export interface Compaction {
  /** It begins when less than this is left */
  reserve: number;
  /** What it leaves as it is, at the end */
  keep: number;
}

/** As Pi decides them: for the model, then for all, the project's before the user's. */
export function compactionOf(user: Json | undefined, project: Json | undefined, model: string | undefined): Compaction {
  const own = [project, user].map((s) => (isObject(s?.compaction) ? s.compaction : {}));
  const forModel = own.map((c) => (model && isObject(c.modelOverrides) && isObject(c.modelOverrides[model]) ? (c.modelOverrides[model] as Json) : {}));
  const pick = (key: string, fallback: number) => [...forModel, ...own].map((c) => c[key]).find((v): v is number => Number.isSafeInteger(v) && (v as number) >= 0) ?? fallback;
  return { reserve: pick("reserveTokens", 16384), keep: pick("keepRecentTokens", 20000) };
}
