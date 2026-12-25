/**
 * Notices in a browser: that Pi is done, or asks something. The server sends
 * them through the browser maker's push service (internal/push), so they come
 * also when the page sleeps or is closed. Where a browser has no push, the
 * page itself shows them as long as it lives. The desktop program shows its
 * own, and so does a server that can (internal/app/watch.go).
 */
import { hidden, isDesktop, notifies, pushKey, pushSubscribe, signIn, testNotice, type SessionSummary } from "./bridge";

const supported = !isDesktop && "Notification" in window && "serviceWorker" in navigator;
let elsewhere = false; // the server shows them without a browser
let noPush = ""; // why this browser gets no push

/** ask: the user has not said yet; blocked: said no; none: nothing to choose here */
export type State = "none" | "ask" | "blocked" | "on";

function state(): State {
  if (elsewhere || Notification.permission === "granted") return "on";
  return Notification.permission === "denied" ? "blocked" : "ask";
}

const tellHidden = () => document.hidden && void hidden().catch(() => {});

export async function setUp(): Promise<State> {
  if (!supported || signIn.viewer) return "none";
  document.addEventListener("visibilitychange", tellHidden); // the same one twice is one
  try {
    elsewhere = await notifies();
  } catch {
    return "none";
  }
  if (!elsewhere && Notification.permission === "granted") void join();
  return state();
}

/** Browsers ask only when a button was pressed. */
export async function allow(): Promise<State> {
  if (!elsewhere) await Notification.requestPermission();
  return state();
}

/** Has the server send this browser the notices. */
async function join(): Promise<void> {
  try {
    await navigator.serviceWorker.register("/sw.js");
    const { pushManager } = await navigator.serviceWorker.ready;
    if (!pushManager) throw new Error("푸시를 지원하지 않는 브라우저입니다");
    const key = keyBytes(await pushKey());
    let subscription = await pushManager.getSubscription();
    // Subscribed with a key the server no longer has: it can't send to that.
    const old = subscription?.options.applicationServerKey;
    if (subscription && old && String(new Uint8Array(old)) !== String(key)) {
      await subscription.unsubscribe();
      subscription = null;
    }
    subscription ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key });
    await pushSubscribe(subscription.toJSON());
    noPush = "";
  } catch (e) {
    noPush = e instanceof Error ? e.message : String(e);
  }
}

/** Shows a notice the way the others come, and says what to expect. */
export async function test(): Promise<string> {
  if (!elsewhere) await join();
  if (!noPush) {
    await testNotice();
    return "시험 알림을 보냈습니다. 몇 초 안에 옵니다.";
  }
  await show([{ host: "local", session: "", title: "Pi Desktop", text: "알림이 잘 옵니다" }]);
  return `이 브라우저에서는 이 탭이 살아 있을 때만 알림이 옵니다 (${noPush})`;
}

/** Whether the page has to show the notices itself. */
export const showsItself = () => supported && !elsewhere && !!noPush && Notification.permission === "granted";

function keyBytes(base64url: string): Uint8Array<ArrayBuffer> {
  const raw = atob(base64url.replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

export function whatIsNew(host: string, before: SessionSummary[] | undefined, list: SessionSummary[]): Array<{ host: string; session: string; title: string; text: string }> {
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
    return text ? [{ host, session: s.sessionId, title: s.title || "Pi Desktop", text }] : [];
  });
}

export async function show(notices: ReturnType<typeof whatIsNew>): Promise<void> {
  const worker = await navigator.serviceWorker.ready;
  // The tag: of one conversation only the latest stays.
  for (const n of notices) await worker.showNotification(n.title, { body: n.text, tag: `${n.host} ${n.session}`, data: { host: n.host, session: n.session } });
}

/**
 * Tells which conversation a notice that was pressed is of. The service
 * worker leaves it in a cache: a phone may have to load the page again before
 * it can hear anything.
 */
export function onChosen(choose: (host: string, session: string) => void): () => void {
  if (!supported) return () => {};
  const look = async () => {
    const cache = await caches.open("pressed");
    const kept = await cache.match("/pressed");
    if (!kept || !(await cache.delete("/pressed"))) return;
    const { host, session, at } = (await kept.json()) as { host: string; session: string; at: number };
    if (session && Date.now() - at < 60_000) choose(host || "local", session);
  };
  const hear = () => void look().catch(() => {});
  hear();
  navigator.serviceWorker.addEventListener("message", hear);
  return () => navigator.serviceWorker.removeEventListener("message", hear);
}
