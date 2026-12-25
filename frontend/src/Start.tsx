import { useEffect, useState } from "react";
import * as bridge from "./bridge";
import type { PiStatus } from "./bridge";

/** What is still to be done on a machine before the first conversation. */
export function Start(props: { host: string; status: PiStatus; signedIn: number; onInstall: () => void; onRecheck: () => void; onLogin: () => void }) {
  const { host, status, signedIn } = props;
  const installed = !!status.pi && status.node.ok;
  /** Whether there is a provider to talk to; undefined: not known */
  const [ready, setReady] = useState<boolean>();
  useEffect(() => {
    if (installed) bridge.providers(host).then((all) => setReady(all.some((p) => p.ready)), () => setReady(undefined));
  }, [host, installed, signedIn, status.pi?.version]);
  if (installed && ready !== false) return null;
  return (
    <section className="start" aria-label="시작하기">
      <h2>세 가지만 하면 대화할 수 있습니다</h2>
      <ol>
        <li className={installed ? "done" : ""}>
          <b>Pi 설치</b>
          {installed ? (
            <span className="hint">{status.pi!.version} 설치됨</span>
          ) : (
            <>
              <span>{status.piError || status.node.error}</span>
              {status.install && (
                <span className="hint">
                  누르면 터미널에서 <code>{status.install}</code> 을 실행합니다. 몇 분 걸릴 수 있습니다.
                </span>
              )}
              <span className="buttons">
                <button className="primary" onClick={props.onInstall}>
                  Pi 설치
                </button>
                <button onClick={props.onRecheck}>다시 확인</button>
              </span>
            </>
          )}
        </li>
        <li>
          <b>로그인</b>
          <span className="hint">쓰고 있는 구독 계정이나 API 키를 연결합니다.</span>
          {installed && (
            <span className="buttons">
              <button className="primary" onClick={props.onLogin}>
                로그인
              </button>
            </span>
          )}
        </li>
        <li>
          <b>폴더 열기</b>
          <span className="hint">‘폴더 열기’에서 Pi가 일할 곳을 고릅니다.</span>
        </li>
      </ol>
    </section>
  );
}
