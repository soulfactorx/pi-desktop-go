/** The daemon's own events around a `!` command (internal/hostd/session.go). */
const BASH_START = "pi_desktop_bash_start";
const BASH_END = "pi_desktop_bash_end";

/** How much of a command's output is kept to show; Pi keeps all of it. */
const BASH_OUTPUT_CHARS = 200_000;

/**
 * Turns Pi's RPC events into what the chat shows. Ported from pi-desktop's
 * chat-state.ts, with its tests.
 *
 * - `message_update` has only a delta: deltas are joined block by block, and
 *   replaced by the final text when `*_end` or `message_end` comes.
 * - A run has ended at `agent_settled`, not at `agent_end`.
 * - Events it doesn't know are passed over.
 * - An event may come twice; one that isn't newer than the last is dropped.
 */

export type AssistantBlock =
  | { type: "text"; text: string }
  | { type: "thinking"; text: string }
  | { type: "toolCall"; toolName: string; argsText: string };

export type ChatItem =
  | {
      kind: "user";
      key: string;
      text: string;
      /** When it was sent (ms) */
      at?: number;
      /** Pictures sent with it, base64 */
      images?: Array<{ mimeType: string; data: string }>;
    }
  | {
      kind: "assistant";
      key: string;
      blocks: AssistantBlock[];
      done: boolean;
      stopReason?: string;
      errorMessage?: string;
      /** When it began (ms): Pi stamps an answer as it asks the model */
      at?: number;
      /** Tokens and cost of this answer alone */
      usage?: MessageUsage;
    }
  | {
      kind: "tool";
      key: string;
      toolCallId: string;
      toolName: string;
      args: unknown;
      status: "running" | "done" | "error";
      output: string;
      durationMs?: number;
      /** A command's exit code */
      exitCode?: number;
      /** The tool's own details (edit's diff, say) */
      details?: unknown;
    }
  | {
      kind: "notice";
      key: string;
      level: "info" | "error";
      text: string;
      /** Shown when unfolded (Markdown) */
      detail?: string;
    };

/** An answer's token use, as far as it is shown */
export interface MessageUsage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  totalTokens: number;
  /** In dollars, when known */
  cost?: number;
}

/** Reads a message's usage; what is no number counts as 0 */
export function messageUsage(value: unknown): MessageUsage | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const u = value as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : 0);
  const usage: MessageUsage = {
    input: num(u.input),
    output: num(u.output),
    cacheRead: num(u.cacheRead),
    cacheWrite: num(u.cacheWrite),
    totalTokens: num(u.totalTokens),
  };
  if (!usage.totalTokens) usage.totalTokens = usage.input + usage.output + usage.cacheRead + usage.cacheWrite;
  const cost = (u.cost as { total?: unknown } | undefined)?.total;
  if (typeof cost === "number" && Number.isFinite(cost)) usage.cost = cost;
  return usage.totalTokens > 0 ? usage : undefined;
}

function messageTime(message: AnyEvent): number | undefined {
  return typeof message.timestamp === "number" && message.timestamp > 0 ? message.timestamp : undefined;
}

/** Messages sent while Pi was working that it has not taken yet */
export interface PendingQueue {
  steering: string[];
  followUp: string[];
}

/** Waiting to try again after an error (auto_retry_start to _end) */
export interface RetryState {
  attempt: number;
  maxAttempts: number;
  delayMs: number;
  errorMessage: string;
}

export interface ChatState {
  items: ChatItem[];
  /** Pi is at work (agent_start to agent_settled) */
  running: boolean;
  /** The last event's number */
  lastSeq: number;
  queue: PendingQueue;
  retry?: RetryState;
}

const EMPTY_QUEUE: PendingQueue = { steering: [], followUp: [] };

export const initialChatState: ChatState = { items: [], running: false, lastSeq: 0, queue: EMPTY_QUEUE };

type AnyEvent = Record<string, unknown> & { type?: string };

