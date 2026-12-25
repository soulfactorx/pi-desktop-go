/**
 * Notices from the page itself, in a browser: that Pi is done, or asks
 * something. The desktop program shows its own, and so does a server that can
 * (internal/app/watch.go, with the same texts).
 */
import { isDesktop, notifies, type SessionSummary } from "./bridge";

const supported = !isDesktop && "Notification" in window && "serviceWorker" in navigator;
let elsewhere = true; // until the server said otherwise

/** Whether the page could notify, was it allowed to. */
export async function canAsk(): Promise<boolean> {
  if (!supported) return false;
  elsewhere = await notifies().catch(() => true);
  if (!elsewhere && Notification.permission === "granted") void navigator.serviceWorker.register("/sw.js");
  return !elsewhere && Notification.permission === "default";
}

/** Browsers ask only when a button was pressed. */
export async function allow(): Promise<boolean> {
  if ((await Notification.requestPermission()) !== "granted") return false;
  await navigator.serviceWorker.register("/sw.js");
  return true;
}

export const isAllowed = () => supported && !elsewhere && Notification.permission === "granted";

export function whatIsNew(before: SessionSummary[] | undefined, list: SessionSummary[]): Array<{ session: string; title: string; text: string }> {
  return list.flatMap((s) => {
    const was = before?.find((b) => b.sessionId === s.sessionId);
    if (!was) return [];
    const text =
      s.pendingUi > was.pendingUi
        ? "Pi가 답을 기다립니다"
        : was.state === "running" && s.state === "exited"
          ? "Pi가 끝났습니다"
          : was.busy && !s.busy
            ? "작업을 마쳤습니다"
            : "";
    return text ? [{ session: s.sessionId, title: s.title || "Pi Desktop", text }] : [];
  });
}

export async function show(notices: ReturnType<typeof whatIsNew>): Promise<void> {
  const worker = await navigator.serviceWorker.ready;
  // The tag: of one conversation only the latest stays.
  for (const n of notices) await worker.showNotification(n.title, { body: n.text, tag: n.session, data: n.session });
}

/** Tells which conversation a notice that was pressed is of. */
export function onChosen(choose: (session: string) => void): () => void {
  if (!supported) return () => {};
  const hear = (e: MessageEvent) => choose((e.data as { session: string }).session);
  navigator.serviceWorker.addEventListener("message", hear);
  return () => navigator.serviceWorker.removeEventListener("message", hear);
}
