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