export function applyEvent(state: ChatState, seq: number, raw: unknown): ChatState {
  if (seq <= state.lastSeq) return state;
  const next: ChatState = { ...state, lastSeq: seq };
  if (typeof raw !== "object" || raw === null) return next;
  const event = raw as AnyEvent;

  switch (event.type) {
    case "agent_start":
      return { ...next, running: true };
    case "agent_settled": {
      // Nothing more to come: no queue and no retry either.
      const { retry: _retry, ...rest } = next;
      return { ...rest, running: false, queue: EMPTY_QUEUE, items: finishOpenAssistant(next.items) };
    }

    case "queue_update":
      return { ...next, queue: { steering: queueTexts(event.steering), followUp: queueTexts(event.followUp) } };

    case "message_start": {
      const message = event.message as AnyEvent | undefined;
      if (message?.role === "user") {
        const at = messageTime(message);
        return { ...next, items: [...next.items, { kind: "user", key: `u${seq}`, ...userContent(message.content), ...(at ? { at } : {}) }] };
      }
      if (message?.role === "assistant") {
        return { ...next, items: [...next.items, { kind: "assistant", key: `a${seq}`, blocks: [], done: false }] };
      }
      const said = message && customNotice(message);
      return said ? withNotice(next, `n${seq}`, "info", said.text, said.detail) : next;
    }

    case "message_update":
      return updateLastAssistant(next, (item) => ({
        ...item,
        blocks: applyDelta(item.blocks, event.assistantMessageEvent as AnyEvent | undefined),
      }));

    case "message_end": {
      const message = event.message as AnyEvent | undefined;
      if (message?.role !== "assistant") return next;
      return updateLastAssistant(next, (item) => {
        const updated = { ...item, blocks: blocksFromContent(message.content), done: true };
        if (typeof message.stopReason === "string") updated.stopReason = message.stopReason;
        if (typeof message.errorMessage === "string") updated.errorMessage = message.errorMessage;
        const at = messageTime(message);
        if (at) updated.at = at;
        const usage = messageUsage(message.usage);
        if (usage) updated.usage = usage;
        return updated;
      });
    }

    case "tool_execution_start":
      return {
        ...next,
        items: [
          ...next.items,
          {
            kind: "tool",
            key: `t${seq}`,
            toolCallId: String(event.toolCallId),
            toolName: String(event.toolName),
            args: event.args,
            status: "running",
            output: "",
          },
        ],
      };

    case "tool_execution_update":
      return updateTool(next, String(event.toolCallId), (item) => ({
        ...item,
        output: resultText(event.partialResult),
      }));

    case "tool_execution_end":
      return updateTool(next, String(event.toolCallId), (item) => {
        const updated = {
          ...item,
          status: event.isError === true ? ("error" as const) : ("done" as const),
          output: resultText(event.result),
        };
        if (typeof event.durationMs === "number") updated.durationMs = event.durationMs;
        const result = event.result as AnyEvent | undefined;
        if (result?.details !== undefined) updated.details = result.details;
        const exitCode = (result?.structuredContent as AnyEvent | undefined)?.exit_code;
        if (typeof exitCode === "number") updated.exitCode = exitCode;
        return updated;
      });

    case BASH_START:
      return {
        ...next,
        items: [
          ...next.items,
          {
            kind: "tool",
            key: `b${seq}`,
            toolCallId: bashKey(event.id),
            toolName: event.excludeFromContext === true ? "!!bash" : "!bash",
            args: { command: event.command },
            status: "running",
            output: "",
          },
        ],
      };

    case "bash_execution_update":
      return updateTool(next, bashKey(event.id), (item) => ({
        ...item,
        output: keepTail(item.output + String(event.delta ?? "")),
      }));

    case BASH_END:
      return updateTool(next, bashKey(event.id), (item) => {
        const failed = typeof event.error === "string" || event.cancelled === true || event.exitCode !== 0;
        const updated = { ...item, status: failed ? ("error" as const) : ("done" as const) };
        if (typeof event.exitCode === "number") updated.exitCode = event.exitCode;
        const notes = [
          event.cancelled === true ? "[중단됨]" : "",
          typeof event.error === "string" ? `[오류] ${event.error}` : "",
          event.truncated === true && typeof event.fullOutputPath === "string" ? `[전체 출력] ${event.fullOutputPath}` : "",
          event.truncated === true && typeof event.fullOutputError === "string" ? `[전체 출력을 저장하지 못함] ${event.fullOutputError}` : "",
        ].filter(Boolean);
        if (notes.length > 0) updated.output = [item.output.replace(/\n$/, ""), ...notes].filter(Boolean).join("\n");
        return updated;
      });

    case "compaction_start":
      return withNotice(next, `c${seq}`, "info", `컨텍스트를 요약(컴팩션)하는 중… (${COMPACTION_REASONS[String(event.reason)] ?? "요청"})`);

    case "compaction_end": {
      const result = event.result as { tokensBefore?: number; estimatedTokensAfter?: number; summary?: unknown } | undefined;
      if (result) {
        return withNotice(
          next,
          `c${seq}`,
          "info",
          `요약 완료: ${formatTokens(result.tokensBefore)} → 약 ${formatTokens(result.estimatedTokensAfter)} 토큰`,
          summaryText(result.summary),
        );
      }
      if (event.aborted === true) return withNotice(next, `c${seq}`, "info", "요약을 중단했습니다.");
      return withNotice(next, `c${seq}`, "error", `요약 실패: ${String(event.errorMessage ?? "알 수 없는 오류")}`);
    }

    case "auto_retry_start":
      return withNotice(
        {
          ...next,
          // The notice stands for the empty answer that failed.
          items: dropFailedAttempt(next.items),
          retry: {
            attempt: Number(event.attempt ?? 0),
            maxAttempts: Number(event.maxAttempts ?? 0),
            delayMs: Number(event.delayMs ?? 0),
            errorMessage: String(event.errorMessage ?? ""),
          },
        },
        `r${seq}`,
        "info",
        `응답 오류로 ${Math.round(Number(event.delayMs ?? 0) / 1000)}초 뒤 다시 시도합니다 ` +
          `(${String(event.attempt)}/${String(event.maxAttempts)}): ${String(event.errorMessage ?? "")}`,
      );

    case "auto_retry_end": {
      const { retry: _retry, ...rest } = next;
      return event.success === false
        ? withNotice(rest, `r${seq}`, "error", `재시도 실패: ${String(event.finalError ?? "알 수 없는 오류")}`)
        : rest;
    }

    // A handler of an extension failed
    case "extension_error": {
      const where = String(event.extensionPath ?? "").split(/[\\/]/).filter(Boolean).slice(-2).join("/") || "확장";
      const on = event.event ? ` (${String(event.event)})` : "";
      return withNotice(next, `x${seq}`, "error", `확장 오류: ${where}${on}`, String(event.error ?? ""));
    }

    // What Pi warned of when it started; the daemon reads it from stderr
    case "pi_diagnostic": {
      const [head = "", ...rest] = String(event.message ?? "").split("\n");
      const detail = rest.join("\n").trim();
      return withNotice(next, `d${seq}`, event.level === "error" ? "error" : "info", `Pi ${event.level === "error" ? "오류" : "경고"}: ${head}`, detail || undefined);
    }

    default:
      return next;
  }
}

