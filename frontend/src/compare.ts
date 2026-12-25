import type { Resource } from "./bridge";
import { isObject, type Json } from "./json";
import { isSecret } from "./models-file";

// What of Pi one machine has and another hasn't, or has otherwise. Sign-ins
// are never among it, and a key that is written out stays where it is.

/** Settings that mean something on one machine alone, and those that are compared by themselves */
const OWN = new Set(["$schema", "lastChangelogVersion", "extensionChangelogVersions", "radiusIntroShown", "deviceId", "trackingId", "sessionDir", "shellPath", "npmCommand", "selfUpdateCommand", "packages", "extensions", "skills", "prompts", "themes"]);

/** The same whatever the order of the keys */
export function same(a: unknown, b: unknown): boolean {
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isObject(a) && isObject(b)) return Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((k) => k in b && same(a[k], b[k]));
  return a === b;
}

export interface Difference {
  key: string;
  /** What the other one has of it; undefined: nothing */
  theirs: unknown;
  mine: unknown;
}

const differences = (mine: Json, theirs: Json): Difference[] =>
  Object.keys(mine)
    .filter((key) => !same(mine[key], theirs[key]))
    .map((key) => ({ key, mine: mine[key], theirs: theirs[key] }));

const without = (data: Json, keys: Set<string>) => Object.fromEntries(Object.entries(data).filter(([k]) => !keys.has(k)));
export const settingDifferences = (mine: Json, theirs: Json) => differences(without(mine, OWN), without(theirs, OWN));

const providersOf = (data: Json): Json => (isObject(data.providers) ? data.providers : {});

/** A server's entry for another machine: with that one's secrets, if it has any, and never with ours. */
export function serverFor(mine: Json, theirs: Json | undefined): { server: Json; left: boolean } {
  let left = false;
  const own = (value: unknown, other: unknown) => {
    if (!isSecret(value)) return value;
    if (other === undefined) left = true;
    return other;
  };
  const headers = (from: unknown, to: unknown) =>
    isObject(from) ? clean(Object.fromEntries(Object.entries(from).map(([k, v]) => [k, own(v, isObject(to) ? to[k] : undefined)]))) : from;
  const theirModels = Array.isArray(theirs?.models) ? theirs.models.filter(isObject) : [];
  const server = clean({
    ...mine,
    apiKey: own(mine.apiKey, theirs?.apiKey),
    headers: headers(mine.headers, theirs?.headers),
    models: Array.isArray(mine.models)
      ? mine.models.map((m: unknown) => (isObject(m) ? clean({ ...m, headers: headers(m.headers, theirModels.find((t) => t.id === m.id && t.type === m.type)?.headers) }) : m))
      : mine.models,
  });
  return { server, left };
}

const clean = (data: Json): Json => Object.fromEntries(Object.entries(data).filter(([, v]) => v !== undefined));

export const serverDifferences = (mine: Json, theirs: Json) =>
  differences(providersOf(mine), providersOf(theirs)).filter(({ mine: m, theirs: t }) => !isObject(m) || !isObject(t) || !same(serverFor(m, t).server, t));

export const withServerOf = (theirs: Json, id: string, mine: Json): Json => {
  const all = providersOf(theirs);
  return { ...theirs, providers: { ...all, [id]: serverFor(mine, isObject(all[id]) ? all[id] : undefined).server } };
};

const sourceOf = (p: unknown) => (typeof p === "string" ? p : isObject(p) ? String(p.source) : "");

/** Packages the other one hasn't; a folder of this machine's isn't there. */
export function missingPackages(mine: Json, theirs: Json): string[] {
  const list = (data: Json) => (Array.isArray(data.packages) ? data.packages.map(sourceOf) : []);
  const has = list(theirs);
  return list(mine).filter((s) => /^(npm:|git:|https?:\/\/|ssh:\/\/)/.test(s) && !has.includes(s));
}

/** Where a resource is on the other machine; undefined for one that isn't in Pi's own folder. */
export function placeThere(r: Resource, mine: string, theirs: string): string | undefined {
  const plain = (path: string) => path.replace(/[\\/]+/g, "/").replace(/\/$/, "");
  const [root, dir] = [plain(r.root), plain(mine) + "/"];
  if (r.builtin || r.package || !root.startsWith(dir)) return undefined;
  const separator = theirs.includes("\\") ? "\\" : "/";
  return [theirs.replace(/[\\/]+$/, ""), ...root.slice(dir.length).split("/")].join(separator);
}
