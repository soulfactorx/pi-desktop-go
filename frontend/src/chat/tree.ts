/**
 * Lays out Pi's get_tree for the screen. What follows one after another
 * stays at one depth; only where the conversation branches is it moved in.
 */
export interface TreeNode {
  entry: Record<string, unknown> & { id?: string; parentId?: string | null; type?: string; timestamp?: string };
  children: TreeNode[];
  label?: string;
}

export interface Row {
  id: string;
  depth: number;
  kind: "user" | "assistant" | "note";
  text: string;
  label?: string;
  /** On the way from the beginning to where the conversation is now */
  active: boolean;
  /** Where the conversation is now, or the last shown before it */
  here: boolean;
}

const CHARS = 160;

// No recursion: a long conversation is as deep as it is long.
export function layoutTree(tree: TreeNode[], leaf: string | null | undefined): Row[] {
  const parents = new Map<string, string | null>();
  for (const stack = [...tree]; stack.length > 0; ) {
    const node = stack.pop()!;
    parents.set(String(node.entry.id), node.entry.parentId ?? null);
    stack.push(...node.children);
  }
  const active = new Set<string>();
  for (let id = leaf; id && !active.has(id); id = parents.get(id)) active.add(id);

  const rows: Row[] = [];
  const stack: Array<{ node: TreeNode; depth: number }> = [];
  const push = (nodes: TreeNode[], depth: number) => {
    const ordered = [...nodes].sort((a, b) => String(a.entry.timestamp ?? "").localeCompare(String(b.entry.timestamp ?? "")));
    for (const node of ordered.reverse()) stack.push({ node, depth });
  };
  push(tree, 0);
  while (stack.length > 0) {
    const { node, depth } = stack.pop()!;
    const shown = describe(node.entry);
    const id = String(node.entry.id);
    if (shown || node.label) {
      rows.push({ id, depth, kind: "note", text: "", ...shown, active: active.has(id), here: false, ...(node.label ? { label: node.label } : {}) });
    }
    push(node.children, node.children.length > 1 ? depth + 1 : depth);
  }
  const here = rows.findLast((r) => r.active);
  if (here) here.here = true;
  return rows;
}

/** What to show of an entry; most (tools, settings) are left out. */
function describe(entry: TreeNode["entry"]): { kind: Row["kind"]; text: string } | undefined {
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
export function userText(tree: TreeNode[], id: string): string {
  for (const stack = [...tree]; stack.length > 0; ) {
    const node = stack.pop()!;
    if (node.entry.id === id) return textOf((node.entry.message as { content?: unknown } | undefined)?.content);
    stack.push(...node.children);
  }
  return "";
}
