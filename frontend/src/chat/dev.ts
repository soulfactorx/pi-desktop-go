import { inFolder } from "../json";

/** The files and folders of the extensions a conversation loads, but those of packages and of Pi itself. */
export function extensionRoots(found: Array<{ kind: string; root: string; path: string; builtin?: boolean; package?: string }>, cwd: string, agentDir: string): string[] {
  const own = [inFolder(agentDir, "extensions"), inFolder(cwd, ".pi", "extensions")];
  const others = found.filter((r) => r.kind === "extensions" && !r.builtin && !r.package).map((r) => r.root || r.path);
  return [...own, ...others.filter((p) => !own.some((o) => p.startsWith(o)))];
}
