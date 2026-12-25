import { useEffect, useState } from "react";
import * as bridge from "./bridge";
import type { PiStatus } from "./bridge";
import { Modal } from "./dialogs";
import { SignIn } from "./SignIn";
import { message } from "./text";

const TABS = { pi: "Pi", login: "로그인" };
export type Tab = keyof typeof TABS;

/** Pi's own matters on one machine: its version, and what it is signed in to. */
export function PiPanel(props: {
  host: string;
  tab: Tab;
  status: PiStatus;
  onTab: (tab: Tab) => void;
  onInstall: (kind: "install" | "update") => void;
  onPiScreen: () => void;
  onSignedIn: () => void;
  onClose: () => void;
}) {
  const { tab, status } = props;
  return (
    <Modal label="Pi 관리" className="wide-box manage" onClose={props.onClose}>
      <header>
        <div role="tablist">
          {(Object.keys(TABS) as Tab[]).map((t) => (
            <button key={t} role="tab" aria-selected={t === tab} onClick={() => props.onTab(t)}>
              {TABS[t]}
            </button>
          ))}
        </div>
        <button className="ghost" aria-label="닫기" onClick={props.onClose}>
          ×
        </button>
      </header>
      {tab === "pi" && <Version host={props.host} status={status} onInstall={props.onInstall} />}
      {tab === "login" &&
        (status.pi && status.node.ok ? (
          <SignIn host={props.host} onChanged={props.onSignedIn} onPiScreen={props.onPiScreen} />
        ) : (
          <p className="hint">먼저 Pi를 설치하세요.</p>
        ))}
    </Modal>
  );
}

function Version(props: { host: string; status: PiStatus; onInstall: (kind: "install" | "update") => void }) {
  const { pi, node, piError, install } = props.status;
  const [latest, setLatest] = useState<string>();
  const [problem, setProblem] = useState("");
  useEffect(() => {
    bridge.piLatest(props.host).then((l) => setLatest(l.version), (e) => setProblem(message(e)));
  }, [props.host]);
  if (!pi || !node.ok) {
    return (
      <div className="page">
        <p className="problem">{piError || node.error}</p>
        {install && (
          <p className="hint">
            누르면 터미널에서 <code>{install}</code> 을 실행합니다.
          </p>
        )}
        <div className="actions">
          <button className="primary" onClick={() => props.onInstall("install")}>
            Pi 설치
          </button>
        </div>
      </div>
    );
  }
  const old = latest !== undefined && latest !== pi.version;
  return (
    <div className="page">
      <dl>
        <dt>설치된 버전</dt>
        <dd>{pi.version}</dd>
        <dt>새 버전</dt>
        <dd>{latest === undefined ? problem || "확인하는 중…" : old ? latest : "지금 버전이 가장 새것입니다"}</dd>
        <dt>Pi 위치</dt>
        <dd>
          <code>{pi.packageDir}</code>
        </dd>
        <dt>Node.js</dt>
        <dd>
          {node.version} <code>{node.path}</code>
        </dd>
      </dl>
      {old && (
        <>
          <p className="hint">터미널에서 Pi가 스스로 업데이트합니다. 열어 둔 대화는 닫았다가 다시 열어야 새 버전으로 합니다. 하던 작업이 있으면 끝난 뒤에 하세요.</p>
          <div className="actions">
            <button className="primary" onClick={() => props.onInstall("update")}>
              Pi 업데이트
            </button>
          </div>
        </>
      )}
    </div>
  );
}
