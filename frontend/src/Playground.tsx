import { lazy, Suspense, useEffect, useRef, useState } from "react";
import * as bridge from "./bridge";
import type { Terminal } from "./bridge";
import { FolderSelect } from "./FolderSelect";
import { message } from "./text";

const TerminalView = lazy(() => import("./TerminalView").then((m) => ({ default: m.TerminalView })));

const KEPT = "pi-desktop.playground";
const EXAMPLES: Record<string, string> = {
  "SDK에 든 것": '// 설치된 Pi의 SDK가 pi에 들어 있습니다\nconsole.log(Object.keys(pi).sort().join("\\n"));\n',
  "최근 대화 5개":
    'const all = await pi.SessionManager.listAll(process.env.PI_CODING_AGENT_SESSION_DIR);\nall.sort((a, b) => b.modified - a.modified);\nconsole.log(`대화 ${all.length}개`);\nfor (const s of all.slice(0, 5)) console.log(s.modified.toISOString(), s.cwd, (s.firstMessage || "").slice(0, 60));\n',
  "이 폴더의 설정": "const settings = pi.SettingsManager.create(process.cwd());\nconsole.log(JSON.stringify(settings.getSettings(), null, 2));\n",
};

/** Runs a script with the SDK of the Pi that is installed. */
export function Playground(props: { host: string; folders: string[] }) {
  const { host } = props;
  const [code, setCode] = useState(() => localStorage.getItem(KEPT) ?? Object.values(EXAMPLES)[0]!);
  const [folder, setFolder] = useState("");
  const [run, setRun] = useState<Terminal>();
  const [running, setRunning] = useState(false);
  const [problem, setProblem] = useState("");
  const now = useRef<string>();

  const drop = () => {
    if (now.current) void bridge.closeTerminal(host, now.current).catch(() => {});
    now.current = undefined;
  };
  // Eslint would have the ref read when the effect begins; it is the last run that is to go.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => drop, []);
  const start = async () => {
    if (running || !code.trim()) return;
    localStorage.setItem(KEPT, code);
    drop();
    setProblem("");
    setRunning(true);
    try {
      const opened = await bridge.openTerminal(host, { cwd: folder || "~", kind: "script", args: [code], cols: 80, rows: 24 });
      now.current = opened.id;
      setRun(opened);
    } catch (e) {
      setRunning(false);
      setProblem(message(e));
    }
  };
  return (
    <div className="page editor playground">
      <p className="hint">Pi의 SDK로 짧은 JavaScript를 돌려 봅니다. 이 컴퓨터에서 바로 실행되므로, 아는 코드만 돌리세요.</p>
      <div className="pair">
        <select aria-label="예제" value="" onChange={(e) => setCode(EXAMPLES[e.target.value]!)}>
          <option value="" disabled>
            예제 넣기
          </option>
          {Object.keys(EXAMPLES).map((name) => (
            <option key={name}>{name}</option>
          ))}
        </select>
        <FolderSelect label="어느 폴더에서" none="홈 폴더에서" folders={props.folders} value={folder} onChange={setFolder} />
      </div>
      <textarea
        aria-label="코드"
        spellCheck={false}
        autoCapitalize="off"
        value={code}
        onChange={(e) => setCode(e.target.value)}
        onKeyDown={(e) => {
          if (!e.nativeEvent.isComposing && e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            void start();
          }
        }}
      />
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <div className="actions">
        {running && (
          <button
            onClick={() => {
              drop();
              setRunning(false);
            }}
          >
            멈춤
          </button>
        )}
        <button className="primary" title="Ctrl+Enter" disabled={running || !code.trim()} onClick={() => void start()}>
          {running ? "실행 중…" : "실행"}
        </button>
      </div>
      {run && (
        <Suspense fallback={<p className="hint">불러오는 중…</p>}>
          <TerminalView key={run.id} host={host} id={run.id} onEnd={() => setRunning(false)} />
        </Suspense>
      )}
    </div>
  );
}
