/** The rules of the composer, apart from the screen. Ported from pi-desktop's composer-input.ts. */
import type { PiCommand } from "./useInfo";

/** What a text asks for */
export type Parsed =
  | { kind: "prompt"; text: string }
  /** `!` puts a command's output in the conversation, `!!` doesn't, as in Pi's terminal */
  | { kind: "bash"; command: string; exclude: boolean }
  /** One of the app's own commands (APP_COMMANDS) */
  | { kind: "app"; name: string; rest: string };

/** Commands of Pi's terminal that Pi doesn't know in RPC mode: the app does them. */
export const APP_COMMANDS: PiCommand[] = [
  { name: "compact", description: "컨텍스트를 요약해 줄입니다 (뒤에 지시를 쓸 수 있습니다)", source: "app" },
  { name: "context", description: "무엇이 컨텍스트를 차지하는지 봅니다", source: "app" },
  { name: "model", description: "모델을 고릅니다", source: "app" },
  { name: "tree", description: "대화의 갈래를 봅니다", source: "app" },
  { name: "new", description: "같은 폴더에서 새 대화를 엽니다", source: "app" },
  { name: "name", description: "대화의 이름을 바꿉니다", source: "app" },
  { name: "login", description: "구독 계정이나 API 키로 로그인합니다", source: "app" },
  { name: "session", description: "쓴 토큰과 비용, 대화 파일을 봅니다", source: "app" },
  { name: "resume", description: "다른 대화를 찾아 엽니다", source: "app" },
  { name: "fork", description: "앞의 질문에서 새 대화로 나눕니다 (갈래에서 고릅니다)", source: "app" },
  { name: "clone", description: "지금까지의 대화를 새 대화로 하나 더 만듭니다", source: "app" },
  { name: "copy", description: "마지막 답을 복사합니다", source: "app" },
  { name: "export", description: "대화를 HTML 파일로 저장합니다", source: "app" },
  { name: "thinking", description: "생각 수준을 바꿉니다 (off, low, medium, high…)", source: "app" },
  { name: "settings", description: "Pi의 설정을 엽니다", source: "app" },
  { name: "logout", description: "로그인한 곳을 보고 로그아웃합니다", source: "app" },
  { name: "hotkeys", description: "할 수 있는 일을 모두 봅니다 (Ctrl+K)", source: "app" },
  { name: "reload", description: "설정·확장·스킬·프롬프트를 다시 읽습니다", source: "app" },
];

export function parse(value: string): Parsed {
  const text = value.trim();
  const shell = /^(!!?)\s*([^!\s][\s\S]*)$/.exec(text);
  if (shell) return { kind: "bash", command: shell[2]!, exclude: shell[1] === "!!" };
  const command = /^\/(\S+)\s*([\s\S]*)$/.exec(text);
  if (command && APP_COMMANDS.some((c) => c.name === command[1])) return { kind: "app", name: command[1]!, rest: command[2]! };
  return { kind: "prompt", text };
}

export interface Completion {
  /** What to replace: from here to the caret */
  start: number;
  kind: "command" | "file";
  query: string;
}

/** What is being written at the caret that a list can help with. */
export function completionAt(text: string, caret: number): Completion | undefined {
  const before = text.slice(0, caret);
  const command = /^\/(\S*)$/.exec(before);
  if (command) return { start: 0, kind: "command", query: command[1]! };
  // An @ in the middle of a word is an address, not a file.
  const file = /(?:^|\s)@("[^"\n]*|[^\s"]*)$/.exec(before);
  if (file) return { start: before.length - file[1]!.length - 1, kind: "file", query: file[1]!.replace(/^"/, "") };
  return undefined;
}

/** Commands whose name begins with the query, then those that have it anywhere. */
export function findCommands(commands: PiCommand[], query: string): PiCommand[] {
  const q = query.toLowerCase();
  const byName = (a: PiCommand, b: PiCommand) => a.name.localeCompare(b.name);
  const seen = commands.filter((c) => !c.name.startsWith("desktop:"));
  const first = seen.filter((c) => c.name.toLowerCase().startsWith(q)).sort(byName);
  const then = seen.filter((c) => !first.includes(c) && `${c.name} ${c.description ?? ""}`.toLowerCase().includes(q)).sort(byName);
  return [...first, ...then];
}

/**
 * What stands for a chosen file. Without the @: Pi's tools take it for a
 * part of the name. A folder keeps it, to go on choosing inside; chosen once
 * more, it is meant itself.
 */
export function fileText(path: string, query: string): string {
  const spaced = /\s/.test(path);
  if (path.endsWith("/") && path !== query) return spaced ? `@"${path}` : `@${path}`;
  return spaced ? `"${path}" ` : `${path} `;
}

/** Inside a folder that folder itself is the first choice. */
export function filePicks(query: string, files: string[]): string[] {
  return query.endsWith("/") && files.length > 0 ? [query, ...files.filter((f) => f !== query)] : files;
}

/** Whether an arrow key goes through what was sent before: only from the first or last line. */
export function leavesText(text: string, caret: number, step: -1 | 1): boolean {
  return step < 0 ? !text.slice(0, caret).includes("\n") : !text.slice(caret).includes("\n");
}
