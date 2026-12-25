/** Keys a phone's keyboard hasn't, for the terminal. Ported from pi-desktop's terminal-touch.ts. */
export const KEYS = ["Esc", "Tab", "Ctrl", "↑", "↓", "←", "→", "^C", "PgUp", "PgDn", "Home", "End"] as const;
export type Key = (typeof KEYS)[number];

const CURSOR: Partial<Record<Key, string>> = { "↑": "A", "↓": "B", "→": "C", "←": "D", Home: "H", End: "F" };
const OTHERS: Partial<Record<Key, string>> = { Esc: "\x1b", Tab: "\t", "^C": "\x03", PgUp: "\x1b[5~", PgDn: "\x1b[6~" };

/** application: the program asked for the other form of the cursor keys (vim, less, Pi) */
export function keyCode(key: Key, application: boolean): string {
  return CURSOR[key] ? `\x1b${application ? "O" : "["}${CURSOR[key]}` : (OTHERS[key] ?? "");
}

/** The control character of a letter; anything else as it is. */
export function withCtrl(text: string): string {
  if (/^[a-zA-Z@[\\\]^_ ]$/.test(text)) return String.fromCharCode(text.toUpperCase().charCodeAt(0) & 0x1f);
  return text === "?" ? "\x7f" : text;
}

/** One notch of the wheel over a cell (from 1), for programs that asked to hear of the mouse. */
export function wheel(lines: number, column: number, row: number): string {
  return `\x1b[<${lines < 0 ? 64 : 65};${Math.max(1, column)};${Math.max(1, row)}M`.repeat(Math.abs(lines));
}
