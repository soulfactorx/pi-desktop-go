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

/**
 * What a touch keyboard did, seen by the value of the field it writes into.
 * Each keyboard has its own order of composition events, and most compose
 * whole words, English ones too; so the value alone is looked at. What is
 * gone from its end is deleted in the terminal, what is new is written:
 * Hangul too, at each step (ㅎ, 하, 한). Ported from pi-desktop.
 */
export class Mirror {
  private chars: string[];
  /** Whether the terminal has the character: not one that went with Ctrl */
  private there: boolean[];

  constructor(value: string) {
    this.chars = Array.from(value);
    this.there = this.chars.map(() => true);
  }

  /** What to send for the field's new value. */
  update(value: string, ctrl: boolean): string {
    const now = Array.from(value);
    let same = 0;
    while (same < now.length && now[same] === this.chars[same]) same++;
    const gone = this.there.slice(same).filter(Boolean).length;
    let added = now.slice(same).join("");
    const there = now.map((_, i) => i >= same || this.there[i]!);
    if (ctrl && added) {
      const first = now[same]!;
      const code = withCtrl(first);
      added = code + added.slice(first.length);
      there[same] = code === first;
    }
    this.chars = now;
    this.there = there;
    return "\x7f".repeat(gone) + added.replace(/\r?\n/g, "\r");
  }
}

const HARD: Record<string, Key> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Escape: "Esc",
  PageUp: "PgUp",
  PageDown: "PgDn",
  Tab: "Tab",
  Home: "Home",
  End: "End",
};

/** What a key of a real keyboard on a touch device sends that writes nothing into a field; "" for others. */
export function hardKey(e: { key: string; ctrlKey: boolean }, application: boolean): string {
  const key = HARD[e.key];
  if (key) return keyCode(key, application);
  if (e.key === "Delete") return "\x1b[3~";
  const code = e.ctrlKey && e.key.length === 1 && e.key.toLowerCase() !== "v" ? withCtrl(e.key) : e.key;
  return code === e.key ? "" : code;
}
