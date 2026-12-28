import type { Picture } from "./images";

const FRAMES = 6;
const MAX_SIDE = 1280;
const WAIT = 15_000;

/** The middle of each of so many equal parts of a video. */
export function frameTimes(duration: number, count: number): number[] {
  if (!Number.isFinite(duration) || duration <= 0) return [0];
  return Array.from({ length: count }, (_, i) => Math.round(((duration * (i + 0.5)) / count) * 100) / 100);
}

export function clock(seconds: number): string {
  const s = Math.floor(seconds);
  const parts = [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60];
  const shown = parts[0] ? parts : parts.slice(1);
  return shown.map((n, i) => (i ? String(n).padStart(2, "0") : n)).join(":");
}

const once = (video: HTMLVideoElement, event: string) =>
  new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("동영상을 읽는 데 너무 오래 걸립니다")), WAIT);
    video.addEventListener(event, () => (clearTimeout(timer), resolve()), { once: true });
    video.addEventListener("error", () => (clearTimeout(timer), reject(new Error("이 브라우저가 읽지 못하는 동영상입니다"))), { once: true });
  });

/** Models take no videos: takes pictures out of one, and says what they are. */
export async function readVideo(file: File, room: number): Promise<{ pictures: Picture[]; note: string }> {
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.preload = "auto";
  video.src = URL.createObjectURL(file);
  try {
    await once(video, "loadeddata");
    const times = frameTimes(video.duration, Math.min(FRAMES, room));
    const scale = Math.min(1, MAX_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const pictures: Picture[] = [];
    for (const at of times) {
      if (Math.abs(video.currentTime - at) > 0.01) {
        const there = once(video, "seeked");
        video.currentTime = at;
        await there;
      }
      canvas.getContext("2d")!.drawImage(video, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL("image/jpeg", 0.85);
      pictures.push({ mimeType: "image/jpeg", data: url.slice(url.indexOf(",") + 1) });
    }
    return { pictures, note: `(동영상 ${file.name}의 장면 ${times.length}개를 시간순 이미지로 붙였습니다: ${times.map(clock).join(", ")})` };
  } finally {
    URL.revokeObjectURL(video.src);
  }
}
