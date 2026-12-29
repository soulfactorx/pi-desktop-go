import { X } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import * as bridge from "../bridge";
import type { Folder } from "../bridge";
import { Modal } from "../dialogs";
import { inFolder } from "../json";
import { TextEditor } from "../TextEditor";
import { message } from "../text";
import type { ChatItem } from "./chat-state";
import { touched } from "./touched";

/** git's two letters, in a word */
function stateOf(state: string): string {
  if (state === "??") return "새 파일";
  if (/U|AA|DD/.test(state)) return "충돌";
  if (state.includes("R")) return "이름 바뀜";
  if (state.includes("D")) return "지움";
  if (state.includes("A")) return "추가";
  return "고침";
}

/** What there is to know of the folder a conversation works in. */
export function WorkFolder(props: { host: string; cwd: string; items: readonly ChatItem[]; onFiles: () => void; onClose: () => void }) {
  const { host, cwd } = props;
  const [about, setAbout] = useState<Folder>();
  const [problem, setProblem] = useState("");
  const [diff, setDiff] = useState<{ path: string; text?: string }>();
  const [editing, setEditing] = useState("");
  const [changed, setChanged] = useState(false);
  const load = useCallback(() => bridge.folder(host, cwd).then(setAbout, (e) => setProblem(message(e))), [host, cwd]);
  useEffect(() => void load(), [load]);

  const show = (path: string) => {
    if (diff?.path === path) return setDiff(undefined);
    setDiff({ path });
    bridge.folderDiff(host, cwd, path).then(
      (text) => setDiff((now) => (now?.path === path ? { path, text } : now)),
      (e) => setDiff((now) => (now?.path === path ? { path, text: message(e) } : now)),
    );
  };
  const attempt = (work: Promise<unknown>) =>
    work
      .then(() => {
        setChanged(true);
        return load();
      })
      .catch((e) => setProblem(message(e)));
  if (editing)
    return (
      <Modal label="파일" className="wide-box manage" onClose={() => setEditing("")}>
        <TextEditor host={host} path={editing} own onSaved={() => void load()} onClose={() => setEditing("")} />
      </Modal>
    );
  const git = about?.git;
  const files = touched(props.items, cwd);
  const above = about?.inherited;
  const guide = inFolder(cwd, "AGENTS.md");
  return (
    <Modal label="작업 폴더" className="wide-box manage" onClose={props.onClose}>
      <header>
        <h2>작업 폴더</h2>
        <button className="ghost" aria-label="닫기" onClick={props.onClose}>
          <X />
        </button>
      </header>
      <div className="page">
        <div className="provider">
          <span>{cwd}</span>
          <button onClick={props.onFiles}>파일 보기</button>
        </div>
        {(problem || about?.problem) && <p className="problem">{problem || about?.problem}</p>}
        {!about && !problem && <p className="hint">불러오는 중…</p>}
        {git && (
          <section aria-label="git">
            <h3>git</h3>
            <dl>
              <dt>브랜치</dt>
              <dd>
                {git.branch ?? "브랜치 밖"}
                {!!git.ahead && ` · 올릴 커밋 ${git.ahead}개`}
                {!!git.behind && ` · 받을 커밋 ${git.behind}개`}
              </dd>
              {git.head && (
                <>
                  <dt>마지막 커밋</dt>
                  <dd>
                    {git.head} {git.subject}
                  </dd>
                </>
              )}
              {git.remote && (
                <>
                  <dt>원격</dt>
                  <dd>{git.remote}</dd>
                </>
              )}
            </dl>
            <h3>커밋하지 않은 변경 {git.changed}개</h3>
            {git.changes.map((c) => (
              <div key={c.path}>
                <button className="provider row" aria-expanded={diff?.path === c.path} onClick={() => show(c.path)}>
                  <span>{c.path}</span>
                  <span className="hint">{stateOf(c.state)}</span>
                </button>
                {diff?.path === c.path && (
                  <pre className="diff">{diff.text === undefined ? "불러오는 중…" : diff.text.split("\n").map((line, i) => <Line key={i} text={line} />)}</pre>
                )}
              </div>
            ))}
            {git.changed > git.changes.length && <p className="hint">그 밖에 {git.changed - git.changes.length}개</p>}
          </section>
        )}
        {files.length > 0 && (
          <section aria-label="이 대화가 다룬 파일">
            <h3>이 대화가 다룬 파일</h3>
            {files.map((f) => (
              <button key={f.shown} className="provider row" onClick={() => setEditing(f.path)}>
                <span>{f.shown}</span>
                <span className="hint">{f.did.join(", ")}</span>
              </button>
            ))}
          </section>
        )}
        {about && (
          <section aria-label="Pi가 읽는 지침">
            <h3>Pi가 읽는 지침</h3>
            {about.guides.map((g) => (
              <button key={g} className="provider row" onClick={() => setEditing(g)}>
                <span>{g}</span>
              </button>
            ))}
            {!about.guides.some((g) => g.startsWith(inFolder(cwd, ""))) && (
              <div className="buttons">
                <button onClick={() => setEditing(guide)}>이 폴더의 AGENTS.md 만들기</button>
              </div>
            )}
          </section>
        )}
        {above && (above.own || above.sources.length > 0) && (
          <section aria-label="위 폴더에서 물려받는 것">
            <h3>위 폴더에서 물려받는 것</h3>
            <p className="hint">위에 있는 폴더의 .pi에 든 스킬, 프롬프트, 확장도 여기서 쓸 수 있습니다. 이름이 같으면 가까운 폴더의 것을 씁니다.</p>
            {above.sources.map((s) => (
              <div key={s.dir} className="provider">
                <span>
                  {s.dir}
                  <small>{s.trusted ? s.names.join(", ") || "여기에 더할 것이 없습니다" : "믿는다고 하지 않은 폴더라 쓰지 않습니다"}</small>
                </span>
                {!s.trusted && <button onClick={() => void attempt(bridge.setTrust(host, s.dir, true))}>이 폴더 믿기</button>}
              </div>
            ))}
            <label className="check">
              <input type="checkbox" checked={!above.own} onChange={(e) => void attempt(bridge.folderOwn(host, cwd, !e.target.checked))} />
              <span>물려받기</span>
            </label>
            {changed && <p className="hint">Pi를 다시 시작하면 바뀝니다 (대화 메뉴).</p>}
          </section>
        )}
      </div>
    </Modal>
  );
}

function Line({ text }: { text: string }) {
  return <span className={/^(\+\+\+|---)/.test(text) ? "" : text.startsWith("+") ? "added" : text.startsWith("-") ? "removed" : ""}>{text + "\n"}</span>;
}
