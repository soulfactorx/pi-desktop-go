/**
 * Lays out the conversation's entries for the screen. What follows one after
 * another stays at one depth; only where the conversation branches is it
 * moved in.
 */
export interface Entry extends Record<string, unknown> {
  id?: string;
  parentId?: string | null;
  type?: string;
  timestamp?: string;
}

/** An entry as Pi's get_tree has it: with all that comes after it inside */
export interface TreeNode {
  entry: Entry;
  children: TreeNode[];
  label?: string;
}

export interface Row {
  id: string;
  depth: number;
  kind: "user" | "assistant" | "note";
  text: string;
  label?: string;
  /** When it was said (ms), as the chat has it too */
  at?: number;
  /** On the way from the beginning to where the conversation is now */
  active: boolean;
  /** Where the conversation is now, or the last shown before it */
  here: boolean;
}

const CHARS = 160;

/** get_tree's answer as the list that get_entries gives. */
export function flatten(tree: TreeNode[]): Entry[] {
  const all: Entry[] = [];
  for (const stack = [...tree]; stack.length > 0; ) {
    const node = stack.pop()!;
    all.push(node.entry);
    if (node.label) all.push({ type: "label", targetId: node.entry.id, label: node.label });
    for (const child of node.children) stack.push(child);
  }
  return all;
}

// No recursion: a long conversation is as deep as it is long.
export function layoutTree(entries: Entry[], leaf: string | null | undefined): Row[] {
  const byId = new Map<string, Entry>();
  const labels = new Map<unknown, unknown>(); // the last one counts, an empty one too
  for (const e of entries) {
    if (e.id) byId.set(e.id, e);
    if (e.type === "label") labels.set(e.targetId, e.label);
  }
  const parentOf = (e: Entry) => (e.parentId && e.parentId !== e.id && byId.has(e.parentId) ? e.parentId : "");
  const children = new Map<string, Entry[]>();
  for (const e of byId.values()) {
    const list = children.get(parentOf(e));
    if (list) list.push(e);
    else children.set(parentOf(e), [e]);
  }
  const active = new Set<string>();
  for (let e = byId.get(leaf ?? ""); e && !active.has(e.id!); e = byId.get(parentOf(e))) active.add(e.id!);

  const rows: Row[] = [];
  const stack: Array<{ entry: Entry; depth: number }> = [];
  const push = (after: Entry[], depth: number) => {
    const ordered = [...after].sort((a, b) => String(a.timestamp ?? "").localeCompare(String(b.timestamp ?? "")));
    for (const entry of ordered.reverse()) stack.push({ entry, depth });
  };
  push(children.get("") ?? [], 0);
  while (stack.length > 0) {
    const { entry, depth } = stack.pop()!;
    const shown = describe(entry);
    const id = entry.id!;
    const label = labels.get(id);
    if (shown || label) {
      const at = (entry.message as { timestamp?: unknown } | undefined)?.timestamp;
      rows.push({ id, depth, kind: "note", text: "", ...shown, active: active.has(id), here: false, ...(label ? { label: String(label) } : {}), ...(typeof at === "number" ? { at } : {}) });
    }
    const after = children.get(id) ?? [];
    push(after, after.length > 1 ? depth + 1 : depth);
  }
  const here = rows.findLast((r) => r.active);
  if (here) here.here = true;
  return rows;
}

/** What to show of an entry; most (tools, settings) are left out. */
function describe(entry: Entry): { kind: Row["kind"]; text: string } | undefined {
  if (entry.type === "message") {
    const message = (entry.message ?? {}) as { role?: string; content?: unknown };
    const text = snippet(textOf(message.content));
    if (message.role === "user") return { kind: "user", text: text || "(이미지)" };
    if (message.role === "assistant" && text) return { kind: "assistant", text };
  }
  if (entry.type === "compaction") return { kind: "note", text: "컨텍스트 요약" };
  if (entry.type === "branch_summary") return { kind: "note", text: `떠난 분기의 요약: ${snippet(String(entry.summary ?? ""))}` };
  return undefined;
}

export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return (content as Array<{ type?: string; text?: string }>).map((part) => (part.type === "text" ? (part.text ?? "") : "")).join(" ");
}

function snippet(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > CHARS ? `${flat.slice(0, CHARS)}…` : flat;
}

/** The whole text of a user's message, to be written anew. */
export function userText(entries: Entry[], id: string): string {
  return textOf((entries.find((e) => e.id === id)?.message as { content?: unknown } | undefined)?.content);
}
