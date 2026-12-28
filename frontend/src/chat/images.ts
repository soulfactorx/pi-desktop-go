/** Pictures sent with a prompt. */
export interface Picture {
  mimeType: string;
  /** base64 */
  data: string;
}

const SENT_AS_IS = ["image/png", "image/jpeg", "image/gif", "image/webp"];
const MAX_BYTES = 3 << 20;
const MAX_SIDE = 2000;
export const MAX_PICTURES = 10;

/**
 * Reads a picture. One that is large, as a phone's photos are, or of a kind
 * models don't take, is drawn again smaller: models get it that small anyway.
 */
export async function readPicture(file: File): Promise<Picture> {
  let blob: Blob = file;
  if (!SENT_AS_IS.includes(file.type) || file.size > MAX_BYTES) {
    const image = await createImageBitmap(file).catch(() => undefined);
    if (!image) throw new Error(`${file.name || "파일"}: 이미지로 읽을 수 없습니다`);
    const scale = Math.min(1, MAX_SIDE / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("이미지를 줄이지 못했습니다"))), "image/jpeg", 0.9),
    );
  }
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(new Error("이미지를 읽지 못했습니다"));
    reader.readAsDataURL(blob);
  });
  return { mimeType: blob.type, data: url.slice(url.indexOf(",") + 1) };
}

const VIDEO = /\.(mp4|m4v|webm|mov|mkv|ogv|avi|3gp)$/i;
const LARGEST_TEXT = 200_000;

export function kindOf(file: { type: string; name: string }): "image" | "video" | "text" {
  if (file.type.startsWith("video/") || VIDEO.test(file.name)) return "video";
  return file.type.startsWith("image/") ? "image" : "text";
}

/** What is in a text file, to be sent as a part of the message. */
export async function quoteFile(file: File): Promise<string> {
  if (file.size > LARGEST_TEXT) throw new Error(`${file.name}: 200KB보다 큰 글 파일은 “파일”에서 작업 폴더에 올린 뒤 @로 가리키세요`);
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    text = "\0";
  }
  if (text.includes("\0")) throw new Error(`${file.name}: 글 파일이 아닙니다. “파일”에서 작업 폴더에 올린 뒤 @로 가리키세요`);
  const longest = Math.max(2, ...[...text.matchAll(/`+/g)].map((m) => m[0].length));
  const fence = "`".repeat(longest + 1);
  return `${file.name}:\n${fence}\n${text.replace(/\n$/, "")}\n${fence}`;
}