function dropFailedAttempt(items: ChatItem[]): ChatItem[] {
  const last = items.at(-1);
  const failedEmpty =
    last?.kind === "assistant" && last.stopReason === "error" && last.blocks.every((b) => b.type === "text" && !b.text.trim());
  return failedEmpty ? items.slice(0, -1) : items;
}

/** The entries are strings; of anything else the text is taken. */
function queueTexts(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((v) => (typeof v === "string" ? v : contentText((v as AnyEvent | null)?.content ?? (v as AnyEvent | null)?.text)));
}

/** A command's toolCallId, unlike any of Pi's */
function bashKey(id: unknown): string {
  return `bash:${String(id)}`;
}

function keepTail(text: string): string {
  const limit = BASH_OUTPUT_CHARS;
  return text.length > limit ? `…${text.slice(-limit)}` : text;
}

const COMPACTION_REASONS: Record<string, string> = {
  manual: "수동",
  threshold: "컨텍스트 임계치 도달",
  overflow: "컨텍스트 초과",
};

function withNotice(state: ChatState, key: string, level: "info" | "error", text: string, detail?: string): ChatState {
  return { ...state, items: [...state.items, { kind: "notice", key, level, text, ...(detail ? { detail } : {}) }] };
}

/** What an extension put into the conversation for the user to see, too. */
function customNotice(message: AnyEvent): { text: string; detail?: string } | undefined {
  if (message.role !== "custom" || message.display !== true) return undefined;
  const all = contentText(message.content).trim();
  const [text = "", ...rest] = all.split("\n");
  const detail = rest.join("\n").trim();
  return text ? { text, ...(detail ? { detail } : {}) } : undefined;
}

