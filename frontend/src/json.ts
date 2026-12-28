export type Json = Record<string, unknown>;

export const isObject = (value: unknown): value is Json => !!value && typeof value === "object" && !Array.isArray(value);

/** What is in a JSON file whose outermost is an object; an empty one has nothing. */
export function parse(text: string): Json {
  const said = text.replace(/^\uFEFF/, "");
  const value: unknown = said.trim() ? JSON.parse(said) : {};
  if (!isObject(value)) throw new Error("맨 바깥이 { }가 아닙니다");
  return value;
}

/** The folder a path is in. */
export const folderOf = (path: string) => path.replace(/[\\/]+[^\\/]*$/, "") || "/";

/** A path inside a folder of a machine that may be a Windows one. */
export const inFolder = (folder: string, ...names: string[]) => [folder.replace(/[\\/]+$/, ""), ...names].join(folder.includes("\\") ? "\\" : "/");
