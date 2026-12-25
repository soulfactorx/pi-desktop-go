import { useEffect, useRef, useState } from "react";
import type { SessionBundleSummary, SessionExportPlan, SessionImportResult, TransferFileStats } from "../../agentkit/host-agent/src/transfer-types";
import * as bridge from "./bridge";
import type { Space } from "./bridge";
import { Modal } from "./dialogs";
import { message } from "./text";

const size = (bytes: number) => (bytes < 1 << 20 ? `${Math.max(1, Math.round(bytes / 1024))}KB` : `${(bytes / (1 << 20)).toFixed(1)}MB`);
/** Whose whole history is small enough to take along unasked */
const SMALL = 50 << 20;

/** Makes a file of a conversation and its folder, for another computer. */
export function MoveOut({ host, path, onClose }: { host: string; path: string; onClose: () => void }) {
  const [plan, setPlan] = useState<SessionExportPlan>();
  const [content, setContent] = useState<"all" | "text" | "none">("all");
  const [fullHistory, setFullHistory] = useState(false);
  const [password, setPassword] = useState("");
  const [doing, setDoing] = useState("살펴보는 중…");
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState<{ where: string; size: number; summary: SessionBundleSummary }>();
  useEffect(() => {
    bridge
      .movePlan(host, path)
      .then((p) => {
        setPlan(p);
        if (p.project.kind === "git") setFullHistory(!p.project.hasRemotes || p.project.historyBytes < SMALL);
        if (p.project.kind === "files" && p.project.binaryCount > 0) setContent("text");
        if (p.project.kind === "none") setContent("none");
      })
      .catch((e) => setProblem(message(e)))
      .finally(() => setDoing(""));
  }, [host, path]);

  const make = async () => {
    setProblem("");
    setDoing("파일을 만드는 중…");
    try {
      const made = await bridge.movePack(host, { path, content, fullHistory, password });
      const where = await bridge.moveOut(host, made, (part) => setDoing(`받는 중… ${Math.round(part * 100)}%`));
      setDone({ where, size: made.size, summary: made.summary });
    } catch (e) {
      setProblem(message(e));
    }
    setDoing("");
  };
  const p = plan?.project;
  const choice = (value: typeof content, label: string) => (
    <label className="check">
      <input type="radio" name="content" checked={content === value} onChange={() => setContent(value)} />
      <span>{label}</span>
    </label>
  );
  return (
    <Modal label="다른 컴퓨터로 옮기기" className="move" onClose={() => doing || onClose()}>
      <h2>다른 컴퓨터로 옮기기</h2>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {done ? (
        <>
          <p role="status">
            <b>{done.where}</b>에 저장했습니다 ({size(done.size)}).
          </p>
          <p className="hint">
            이 파일을 다른 컴퓨터로 옮긴 뒤, 그곳의 Pi Desktop에서 목록 아래의 “옮겨 온 대화 열기”를 누르세요. 여기의 대화는 그대로 남습니다.
            {done.summary.encrypted && " 비밀번호는 파일과 다른 길로 알려 주세요."}
          </p>
          <Skipped list={done.summary.skipped} />
        </>
      ) : (
        p && (
          <>
            <p className="hint">대화와 작업 폴더의 상태를 파일 하나에 담습니다. 로그인 정보는 담지 않습니다.</p>
            {p.kind === "git" && (
              <>
                <p>
                  git {p.branch ?? p.head.slice(0, 8)} · 올리지 않은 커밋 {p.unpushed}개 · 커밋하지 않은 변경 {p.changed}개 · 새 파일 {p.untracked.count}개
                </p>
                {choice("all", "커밋, 변경, 새 파일도 담기")}
                {content === "all" && (
                  <label className="check">
                    <input type="checkbox" checked={fullHistory || !p.hasRemotes} disabled={!p.hasRemotes} onChange={(e) => setFullHistory(e.target.checked)} />
                    <span>저장소 전체 담기 (약 {size(p.historyBytes)}). 받는 컴퓨터가 원격 저장소에 닿지 못하면 켜세요</span>
                  </label>
                )}
              </>
            )}
            {p.kind === "files" && (
              <>
                {choice("text", `글 파일만 담기 (${p.textCount}개, ${size(p.textBytes)})`)}
                {choice("all", `모든 파일 담기 (${p.count}개, ${size(p.bytes)})`)}
                <Largest stats={p} />
                {p.truncated && <p className="problem">파일이 너무 많아 앞의 5,000개만 담깁니다.</p>}
              </>
            )}
            {p.kind === "none" ? <p>작업 폴더가 없어 대화만 담습니다.</p> : choice("none", "대화만 담기")}
            {p.kind !== "none" && content !== "none" && <Skipped list={p.skipped} />}
            <label>
              비밀번호 (메일이나 메신저로 보낸다면 거세요)
              <input type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />
            </label>
          </>
        )
      )}
      {doing && <p className="hint">{doing}</p>}
      <div className="actions">
        <button disabled={!!doing} onClick={onClose}>
          {done ? "닫기" : "취소"}
        </button>
        {!done && (
          <button className="primary" disabled={!plan || !!doing} onClick={() => void make()}>
            파일 만들기
          </button>
        )}
      </div>
    </Modal>
  );
}

