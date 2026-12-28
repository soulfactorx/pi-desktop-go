export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

/** Whether every word of the query is somewhere in the texts. */
export function matches(query: string, texts: Array<string | undefined>): boolean {
  const all = texts.filter(Boolean).join("\n").toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => all.includes(word));
}

export const fileSize = (bytes: number) => {
  if (bytes < 1000) return `${bytes}B`;
  if (bytes < 1 << 20) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  if (bytes < 1 << 30) return `${(bytes / (1 << 20)).toFixed(1)}MB`;
  return `${(bytes / (1 << 30)).toFixed(1)}GB`;
};

export function timeAgo(at: number, now = Date.now()): string {
  const minutes = Math.floor((now - at) / 60_000);
  if (minutes < 1) return "방금";
  if (minutes < 60) return `${minutes}분 전`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)}시간 전`;
  const days = Math.floor(minutes / (24 * 60));
  if (days < 7) return `${days}일 전`;
  const date = new Date(at);
  const day = `${date.getMonth() + 1}월 ${date.getDate()}일`;
  return date.getFullYear() === new Date(now).getFullYear() ? day : `${date.getFullYear()}년 ${day}`;
}
