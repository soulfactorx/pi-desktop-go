import { useCallback, useEffect, useState } from "react";
import type { TelegramConfig } from "../../../agentkit/runner/src/types";
import { Sure } from "../agent/parts";
import { openUrl } from "../bridge";
import { at } from "./labels";
import { Power } from "./Power";
import type { Mate } from "./useMate";

/** agentkit/runner/src/phone.ts */
interface View {
  hasToken: boolean;
  botName?: string;
  tokenHint?: string;
  paired: boolean;
  chatName?: string;
  pairingCode?: string;
  pairingExpires?: number;
  lastPollAt?: number;
  lastError?: string;
  nextRetryAt?: number;
  proxy?: string;
}

/** Telegram, for notices away from the app and for telling Mate what to do. */
export function Phone({ mate }: { mate: Mate }) {
  const { call, run, busy, now } = mate;
  const t = now.config.telegram;
  const [view, setView] = useState<View>();
  const [token, setToken] = useState("");
  const read = useCallback(() => void call<View>("phoneView").then(setView, () => {}), [call]);
  useEffect(() => {
    read();
    const timer = setInterval(() => document.hidden || read(), 3000);
    return () => clearInterval(timer);
  }, [read]);
  const save = (part: Partial<TelegramConfig>) => void run(() => call("saveConfig", { telegram: part }));
  const change = (name: string, ...args: unknown[]) => run(async () => setView(await call<View>(name, ...args)));
  if (!view) return <div className="page" />;
  return (
    <div className="page">
      <p className="hint">텔레그램으로 알림을 받고, 버튼으로 제안을 처리하고, 말로 일을 시킵니다. 이 기기가 텔레그램에 먼저 연결하므로 집 밖에서도 됩니다. 내용은 텔레그램 서버를 거칩니다.</p>
      {!view.hasToken ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void change("phoneSetToken", token).then((ok) => ok && setToken(""));
          }}
        >
          <ol>
            <li>
              텔레그램에서{" "}
              <button type="button" className="link" onClick={() => openUrl("https://t.me/BotFather")}>
                @BotFather
              </button>
              에게 <code>/newbot</code>을 보내 봇을 만듭니다.
            </li>
            <li>받은 토큰을 아래에 넣습니다.</li>
          </ol>
          <span className="pair">
            <input type="password" autoComplete="off" aria-label="봇 토큰" placeholder="123456789:ABC…" value={token} onChange={(e) => setToken(e.target.value)} />
            <button className="primary" disabled={busy || !token.trim()}>
              저장
            </button>
          </span>
          <p className="hint">토큰은 Pi의 로그인 정보처럼, 이 기기에서 나만 읽을 수 있는 파일에 둡니다.</p>
        </form>
      ) : (
        <>
          <label className="check">
            <input type="checkbox" checked={t.enabled} disabled={busy} onChange={() => save({ enabled: !t.enabled })} />
            <span>
              <b>@{view.botName}</b> (토큰 끝 {view.tokenHint}) {t.enabled ? (view.lastError ? "" : view.lastPollAt ? "연결됨" : "연결하는 중…") : "꺼짐"}
            </span>
          </label>
          {t.enabled && view.lastError && (
            <div className="banner error" role="alert">
              <span>
                텔레그램에 연결하지 못했습니다: {view.lastError}
                {view.nextRetryAt ? ` · ${at(view.nextRetryAt)}에 다시 합니다` : ""}
              </span>
              <button disabled={busy} onClick={() => void run(() => call("telegramRetry"))}>
                지금 다시
              </button>
            </div>
          )}
          {view.paired ? (
            <>
              <p>
                <b>{view.chatName}</b>와 연결되었습니다.
              </p>
              <div className="buttons">
                <button disabled={busy} onClick={() => void run(() => call("phoneTest"))}>
                  시험 알림
                </button>
                <Sure label="연결 끊기" sure="정말 끊기" disabled={busy} onSure={() => void change("phoneUnpair")} />
              </div>
              <Choices config={t} busy={busy} onSave={save} />
            </>
          ) : view.pairingCode ? (
            <div className="access made">
              <span>텔레그램에서 @{view.botName}에게 이렇게 보내세요 ({at(view.pairingExpires!)}까지)</span>
              <code>/start {view.pairingCode}</code>
              <button onClick={() => openUrl(`https://t.me/${view.botName}?start=${view.pairingCode}`)}>이 기기의 텔레그램에서 열기</button>
            </div>
          ) : (
            <button className="primary" disabled={busy || !t.enabled} onClick={() => void change("phonePair")}>
              연결 코드 만들기
            </button>
          )}
          <Proxy config={t} busy={busy} onSave={save} />
          <div className="actions">
            <Sure label="봇 토큰 지우기" sure="정말 지우기" disabled={busy} onSure={() => void change("phoneRemove")} />
          </div>
        </>
      )}
      <Power mate={mate} />
    </div>
  );
}

function Choices({ config: t, busy, onSave }: { config: TelegramConfig; busy: boolean; onSave: (part: Partial<TelegramConfig>) => void }) {
  const check = (on: boolean, label: string, part: Partial<TelegramConfig>) => (
    <label className="check">
      <input type="checkbox" checked={on} disabled={busy} onChange={() => onSave(part)} />
      <span>{label}</span>
    </label>
  );
  return (
    <section>
      <h3>보낼 것과 시킬 수 있는 것</h3>
      {check(t.notify === "all", "참고할 것도 모두 알리기 (끄면 할 일과 확인할 것만)", { notify: t.notify === "all" ? "action" : "all" })}
      {check(t.sendDetail, "바뀐 내용과 근거도 보내기 (끄면 제목과 요약만)", { sendDetail: !t.sendDetail })}
      {check(t.mirrorApp, "여기서 나눈 대화도 보내기", t.mirrorApp ? { mirrorApp: false } : { mirrorApp: true, mirrorAppSince: Date.now() })}
      {check(t.allowFix, "텔레그램에서 고치기를 시킬 수 있게 하기 (적용은 다시 묻습니다)", { allowFix: !t.allowFix })}
      {check(!!t.quiet, "조용한 시간 두기", { quiet: t.quiet ? undefined : { start: "23:00", end: "08:00" } })}
      {t.quiet && (
        <span className="pair">
          <input type="time" aria-label="부터" value={t.quiet.start} onChange={(e) => e.target.value && onSave({ quiet: { ...t.quiet!, start: e.target.value } })} />
          <input type="time" aria-label="까지" value={t.quiet.end} onChange={(e) => e.target.value && onSave({ quiet: { ...t.quiet!, end: e.target.value } })} />
        </span>
      )}
    </section>
  );
}

function Proxy({ config: t, busy, onSave }: { config: TelegramConfig; busy: boolean; onSave: (part: Partial<TelegramConfig>) => void }) {
  const [address, setAddress] = useState(t.proxy ?? "");
  return (
    <details>
      <summary>회사망의 프록시</summary>
      <form
        className="pair"
        onSubmit={(e) => {
          e.preventDefault();
          onSave(address.trim() ? { proxyMode: "manual", proxy: address.trim() } : { proxyMode: "auto", proxy: undefined });
        }}
      >
        <input aria-label="프록시 주소" placeholder="비우면 HTTPS_PROXY를 따릅니다" autoCapitalize="off" value={address} onChange={(e) => setAddress(e.target.value)} />
        <button disabled={busy}>저장</button>
      </form>
    </details>
  );
}