function Skipped({ list }: { list: string[] }) {
  if (list.length === 0) return null;
  return (
    <details>
      <summary>담지 않는 파일 {list.length}개</summary>
      <ul>
        {list.slice(0, 50).map((s) => (
          <li key={s}>{s}</li>
        ))}
        {list.length > 50 && <li>그 밖에 {list.length - 50}개</li>}
      </ul>
    </details>
  );
}

function Largest({ stats }: { stats: TransferFileStats }) {
  if (stats.largest.length === 0) return null;
  return (
    <details>
      <summary>큰 파일</summary>
      <ul>
        {stats.largest.map((f) => (
          <li key={f.path}>
            {f.path} ({size(f.size)})
          </li>
        ))}
      </ul>
    </details>
  );
}

function whatOf(p: SessionBundleSummary["project"]): string {
  if (p.kind === "none") return "대화만";
  if (p.kind === "files") return `파일 ${p.files}개`;
  return [`git ${p.branch ?? p.head.slice(0, 8)}`, p.full ? "저장소 전체" : p.remote && `${p.remote}에서 받음`, p.patch && "커밋하지 않은 변경", p.untracked > 0 && `새 파일 ${p.untracked}개`].filter(Boolean).join(" · ");
}

/** Opens a file that MoveOut made on another computer. */
export function MoveIn(props: { host: string; space: Space; file: File; onOpen: (cwd: string, sessionFile: string) => void; onClose: () => void }) {
  const { host, space, file } = props;
  const [id, setId] = useState("");
  const [look, setLook] = useState<bridge.MoveLook>();
  const [password, setPassword] = useState("");
  const [to, setTo] = useState("");
  const [doing, setDoing] = useState("읽는 중…");
  const [problem, setProblem] = useState("");
  const [result, setResult] = useState<SessionImportResult>();
  const begun = useRef(false);

  const attempt = async (what: string, work: () => Promise<void>) => {
    setProblem("");
    setDoing(what);
    try {
      await work();
    } catch (e) {
      setProblem(message(e));
    }
    setDoing("");
  };
  const lookInto = async (which: string) => {
    const found = await bridge.moveLook(host, { id: which, password });
    setLook(found);
    if (found.suggested) setTo(found.suggested);
    if (found.wrong) throw new Error("비밀번호가 맞지 않습니다");
  };
  useEffect(() => {
    if (begun.current) return;
    begun.current = true;
    void attempt("읽는 중…", async () => {
      const sent = await bridge.moveIn(host, file, (part) => setDoing(`보내는 중… ${Math.round(part * 100)}%`));
      setId(sent);
      await lookInto(sent);
    });
    // Once, for the file it was opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const close = () => {
    if (doing) return;
    if (id && !result) void bridge.moveDrop(host, id).catch(() => {});
    props.onClose();
  };
  const summary = look?.summary;
  return (
    <Modal label="옮겨 온 대화 열기" className="move" onClose={close}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (result) return props.onOpen(result.cwd, result.sessionFile);
          if (!summary) return void attempt("여는 중…", () => lookInto(id));
          void attempt("푸는 중…", async () => setResult(await bridge.moveUnpack(host, { id, password, to: to.trim(), space })));
        }}
      >
        <h2>옮겨 온 대화 열기</h2>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        {look?.locked && (
          <label>
            {file.name}의 비밀번호
            <input type="password" autoComplete="off" autoFocus value={password} onChange={(e) => setPassword(e.target.value)} />
          </label>
        )}
        {summary && !result && (
          <>
            <p>
              <b>{summary.name ?? summary.folderName}</b>
            </p>
            <p className="hint">
              {new Date(summary.createdAt).toLocaleString("ko-KR")}, {summary.sourceCwd}에서. {whatOf(summary.project)}
            </p>
            <Skipped list={summary.skipped} />
            <label>
              받을 폴더 ({summary.project.kind === "git" ? "새 폴더, 또는 같은 저장소의 폴더" : "새 폴더"})
              <input value={to} spellCheck={false} autoCapitalize="off" onChange={(e) => setTo(e.target.value)} />
            </label>
            <p className="hint">아는 사람이 보낸 파일만 여세요. 대화와 폴더에 든 내용을 Pi가 읽고 따릅니다.</p>
          </>
        )}
        {result && (
          <>
            <p role="status">
              <b>{result.cwd}</b>에 풀었습니다.
            </p>
            {result.notes.length > 0 && (
              <ul>
                {result.notes.map((n) => (
                  <li key={n}>{n}</li>
                ))}
              </ul>
            )}
          </>
        )}
        {doing && <p className="hint">{doing}</p>}
        <div className="actions">
          <button type="button" disabled={!!doing} onClick={close}>
            {result ? "닫기" : "취소"}
          </button>
          {look && (
            <button className="primary" disabled={!!doing || (summary ? !to.trim() : !password)}>
              {result ? "대화 열기" : summary ? "풀기" : "열기"}
            </button>
          )}
        </div>
      </form>
    </Modal>
  );
}
