import { useEffect, useRef, useState } from "react";
import * as bridge from "./bridge";
import { message } from "./text";

/** Chooses a folder of the host, where the system's own dialog can't. */
export function FolderPicker(props: { host: string; onPick: (path: string) => void; onCancel: () => void }) {
  const [at, setAt] = useState<bridge.ListDirResult>();
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState("");

  const [going, setGoing] = useState(true);
  const latest = useRef(0);

  // Only the folder asked for last counts, and not over what is being typed.
  const go = async (path: string): Promise<string | undefined> => {
    const mine = ++latest.current;
    setGoing(true);
    let there: string | undefined;
    try {
      const r = await bridge.listDir(props.host, path);
      if (mine !== latest.current) return undefined;
      there = r.path;
      setAt(r);
      setTyped((now) => (path === "" && now !== "" ? now : r.path));
      setProblem("");
    } catch (e) {
      if (mine === latest.current) setProblem(message(e));
    }
    if (mine === latest.current) setGoing(false);
    return there;
  };

  // What is typed counts, also when it was not gone to yet.
  const pick = async () => {
    const path = typed === at?.path ? typed : await go(typed);
    if (path) props.onPick(path);
  };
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
          <button className="primary" disabled={!at || going} onClick={() => void pick()}>
            이 폴더 열기
          </button>
        </div>
      </div>
    </div>
  );
}
