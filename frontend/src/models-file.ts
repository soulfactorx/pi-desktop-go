import { isObject, type Json } from "./json";

// models.json: the servers and models the user adds to those Pi knows. The
// form changes what it shows, and leaves the rest of an entry as it is.

export interface ModelRow {
  id: string;
  name: string;
  reasoning: boolean;
  image: boolean;
  contextWindow: string;
  maxTokens: string;
}

export interface ServerForm {
  id: string;
  baseUrl: string;
  api: string;
  /** Undefined: the one that is kept stays */
  key?: string;
  models: ModelRow[];
}

const providersOf = (data: Json): Record<string, Json> => (isObject(data.providers) ? (data.providers as Record<string, Json>) : {});
const modelsOf = (provider: Json): Json[] => (Array.isArray(provider.models) ? provider.models.filter(isObject) : []);
const isChat = (m: Json) => m.type === undefined || m.type === "chat";
const text = (value: unknown) => (typeof value === "string" || typeof value === "number" ? String(value) : "");

/** A key that is written out, not the name of a variable or a command, is a secret. */
export const isSecret = (value: unknown) => typeof value === "string" && value !== "" && !/^(!|\$\{?[A-Za-z_])/.test(value);

export const emptyModel = (id = ""): ModelRow => ({ id, name: "", reasoning: false, image: false, contextWindow: "", maxTokens: "" });

export function servers(data: Json): ServerForm[] {
  return Object.entries(providersOf(data)).map(([id, p]) => ({
    id,
    baseUrl: text(p.baseUrl),
    api: text(p.api),
    models: modelsOf(p)
      .filter(isChat)
      .map((m) => ({
        id: text(m.id),
        name: text(m.name),
        reasoning: m.reasoning === true,
        image: Array.isArray(m.input) && m.input.includes("image"),
        contextWindow: text(m.contextWindow),
        maxTokens: text(m.maxTokens),
      })),
  }));
}

export const keyOf = (data: Json, id: string) => providersOf(data)[id]?.apiKey as string | undefined;

function put(into: Json, key: string, value: unknown) {
  if (value === "" || value === undefined || value === false) delete into[key];
  else into[key] = value;
}

function wholeNumber(said: string, what: string): number | undefined {
  if (!said.trim()) return undefined;
  const n = Number(said.replace(/[,\s]/g, ""));
  if (!Number.isInteger(n) || n <= 0) throw new Error(`${what}에는 0보다 큰 정수를 넣으세요`);
  return n;
}

export function withServer(data: Json, form: ServerForm, before?: string): Json {
  const id = form.id.trim();
  if (!id) throw new Error("이름을 넣으세요");
  const all = providersOf(data);
  if (id !== before && all[id]) throw new Error(`${id} 이름은 이미 있습니다`);
  const old = (before && all[before]) || {};
  const server: Json = { ...old };
  put(server, "baseUrl", form.baseUrl.trim());
  put(server, "api", form.api);
  if (form.key !== undefined) put(server, "apiKey", form.key.trim());
  const known = new Map(modelsOf(old).filter(isChat).map((m) => [m.id, m]));
  const models = form.models
    .filter((m) => m.id.trim())
    .map((m) => {
      const next: Json = { ...known.get(m.id.trim()), id: m.id.trim() };
      put(next, "name", m.name.trim());
      put(next, "reasoning", m.reasoning);
      put(next, "input", m.image && ["text", "image"]);
      put(next, "contextWindow", wholeNumber(m.contextWindow, "문맥 길이"));
      put(next, "maxTokens", wholeNumber(m.maxTokens, "답의 길이"));
      return next;
    });
  const list = [...models, ...modelsOf(old).filter((m) => !isChat(m))];
  put(server, "models", list.length > 0 || Array.isArray(old.models) ? list : undefined);
  const others = Object.entries(all).map(([key, value]): [string, Json] => (key === before ? [id, server] : [key, value]));
  return { ...data, providers: { ...Object.fromEntries(others), [id]: server } };
}

export function withoutServer(data: Json, id: string): Json {
  const { [id]: _, ...rest } = providersOf(data);
  return { ...data, providers: rest };
}
