import { useCallback, useEffect, useState } from "react";
import * as bridge from "./bridge";
import type { PiStatus, SessionSummary } from "./bridge";
import { Chat } from "./chat/Chat";
import { FolderPicker } from "./FolderPicker";

/** This machine. SSH and WSL hosts come later (docs/DESIGN.md). */
const HOST = "local";
/** Remembered for this window alone: each may show another conversation. */
const SELECTED = "pi-desktop.session";

export const message = (error: unknown) => (error instanceof Error ? error.message : String(error));
export const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? path;

export function App() {
  const [list, setList] = useState<SessionSummary[]>();
  const [selected, setSelected] = useState(() => sessionStorage.getItem(SELECTED) ?? "");
  const [status, setStatus] = useState<PiStatus>();
  const [problem, setProblem] = useState("");
  const [picking, setPicking] = useState(false);
  const [opening, setOpening] = useState("");

  const refresh = useCallback(async () => {
    try {
      setList(await bridge.sessions(HOST));
      setProblem("");
    } catch (e) {
      setProblem(message(e));
    }
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const loop = async () => {
      if (!document.hidden) await refresh();
      if (!stopped) timer = setTimeout(loop, 2000);
    };
    void loop();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [refresh]);

  const checkPi = useCallback(() => {
    bridge.piStatus(HOST).then(setStatus, () => setStatus(undefined));
  }, []);
  useEffect(checkPi, [checkPi]);

  const select = (id: string) => {
    sessionStorage.setItem(SELECTED, id);
    setSelected(id);
  };

  const open = async (cwd: string, sessionFile?: string) => {
    setPicking(false);
    setOpening(folderName(cwd));
    try {
      const session = await bridge.openSession(HOST, { cwd, sessionFile });
      select(session.sessionId);
      await refresh();
    } catch (e) {
      setProblem(message(e));
      checkPi();
    } finally {
      setOpening("");
    }
  };

  const pick = async () => {
    if (!bridge.pickFolder) return setPicking(true);
    try {
      const folder = await bridge.pickFolder();
      if (folder) await open(folder);
    } catch (e) {
      setProblem(message(e));
    }
  };

  const close = async (s: SessionSummary) => {
    try {
      await bridge.closeSession(HOST, s.sessionId);
      if (selected === s.sessionId) select("");
      await refresh();
    } catch (e) {
      setProblem(message(e));
    }
  };

  const piProblem = status && (status.piError || (!status.node.ok && status.node.error));

  return (
    <div className={`app${selected ? " open" : ""}`}>
      <aside className="sidebar">
        <header>
          <strong>Pi Desktop</strong>
          <button className="ghost" title="새 창" aria-label="새 창" onClick={() => void bridge.newWindow()}>
            ⧉
          </button>
        </header>
        <button className="primary" onClick={() => void pick()} disabled={!!opening}>
          {opening ? `${opening} 여는 중…` : "폴더 열기"}
        </button>
        <nav aria-label="대화 목록">
          {list?.map((s) => (
            <div key={s.sessionId} className={`entry${s.sessionId === selected ? " selected" : ""}`}>
              <button onClick={() => select(s.sessionId)} title={s.cwd}>
                <span className={`dot ${s.state === "exited" ? "ended" : s.pendingUi > 0 ? "asking" : s.busy ? "busy" : ""}`} />
                <span className="title">{s.title || "새 대화"}</span>
                <span className="folder">{folderName(s.cwd)}</span>
              </button>
              <button className="ghost close" title="대화 닫기 (파일은 남습니다)" aria-label="대화 닫기" onClick={() => void close(s)}>
                ×
              </button>
            </div>
          ))}
          {list?.length === 0 && <p className="hint">폴더를 열면 대화가 시작됩니다.</p>}
        </nav>
        {status?.pi && <footer title={status.pi.cliPath}>Pi {status.pi.version}</footer>}
      </aside>
      <main>
        {problem && (
          <div className="banner error" role="alert">
            <span>{problem}</span>
            <button className="ghost" aria-label="지우기" onClick={() => setProblem("")}>
              ×
            </button>
          </div>
        )}
        {piProblem && (
          <div className="banner error" role="alert">
            <span>
              {piProblem}
              {status.piError && status.node.ok && (
                <>
                  <br />
                  터미널에서 <code>npm install -g @earendil-works/pi-coding-agent</code> 를 실행하면 설치됩니다.
                </>
              )}
            </span>
            <button onClick={checkPi}>다시 확인</button>
          </div>
        )}
        {selected ? (
          <Chat key={selected} host={HOST} session={selected} onReopen={open} onBack={() => select("")} />
        ) : (
          <div className="empty">왼쪽에서 대화를 고르거나 폴더를 여세요.</div>
        )}
      </main>
      {picking && <FolderPicker host={HOST} onPick={(d) => void open(d)} onCancel={() => setPicking(false)} />}
    </div>
  );
}