function summaryText(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/**
 * Makes the state from a snapshot: Pi's `get_messages`, all that is final at
 * the event `lastSeq`. A message being written then is not in it: the events
 * after `lastSeq` begin with its `message_start` (internal/protocol Snapshot).
 */
export function snapshotState(messages: unknown[], lastSeq: number, running: boolean): ChatState {
  const items: ChatItem[] = [];
  messages.forEach((raw, index) => {
    if (typeof raw !== "object" || raw === null) return;
    const message = raw as AnyEvent;
    const key = `s${index}`;
    switch (message.role) {
      case "user": {
        const at = messageTime(message);
        items.push({ kind: "user", key, ...userContent(message.content), ...(at ? { at } : {}) });
        break;
      }
      case "assistant": {
        const item: Extract<ChatItem, { kind: "assistant" }> = {
          kind: "assistant",
          key,
          blocks: blocksFromContent(message.content),
          done: true,
        };
        if (typeof message.stopReason === "string") item.stopReason = message.stopReason;
        if (typeof message.errorMessage === "string") item.errorMessage = message.errorMessage;
        const at = messageTime(message);
        if (at) item.at = at;
        const usage = messageUsage(message.usage);
        if (usage) item.usage = usage;
        items.push(item);
        // A call runs until its result comes.
        const calls = Array.isArray(message.content) ? (message.content as AnyEvent[]) : [];
        calls
          .filter((part) => part.type === "toolCall")
          .forEach((part, i) =>
            items.push({
              kind: "tool",
              key: `${key}-t${i}`,
              toolCallId: String(part.id),
              toolName: String(part.name ?? ""),
              args: part.arguments ?? {},
              status: running ? "running" : "done",
              output: "",
            }),
          );
        break;
      }
      case "toolResult": {
        const index = items.findLastIndex((item) => item.kind === "tool" && item.toolCallId === String(message.toolCallId));
        const tool = items[index];
        if (tool?.kind === "tool") {
          items[index] = {
            ...tool,
            status: message.isError === true ? "error" : "done",
            output: contentText(message.content),
            ...(message.details !== undefined ? { details: message.details } : {}),
          };
        }
        break;
      }
      case "bashExecution":
        items.push({
          kind: "tool",
          key,
          toolCallId: key,
          toolName: message.excludeFromContext === true ? "!!bash" : "!bash",
          args: { command: message.command },
          status: message.exitCode === 0 ? "done" : "error",
          output: String(message.output ?? ""),
          ...(typeof message.exitCode === "number" ? { exitCode: message.exitCode } : {}),
        });
        break;
      case "compactionSummary": {
        const detail = summaryText(message.summary);
        const before = typeof message.tokensBefore === "number" ? ` (${formatTokens(message.tokensBefore)} 토큰)` : "";
        items.push({ kind: "notice", key, level: "info", text: `이전 대화가 요약(컴팩션)되었습니다${before}.`, ...(detail ? { detail } : {}) });
        break;
      }
      case "branchSummary": {
        // Of the branch left when moving in the tree
        const detail = summaryText(message.summary);
        items.push({ kind: "notice", key, level: "info", text: "떠난 분기의 요약", ...(detail ? { detail } : {}) });
        break;
      }
      case "custom": {
        const said = customNotice(message);
        if (said) items.push({ kind: "notice", key, level: "info", ...said });
        break;
      }
      default:
        break;
    }
  });

  return { items, running, lastSeq, queue: EMPTY_QUEUE };
}

/** Puts in a notice that is no event of Pi's: a prompt it refused, say. */
/** Whether the last question got an error for an answer, and no more tries follow. */
export function lastFailed({ items, running }: ChatState): boolean {
  const last = items.findLast((i) => i.kind !== "notice" || i.key.startsWith("r") && i.level === "error");
  return !running && (last?.kind === "notice" || (last?.kind === "assistant" && last.stopReason === "error"));
}

export function addNotice(state: ChatState, level: "info" | "error", text: string): ChatState {
  return { ...state, items: [...state.items, { kind: "notice", key: `n${Date.now()}-${state.items.length}`, level, text }] };
}

function applyDelta(blocks: AssistantBlock[], update: AnyEvent | undefined): AssistantBlock[] {
  if (!update || typeof update.contentIndex !== "number") return blocks;
  const index = update.contentIndex;
  const copy = [...blocks];
  const current = copy[index];
  switch (update.type) {
    case "text_start":
      copy[index] = { type: "text", text: "" };
      break;
    case "text_delta":
      copy[index] = { type: "text", text: (current?.type === "text" ? current.text : "") + String(update.delta ?? "") };
      break;
    case "text_end":
      if (typeof update.content === "string") copy[index] = { type: "text", text: update.content };
      break;
    case "thinking_start":
      copy[index] = { type: "thinking", text: "" };
      break;
    case "thinking_delta":
      copy[index] = {
        type: "thinking",
        text: (current?.type === "thinking" ? current.text : "") + String(update.delta ?? ""),
      };
      break;
    case "thinking_end":
      if (typeof update.content === "string") copy[index] = { type: "thinking", text: update.content };
      break;
    case "toolcall_start":
      copy[index] = { type: "toolCall", toolName: String(update.toolName ?? ""), argsText: "" };
      break;
    case "toolcall_delta":
      if (current?.type === "toolCall") copy[index] = { ...current, argsText: current.argsText + String(update.delta ?? "") };
      break;
    default:
      return blocks;
  }
  // No holes, when some of the deltas are missing.
  for (let i = 0; i < copy.length; i++) copy[i] ??= { type: "text", text: "" };
  return copy;
}

function blocksFromContent(content: unknown): AssistantBlock[] {
  if (typeof content === "string") return [{ type: "text", text: content }];
  if (!Array.isArray(content)) return [];
  const blocks: AssistantBlock[] = [];
  for (const part of content as AnyEvent[]) {
    if (part.type === "text") blocks.push({ type: "text", text: String(part.text ?? "") });
    else if (part.type === "thinking") blocks.push({ type: "thinking", text: String(part.thinking ?? "") });
    else if (part.type === "toolCall") {
      blocks.push({ type: "toolCall", toolName: String(part.name ?? ""), argsText: JSON.stringify(part.arguments ?? {}) });
    }
  }
  return blocks;
}

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as AnyEvent[])
    .map((part) => (part.type === "text" ? String(part.text ?? "") : part.type === "image" ? "[이미지]" : ""))
    .join("");
}

