import { useCallback, useEffect, useMemo, useState } from "react";
import type { BulkAction, EntryInput, KnowledgeEntry, MemoryType, ReviewItem } from "../../../agentkit/kit/extensions/memory/types";
import { Problem, Sure } from "./parts";
import { useAgent } from "./useAgent";

const TYPES: Record<MemoryType, string> = { user: "사용자", requirement: "요구사항", lesson: "교훈", reference: "참고" };
const REVIEW: Record<ReviewItem["kind"], string> = { duplicate: "중복 의심", stale: "안 쓰임", malformed: "형식", unverified: "확인 안 됨" };

/** What the agent knows, from conversations or written here. */
export function Knowledge({ host }: { host: string }) {
  const { call, run, problem, busy } = useAgent(host);
  const [entries, setEntries] = useState<KnowledgeEntry[]>();
  const [review, setReview] = useState<ReviewItem[]>();
  const [autoLearn, setAutoLearn] = useState<boolean>();
  const [query, setQuery] = useState("");
  const [type, setType] = useState<MemoryType | "">("");
  const [archived, setArchived] = useState(false);
  const [editing, setEditing] = useState<KnowledgeEntry | "new">();

  const load = useCallback(async () => {
    setEntries(await call<KnowledgeEntry[]>("kbList", true));
    setReview(await call<ReviewItem[]>("kbReview"));
  }, [call]);
  useEffect(() => void run(async () => (await load(), setAutoLearn(await call("getAutoLearn")))), [run, load, call]);

  const shown = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    return entries
      ?.filter((e) => (e.status === "archived") === archived && (!type || e.type === type))
      .filter((e) => {
        const text = `${e.title} ${e.tags.join(" ")} ${e.content}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
      .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated.localeCompare(a.updated));
  }, [entries, query, type, archived]);

  if (editing)
    return (
      <Entry
        entry={editing === "new" ? undefined : editing}
        problem={problem}
        busy={busy}
        onSave={async (input) => {
          if (await run(async () => (await call("kbSave", editing === "new" ? null : editing.id, input), await load()))) setEditing(undefined);
        }}
        onDo={async (action) => {
          if (editing !== "new" && (await run(async () => (await call("kbBulk", [editing.id], action), await load())))) setEditing(undefined);
        }}
        onClose={() => setEditing(undefined)}
      />
    );
  const settle = (work: () => Promise<unknown>) => void run(async () => (await work(), await load()));
  return (
    <div className="page">
      <p className="hint">고정한 것은 늘, 나머지는 요청과 관련된 것만 Agent가 읽습니다.</p>
      <label className="check">
        <input
          type="checkbox"
          checked={autoLearn ?? true}
          disabled={autoLearn === undefined}
          onChange={(e) => {
            const on = e.target.checked;
            setAutoLearn(on);
            void run(() => call("setAutoLearn", on)).then((ok) => ok || setAutoLearn(!on));
          }}
        />
        <span>대화가 끝날 때마다 남길 것을 스스로 찾기 (모델을 한 번 더 부릅니다)</span>
      </label>
      <Problem text={problem} />
      {!!review?.length && (
        <details>
          <summary>점검할 것 {review.length}개</summary>
          {review.map((r) => (
            <div key={`${r.kind} ${r.id} ${r.pairId}`} className="provider">
              <span>
                <b>{r.title}</b>
                <small>
                  {REVIEW[r.kind]}: {r.reason}
                </small>
              </span>
              <span className="buttons">
                {r.pairId && (
                  <button disabled={busy} onClick={() => settle(() => call("kbMerge", r.id, [r.pairId]))}>
                    합치기
                  </button>
                )}
                <button disabled={busy} onClick={() => settle(() => call("kbReviewed", r.id))}>
                  그대로 두기
                </button>
                <button disabled={busy} onClick={() => settle(() => call("kbBulk", [r.id], "archive"))}>
                  보관
                </button>
              </span>
            </div>
          ))}
        </details>
      )}
      <div className="pair">
        <input aria-label="지식 찾기" placeholder="찾기" value={query} onChange={(e) => setQuery(e.target.value)} />
        <select aria-label="종류" value={type} onChange={(e) => setType(e.target.value as MemoryType | "")}>
          <option value="">모든 종류</option>
          {Object.entries(TYPES).map(([t, label]) => (
            <option key={t} value={t}>
              {label}
            </option>
          ))}
        </select>
        <button className="primary" onClick={() => setEditing("new")}>
          쓰기
        </button>
      </div>
      <label className="check">
        <input type="checkbox" checked={archived} onChange={(e) => setArchived(e.target.checked)} />
        <span>보관한 것 보기</span>
      </label>
      {!shown && !problem && <p className="hint">읽는 중…</p>}
      {shown?.length === 0 && <p className="hint">{entries?.length ? "맞는 것이 없습니다." : "아직 아는 것이 없습니다. 대화에서 “기억해 줘”라고 하거나 여기에 쓰세요."}</p>}
      {shown?.map((e) => (
        <button key={e.id} className="provider row" onClick={() => setEditing(e)}>
          <span>
            <b>{e.title}</b>
            <small>{[e.pinned && "고정", TYPES[e.type], e.unverified && "확인 안 됨", ...e.tags.map((t) => `#${t}`)].filter(Boolean).join(" · ")}</small>
          </span>
        </button>
      ))}
    </div>
  );
}

function Entry(props: { entry?: KnowledgeEntry; problem: string; busy: boolean; onSave: (input: EntryInput) => void; onDo: (action: BulkAction) => void; onClose: () => void }) {
  const { entry, busy } = props;
  const [type, setType] = useState<MemoryType>(entry?.type ?? "user");
  const [title, setTitle] = useState(entry?.title ?? "");
  const [tags, setTags] = useState(entry?.tags.join(", ") ?? "");
  const [content, setContent] = useState(entry?.content ?? "");
  const [pinned, setPinned] = useState(entry?.pinned ?? false);
  return (
    <div className="page editor">
      <label>
        종류
        <select value={type} onChange={(e) => setType(e.target.value as MemoryType)}>
          {Object.entries(TYPES).map(([t, label]) => (
            <option key={t} value={t}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        제목
        <input value={title} placeholder="한 줄로" onChange={(e) => setTitle(e.target.value)} />
      </label>
      <textarea aria-label="본문" value={content} onChange={(e) => setContent(e.target.value)} />
      <label>
        태그
        <input value={tags} placeholder="쉼표로 나눕니다" onChange={(e) => setTags(e.target.value)} />
      </label>
      <label className="check">
        <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} />
        <span>고정: 어떤 대화에서든 읽게 하기</span>
      </label>
      <Problem text={props.problem} />
      <div className="actions">
        {entry && <Sure label="지우기" sure="정말 지우기" disabled={busy} onSure={() => props.onDo("delete")} />}
        {entry && (
          <button disabled={busy} onClick={() => props.onDo(entry.status === "archived" ? "activate" : "archive")}>
            {entry.status === "archived" ? "보관에서 꺼내기" : "보관"}
          </button>
        )}
        <button onClick={props.onClose}>닫기</button>
        <button
          className="primary"
          disabled={busy || !title.trim() || !content.trim()}
          onClick={() => props.onSave({ type, title, content, pinned, tags: tags.split(",").map((t) => t.trim()).filter(Boolean) })}
        >
          저장
        </button>
      </div>
    </div>
  );
}
