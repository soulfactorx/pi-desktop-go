import { matches } from "../text";
import type { Model } from "./useInfo";

export const modelKey = (m: Model) => `${m.provider}/${m.id}`;

export interface Group {
  label: string;
  models: Model[];
}

/** The models found, by provider in Pi's order; without a query, those used last come first. */
export function groupModels(models: Model[], query: string, recent: string[]): Group[] {
  const groups = new Map<string, Model[]>();
  for (const m of models) {
    if (matches(query, [m.name, m.id, m.provider])) groups.set(m.provider, [...(groups.get(m.provider) ?? []), m]);
  }
  const all = [...groups].map(([label, list]) => ({ label, models: list.sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0)) }));
  const last = query.trim() ? [] : recent.flatMap((key) => models.find((m) => modelKey(m) === key) ?? []);
  return last.length > 0 && models.length > 8 ? [{ label: "최근 사용", models: last }, ...all] : all;
}

const RECENT = "pi-desktop.models";

export function recentModels(): string[] {
  try {
    return JSON.parse(localStorage.getItem(RECENT) ?? "[]") as string[];
  } catch {
    return [];
  }
}

export function noteModel(m: Model): void {
  localStorage.setItem(RECENT, JSON.stringify([modelKey(m), ...recentModels().filter((k) => k !== modelKey(m))].slice(0, 5)));
}
