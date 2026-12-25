import { useEffect, useState } from "react";
import * as bridge from "./bridge";
import type { Access as State } from "./bridge";
import { Modal } from "./dialogs";
import { message } from "./text";

/** Opens the app to browsers on other devices, and closes it. */
export function Access(props: { onClose: () => void }) {
  const [state, setState] = useState<State>();
  /** A password that was just made: shown this once */
  const [made, setMade] = useState<{ password: string; viewer: boolean }>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);

  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem("");
    try {
      await work();
      setState(await bridge.access());
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => void attempt(async () => {}), []);

  const make = async (viewer: boolean) => setMade({ password: await bridge.newPassword(viewer), viewer });
  const open = () =>
    attempt(async () => {
      if (!state?.password) await make(false);
      await bridge.setAccess(true);
    });

  return (
    <Modal label="다른 기기에서 접속" onClose={props.onClose}>
      <h2>다른 기기에서 접속</h2>
      <p className="hint">
        같은 Wi-Fi나 Tailscale 같은 VPN에 있는 PC, 태블릿, 휴대폰의 브라우저로 이 앱을 씁니다. 암호화한 연결만 받고, 비밀번호로 들어온 사람은 이 기기에서 프로그램을
        실행할 수 있습니다.
      </p>
      {state?.on && !state.problem && (
        <div className="access">
          <b>주소</b>
          {state.addresses.map((a) => (
            <code key={a}>{a}</code>
          ))}
          {state.addresses.length === 0 && <span className="problem">연결된 네트워크가 없습니다. Wi-Fi를 켜고 다시 여세요.</span>}
          <details>
            <summary>처음 열 때 브라우저가 경고하면</summary>
            <p>
              인증서를 이 앱이 직접 만들어서 나오는 경고입니다. ‘고급’을 누르고 계속 진행하세요. 그 인증서의 SHA-256 지문이 아래와 같으면 이 기기가 맞습니다.
            </p>
            <code>{state.fingerprint}</code>
          </details>
        </div>
      )}
      {made && (
        <div className="access made" role="status">
          <b>{made.viewer ? "보기 전용 비밀번호" : "비밀번호"}</b>
          <code>{made.password}</code>
          <span className="hint">지금만 보입니다. 접속할 기기에 입력하거나 적어 두세요.</span>
        </div>
      )}
      {(problem || state?.problem) && <p className="problem">{problem || state?.problem}</p>}
      {state?.on && (
        <div className="access">
          <button disabled={busy} title="전의 비밀번호로 들어온 기기는 모두 로그아웃됩니다" onClick={() => void attempt(() => make(false))}>
            비밀번호 새로 만들기
          </button>
          <button disabled={busy} title="열린 대화를 볼 수만 있습니다" onClick={() => void attempt(() => make(true))}>
            {state.viewer ? "보기 전용 비밀번호 새로 만들기" : "보기 전용 비밀번호 만들기"}
          </button>
          {state.viewer && (
            <button
              disabled={busy}
              onClick={() =>
                void attempt(async () => {
                  await bridge.removeViewer();
                  setMade((m) => (m?.viewer ? undefined : m));
                })
              }
            >
              보기 전용 비밀번호 없애기
            </button>
          )}
        </div>
      )}
      <div className="actions">
        {state?.on && (
          <button disabled={busy} onClick={() => void attempt(() => bridge.setAccess(false))}>
            접속 끄기
          </button>
        )}
        <button onClick={props.onClose}>닫기</button>
        {state && !state.on && (
          <button className="primary" disabled={busy} onClick={() => void open()}>
            접속 켜기
          </button>
        )}
      </div>
    </Modal>
  );
}
