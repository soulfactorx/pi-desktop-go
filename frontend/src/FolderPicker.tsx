import { useEffect, useState } from "react";
import * as bridge from "./bridge";

/** Chooses a folder of the host, where the system's own dialog can't. */
export function FolderPicker(props: { host: string; onPick: (path: string) => void; onCancel: () => void }) {
  const [at, setAt] = useState<bridge.ListDirResult>();
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState("");

  const go = (path: string) =>
    bridge.listDir(props.host, path).then(
      (r) => {
        setAt(r);
        setTyped(r.path);
        setProblem("");
      },
      (e: Error) => setProblem(e.message),
    );
  useEffect(() => void go(""), []);

  const join = (name: string) => (at!.path.endsWith("/") || at!.path.endsWith("\\") ? at!.path + name : at!.path + (at!.path.includes("\\") ? "\\" : "/") + name);

  return (
    <div className="veil" onClick={(e) => e.target === e.currentTarget && props.onCancel()} onKeyDown={(e) => e.key === "Escape" && props.onCancel()}>
      <div className="picker" role="dialog" aria-label="작업 폴더 고르기">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void go(typed);
          }}
        >
          <input autoFocus aria-label="폴더 경로" value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} />
          <button>이동</button>
        </form>
        {problem && <p className="problem">{problem}</p>}
        <ul>
          {at?.parent && (
            <li>
              <button onClick={() => void go(at.parent!)}>↑ 상위 폴더</button>
            </li>
          )}
          {at?.dirs
            .filter((d) => !d.startsWith("."))
            .map((d) => (
              <li key={d}>
                <button onClick={() => void go(join(d))}>{d}</button>
              </li>
            ))}
          {at?.truncated && <li className="hint">폴더가 많아 앞부분만 보입니다. 경로를 직접 쓰세요.</li>}
        </ul>
        <div className="actions">
          <button onClick={props.onCancel}>취소</button>
          <button className="primary" disabled={!at} onClick={() => props.onPick(at!.path)}>
            이 폴더 열기
          </button>
        </div>
      </div>
    </div>
  );
}
