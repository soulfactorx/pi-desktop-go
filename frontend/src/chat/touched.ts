import type { ChatItem } from "./chat-state";

const DOES: Record<string, string> = { read: "읽음", edit: "고침", multi_edit: "고침", write: "씀" };
const absolute = (path: string) => /^([/\\]|[A-Za-z]:[\\/])/.test(path);

/** A file as it is called from a folder; one outside of it by its whole path. */
export function fromFolder(path: string, cwd: string): string {
  const parts = path.replace(/\\/g, "/");
  const base = `${cwd.replace(/\\/g, "/").replace(/\/+$/, "")}/`;
  const same = /^[A-Za-z]:/.test(base) ? parts.toLowerCase().startsWith(base.toLowerCase()) : parts.startsWith(base);
  return same ? parts.slice(base.length) : parts.replace(/^\.\//, "");
}

/** Where the file is that a tool was used on. */
export function placeOf(args: unknown, cwd: string): string | undefined {
  const a = (args ?? {}) as Record<string, unknown>;
  const path = [a.path, a.file_path, a.filePath].find((p): p is string => typeof p === "string" && !!p.trim());
  if (!path) return undefined;
  if (absolute(path) || path.startsWith("~")) return path;
  const by = cwd.includes("\\") ? "\\" : "/";
  return cwd.replace(/[\\/]+$/, "") + by + path.replace(/^\.[\\/]/, "");
}

/** The files a conversation's tools read and changed, the latest first. What a command did can't be told. */
export function touched(items: readonly ChatItem[], cwd: string): Array<{ path: string; shown: string; did: string[] }> {
  const found = new Map<string, { path: string; shown: string; did: string[] }>();
  for (const item of items) {
    if (item.kind !== "tool" || item.status === "error") continue;
    const did = DOES[item.toolName];
    const path = did && placeOf(item.args, cwd);
    if (!path) continue;
    const shown = fromFolder(path, cwd);
    const one = found.get(shown) ?? { path, shown, did: [] };
    if (!one.did.includes(did)) one.did.push(did);
    found.delete(shown);
    found.set(shown, one);
  }
  return [...found.values()].reverse();
}