/** Splits a message into its text and pictures. */
function userContent(content: unknown): { text: string; images?: Array<{ mimeType: string; data: string }> } {
  if (!Array.isArray(content)) return { text: contentText(content) };
  const parts = content as AnyEvent[];
  const text = parts.map((part) => (part.type === "text" ? String(part.text ?? "") : "")).join("");
  const images = parts
    .filter((part) => part.type === "image" && typeof part.data === "string")
    .map((part) => ({ mimeType: String(part.mimeType ?? "image/png"), data: String(part.data) }));
  return images.length > 0 ? { text, images } : { text };
}

/** The text of a tool result. */
function resultText(result: unknown): string {
  if (typeof result !== "object" || result === null) return "";
  return contentText((result as AnyEvent).content);
}

function updateLastAssistant(
  state: ChatState,
  update: (item: Extract<ChatItem, { kind: "assistant" }>) => ChatItem,
): ChatState {
  for (let i = state.items.length - 1; i >= 0; i--) {
    const item = state.items[i];
    if (item?.kind === "assistant") {
      // Its beginning is missing: the journal no longer had it.
      if (item.done) {
        const fresh: ChatItem = { kind: "assistant", key: `a${state.lastSeq}`, blocks: [], done: false };
        return { ...state, items: [...state.items, update(fresh)] };
      }
      const items = [...state.items];
      items[i] = update(item);
      return { ...state, items };
    }
  }
  return state;
}

function updateTool(
  state: ChatState,
  toolCallId: string,
  update: (item: Extract<ChatItem, { kind: "tool" }>) => ChatItem,
): ChatState {
  // The latest one: some model servers use the same id again each turn.
  const index = state.items.findLastIndex((item) => item.kind === "tool" && item.toolCallId === toolCallId);
  if (index === -1) return state;
  const items = [...state.items];
  items[index] = update(items[index] as Extract<ChatItem, { kind: "tool" }>);
  return { ...state, items };
}

/** Ends an answer that had no message_end (it was aborted). */
function finishOpenAssistant(items: ChatItem[]): ChatItem[] {
  return items.map((item) => (item.kind === "assistant" && !item.done ? { ...item, done: true } : item));
}

export function formatTokens(value: number | null | undefined): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "–";
  if (value < 1000) return String(Math.round(value));
  const [n, unit] = value < 1_000_000 ? [value / 1000, "k"] : [value / 1_000_000, "M"];
  return `${n >= 100 ? Math.round(n) : Math.round(n * 10) / 10}${unit}`;
}
