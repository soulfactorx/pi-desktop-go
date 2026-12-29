import { CornerLeftUp, Folder } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import * as bridge from "./bridge";
import { message } from "./text";

/** Chooses a folder of the host, where the system's own dialog can't. */
export function FolderPicker(props: { host: string; onPick: (path: string) => void; onCancel: () => void }) {
  const [at, setAt] = useState<bridge.ListDirResult>();
  const [typed, setTyped] = useState("");
  const [problem, setProblem] = useState("");

  const [naming, setNaming] = useState(false);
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

  const make = async () => {
    try {
      const made = await bridge.makeDir(props.host, at && !/^([/\\~]|[a-z]:)/i.test(typed) ? join(typed) : typed);
      setNaming(false);
      await go(made.path);
    } catch (e) {
      setProblem(message(e));
    }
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
        <h2>작업 폴더 고르기</h2>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void (naming ? make() : go(typed));
          }}
        >
          <input autoFocus aria-label={naming ? "새 폴더 이름" : "폴더 경로"} placeholder={naming ? "새 폴더 이름" : ""} value={typed} onChange={(e) => setTyped(e.target.value)} spellCheck={false} />
          <button>{naming ? "만들기" : "이동"}</button>
        </form>
        {problem && <p className="problem">{problem}</p>}
        <ul>
          {at?.parent && (
            <li>
              <button onClick={() => void go(at.parent!)}><CornerLeftUp /> 상위 폴더</button>
            </li>
          )}
          {at?.dirs
            .filter((d) => !d.startsWith("."))
            .map((d) => (
              <li key={d}>
                <button onClick={() => void go(join(d))}><Folder /> {d}</button>
              </li>
            ))}
          {at?.truncated && <li className="hint">폴더가 많아 앞부분만 보입니다. 경로를 직접 쓰세요.</li>}
        </ul>
        <div className="actions">
          <button
            disabled={!at}
            onClick={() => {
              setNaming(!naming);
              setTyped(naming ? at!.path : "");
            }}
          >
            {naming ? "만들지 않기" : "새 폴더"}
          </button>
          <button onClick={props.onCancel}>취소</button>
          <button className="primary" disabled={!at || going || naming} onClick={() => void pick()}>
            이 폴더 열기
          </button>
        </div>
      </div>
    </div>
  );
}
