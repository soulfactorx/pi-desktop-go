import { X } from "lucide-react";
import { useEffect, useState } from "react";
import * as bridge from "./bridge";
import type { HostEntry, SessionSummary } from "./bridge";
import { Modal } from "./dialogs";
import { folderName, message, timeAgo } from "./text";

/** The open conversations of every machine that is connected, and what was done through the app. */
export function Activity(props: { hosts: HostEntry[]; onOpen: (host: string, session: SessionSummary) => void; onClose: () => void }) {
  const [open, setOpen] = useState<Array<{ host: string; sessions: SessionSummary[] }>>();
  const [done, setDone] = useState<bridge.Activity[]>();
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let stopped = false;
    const look = async () => {
      if (!document.hidden) await bridge.everywhere().then(setOpen, (e) => setProblem(message(e)));
      if (!stopped) timer = setTimeout(look, 4000);
    };
    void look();
    bridge.activities().then(setDone, (e) => setProblem(message(e)));
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, []);
  const name = (id: string) => props.hosts.find((h) => h.id === id)?.name ?? id;
  const many = props.hosts.length > 1;
  const all = open?.flatMap(({ host, sessions }) => sessions.filter((s) => s.state !== "exited").map((s) => ({ host, s })));
  const weight = (s: SessionSummary) => (s.pendingUi > 0 ? 0 : s.busy ? 1 : 2);
  all?.sort((a, b) => weight(a.s) - weight(b.s));
  return (
    <Modal label="활동" className="wide-box manage" onClose={props.onClose}>
      <header>
        <h2>활동</h2>
        <button className="ghost" aria-label="닫기" onClick={props.onClose}>
          <X />
        </button>
      </header>
      <div className="page">
        {problem && <p className="problem">{problem}</p>}
        <section aria-label="열린 대화">
          <h3>열린 대화</h3>
          {many && <p className="hint">연결해 둔 컴퓨터의 것을 모두 보입니다.</p>}
          {all?.map(({ host, s }) => (
            <button key={`${host} ${s.sessionId}`} className="provider row" onClick={() => props.onOpen(host, s)}>
              <span>
                <b>{s.title || "새 대화"}</b>
                <small>{[many && name(host), folderName(s.cwd)].filter(Boolean).join(" · ")}</small>
              </span>
              <span className={s.pendingUi > 0 ? "problem" : s.busy ? "good" : "hint"}>{s.pendingUi > 0 ? "답을 기다림" : s.busy ? "작업 중" : "쉬는 중"}</span>
            </button>
          ))}
          {all?.length === 0 && <p className="hint">열린 대화가 없습니다.</p>}
        </section>
        <section aria-label="한 일">
          <h3>한 일</h3>
          <p className="hint">이 앱에서 설치하고, 지우고, 옮기고, 설정한 것입니다. 열쇠나 파일의 내용은 적지 않습니다.</p>
          {done?.map((a, i) => (
            <div key={i} className="provider">
              <span>
                <b>{a.what}</b> {a.on}
                <small>{[new Date(a.at).toLocaleString("ko-KR"), many && name(a.host)].filter(Boolean).join(" · ")}</small>
                {a.failed && <small className="problem">안 됨: {a.failed}</small>}
              </span>
              <span className="hint">{timeAgo(a.at)}</span>
            </div>
          ))}
          {done?.length === 0 && <p className="hint">아직 없습니다.</p>}
        </section>
      </div>
    </Modal>
  );
}
