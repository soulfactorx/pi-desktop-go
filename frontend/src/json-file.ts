import * as bridge from "./bridge";
import type { TextFile } from "./bridge";
import { parse, type Json } from "./json";

export async function readJson(host: string, path: string): Promise<{ file: TextFile; data: Json }> {
  const file = await bridge.readText(host, path);
  try {
    return { file, data: parse(file.text) };
  } catch (e) {
    throw new Error(`${path} 파일의 문법이 틀렸습니다. ‘파일 고치기’에서 고치세요: ${e instanceof Error ? e.message : e}`);
  }
}

/** Changes the file as it is now, so that what Pi wrote meanwhile stays. */
export async function changeJson(host: string, path: string, change: (data: Json) => Json): Promise<Json> {
  const { file, data } = await readJson(host, path);
  const next = change(data);
  await bridge.writeText(host, { path, mark: file.mark, text: JSON.stringify(next, null, 2) + "\n" });
  return next;
}
