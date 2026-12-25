import { isObject, type Json } from "./json";

// The form for settings.json is made from the schema that comes with the
// installed Pi: what a newer Pi adds is there without a change here.

export type Value = string | number | boolean;

export interface Field {
  path: string[];
  /** The values to choose from; empty: any */
  options: Value[];
  /** What may be written: anything else is one of the options */
  type?: "string" | "number";
  /** Several, one on a line */
  list?: boolean;
  fallback?: unknown;
  description?: string;
}

/** What Pi writes for itself, and the lists that have a page of their own */
const HIDDEN = new Set(["$schema", "lastChangelogVersion", "extensionChangelogVersions", "radiusIntroShown", "deviceId", "trackingId", "packages", "extensions", "skills", "prompts", "themes"]);

/** Shown first, with what they are called here */
export const COMMON: Record<string, string> = {
  defaultProvider: "처음에 쓸 서비스",
  defaultModel: "처음에 쓸 모델",
  defaultThinkingLevel: "처음의 생각 수준",
  "compaction.enabled": "대화가 길어지면 저절로 줄이기",
  "retry.enabled": "일시적인 오류에 다시 시도하기",
  "retry.maxRetries": "다시 시도하는 횟수",
  steeringMode: "작업 중에 끼어든 말을 전하는 방법",
  followUpMode: "작업 뒤로 미룬 말을 전하는 방법",
  defaultProjectTrust: "처음 여는 폴더의 확장과 설정",
  enableSkillCommands: "스킬을 /skill: 명령으로 쓰기",
  httpProxy: "프록시 주소",
  shellPath: "명령을 실행할 셸",
};

function resolve(node: Json, schema: Json): Json {
  const name = typeof node.$ref === "string" && /^#\/\$defs\/(.+)$/.exec(node.$ref)?.[1];
  const found = name && isObject(schema.$defs) && schema.$defs[name];
  return isObject(found) ? { ...found, ...node, $ref: undefined } : node;
}

/** How a value is given; undefined: not in a form */
function shape(raw: Json, schema: Json): Pick<Field, "options" | "type" | "list"> | undefined {
  const node = resolve(raw, schema);
  if (Array.isArray(node.enum)) return { options: node.enum as Value[] };
  if ("const" in node) return { options: [node.const as Value] };
  if (Array.isArray(node.anyOf)) {
    const parts = node.anyOf.map((p) => shape(p as Json, schema));
    if (parts.some((p) => !p || p.list)) return undefined;
    const type = parts.find((p) => p!.type)?.type;
    return { options: parts.flatMap((p) => p!.options), ...(type && { type }) };
  }
  if (node.type === "boolean") return { options: [true, false] };
  if (node.type === "number" || node.type === "integer") return { options: [], type: "number" };
  if (node.type === "string") return { options: [], type: "string" };
  if (node.type === "array" && isObject(node.items) && shape(node.items, schema)?.type === "string") return { options: [], type: "string", list: true };
  return undefined;
}

export function fields(schema: Json): Field[] {
  const all: Field[] = [];
  const visit = (raw: Json, path: string[]) => {
    const node = resolve(raw, schema);
    if (isObject(node.properties)) {
      for (const [key, child] of Object.entries(node.properties)) {
        if (isObject(child) && !(path.length === 0 && HIDDEN.has(key))) visit(child, [...path, key]);
      }
      return;
    }
    const s = path.length > 0 && shape(node, schema);
    if (s) all.push({ path, ...s, fallback: node.default, description: node.description as string | undefined });
  };
  visit(schema, []);
  const names = Object.keys(COMMON);
  const rank = (f: Field) => (names.indexOf(f.path.join(".")) + names.length + 1) % (names.length + 1);
  return all.sort((a, b) => rank(a) - rank(b));
}

export const valueAt = (data: unknown, path: string[]): unknown => path.reduce<unknown>((at, key) => (isObject(at) ? at[key] : undefined), data);

/** Puts a value in, or with undefined takes it out, and the objects it leaves empty. */
export function withValue(data: Json, [key, ...rest]: string[], value: unknown): Json {
  const next = { ...data };
  const inner = rest.length > 0 ? withValue(isObject(data[key!]) ? (data[key!] as Json) : {}, rest, value) : value;
  if (inner === undefined || (rest.length > 0 && Object.keys(inner as Json).length === 0)) delete next[key!];
  else next[key!] = inner;
  return next;
}

/** What was written, as the value it stands for; undefined for nothing. Throws when it is none. */
export function fromText(field: Field, text: string): unknown {
  if (field.list) {
    const lines = text.split("\n").map((l) => l.trim()).filter(Boolean);
    return lines.length > 0 ? lines : undefined;
  }
  const said = text.trim();
  if (!said) return undefined;
  const option = field.options.find((o) => String(o) === said);
  if (option !== undefined) return option;
  if (field.type === "string") return said;
  if (field.type !== "number" || !Number.isFinite(Number(said))) throw new Error("숫자를 넣으세요");
  return Number(said);
}

export const toText = (value: unknown): string => (value === undefined ? "" : Array.isArray(value) ? value.join("\n") : typeof value === "object" ? JSON.stringify(value) : String(value));
