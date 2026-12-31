import { useEffect, useMemo, useRef, useState } from "react";
import { Sure } from "../agent/parts";
import { send, type PruneRemove } from "../bridge";
import { Modal } from "../dialogs";
import { message } from "../text";
import { flatten, layoutTree, userText, type Entry, type TreeNode } from "./tree";

interface Data {
  entries: Entry[];
  leafId: string | null;
}

/** Pi can't write a long conversation as a tree: it is asked for the list. */
async function read(host: string, session: string): Promise<Data> {
  try {
    return (await send(host, session, { type: "get_entries" })) as Data;
  } catch (e) {
    // An older Pi has no such command.
    const old = (await send(host, session, { type: "get_tree" }).catch(() => Promise.reject(e))) as { tree: TreeNode[]; leafId: string | null };
    return { entries: flatten(old.tree), leafId: old.leafId };
  }
}

/** The conversation's branches: to go on from an earlier place, here or in a new conversation, and to take parts away. */
export function TreePanel(props: {
  host: string;
  session: string;
  /** Pi can't leave its place while it works */
  busy: boolean;
  /** The Pi running has the command to move with; one from an older app hasn't */
  canMove: boolean;
  /** The question to begin with, by when it was sent */
  at?: number;
  /** Takes a part away */
  onPrune: (remove: PruneRemove) => Promise<void>;
  /** text is the question to write anew, "" for none */
  onDone: (text: string) => void;
  onClose: () => void;
}) {
  const { host, session, at } = props;
  const [data, setData] = useState<Data>();
  const [chosen, setChosen] = useState("");
  const [summarize, setSummarize] = useState(false);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState("");
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    read(host, session).then(setData, (e) => setProblem(message(e)));
  }, [host, session]);
  const rows = useMemo(() => (data ? layoutTree(data.entries, data.leafId) : []), [data]);
  const row = rows.find((r) => r.id === chosen);
  const branched = rows.some((r) => !r.active);
  useEffect(() => {
    const asked = at !== undefined && rows.filter((r) => r.kind === "user" && r.at === at);
    if (asked && asked.length > 0) setChosen((asked.find((r) => r.active) ?? asked[0]!).id);
    // Shown at the question, or where the conversation is now
    requestAnimationFrame(() => (list.current?.querySelector(".at") ?? list.current?.querySelector(".here"))?.scrollIntoView({ block: "center" }));
  }, [rows, at]);

  const run = async (work: () => Promise<void>) => {
    setWorking(true);
    setProblem("");
    try {
      await work();
    } catch (e) {
      setProblem(message(e));
      setWorking(false);
    }
  };
  const move = (command: { type: string } & Record<string, unknown>) =>
    run(async () => {
      const result = (await send(host, session, command)) as { cancelled?: boolean } | undefined;
      if (result?.cancelled) throw new Error("확장이 막았습니다");
      props.onDone(row?.kind === "user" ? userText(data!.entries, row.id) : "");
    });
  const prune = (remove: PruneRemove) =>
    run(async () => {
      await props.onPrune(remove);
      props.onDone(remove.kind === "from" && row?.active ? userText(data!.entries, row.id) : "");
    });
  const off = props.busy || working;

  return (
    <Modal label="대화의 갈래" className="tall wide-box" onClose={props.onClose}>
      <h2>대화의 갈래</h2>
      {problem && <p className="problem">{problem}</p>}
      <div className="rows" ref={list}>
        {rows.map((r) => (
          <button
            key={r.id}
            className={`branch by-${r.kind}${r.active ? " active" : ""}${r.here ? " here" : ""}${r.id === chosen ? " at" : ""}`}
            style={{ paddingLeft: 10 + Math.min(r.depth, 12) * 16 }}
            aria-pressed={r.id === chosen}
            onClick={() => setChosen(r.id)}
          >
            {r.label && <mark>{r.label}</mark>} {r.text}
            {r.here && <small>지금 여기</small>}
          </button>
        ))}
        {data && rows.length === 0 && <p className="hint">아직 대화가 없습니다.</p>}
        {!data && !problem && <p className="hint">불러오는 중…</p>}
      </div>
      {props.busy && <p className="hint">작업이 끝난 뒤에 옮기거나 지울 수 있습니다.</p>}
      {(row?.kind === "user" || branched) && (
        <div className="prune" role="group" aria-label="지우기">
          <div className="buttons" key={chosen}>
            {row?.kind === "user" && (
              <>
                <Sure label="이 질문과 답만 지우기" sure="질문과 답 지우기" disabled={off} onSure={() => void prune({ kind: "turn", entryId: chosen })} />
                <Sure
                  label={row.active ? "이 질문부터 모두 지우고 다시 묻기" : "이 갈래를 이 질문부터 지우기"}
                  sure="여기부터 모두 지우기"
                  disabled={off}
                  onSure={() => void prune({ kind: "from", entryId: chosen })}
                />
              </>
            )}
            {branched && <Sure label="다른 갈래 모두 지우기" sure="지금 대화만 남기기" disabled={off} onSure={() => void prune({ kind: "others" })} />}
          </div>
          <p className="hint">지우기 전의 대화는 휴지통에 남습니다. Pi가 이미 고친 파일은 되돌리지 않습니다.</p>
        </div>
      )}
      {!props.busy && (
        <label className="check">
          <input type="checkbox" checked={summarize} onChange={(e) => setSummarize(e.target.checked)} />
          옮길 때 떠나는 갈래를 요약해 두기 (모델을 한 번 씁니다)
        </label>
      )}
      <div className="actions">
        <button onClick={props.onClose}>닫기</button>
        <button disabled={!row || row.kind !== "user" || off} onClick={() => void move({ type: "fork", entryId: chosen })}>
          여기서 새 대화로 나누기
        </button>
        <button
          className="primary"
          disabled={!row || !props.canMove || off}
          onClick={() => void move({ type: "prompt", message: `/desktop:tree ${JSON.stringify({ target: chosen, summarize })}` })}
        >
          {working ? "하는 중…" : row?.kind === "user" ? "이 질문부터 다시" : "여기로 돌아가기"}
        </button>
      </div>
    </Modal>
  );
}
