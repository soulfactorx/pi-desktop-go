import type { Space } from "./bridge";

const KEPT = "pi-desktop-go.hidden-spaces";
export const SPACES: Record<Space, string> = { "": "Pi", agent: "Agent", mate: "Mate" };

/** The workspaces this device doesn't show. What they do goes on. */
export function hiddenSpaces(): Space[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEPT) ?? "[]") as unknown;
    return Array.isArray(list) ? list.filter((s): s is Space => s === "agent" || s === "mate") : [];
  } catch {
    return [];
  }
}

export const hideSpaces = (list: Space[]) => localStorage.setItem(KEPT, JSON.stringify(list));
