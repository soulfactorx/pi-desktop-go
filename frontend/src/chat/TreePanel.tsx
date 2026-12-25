import { useEffect, useState } from "react";
import { send } from "../bridge";
import { Modal } from "../dialogs";
import { message } from "../text";
import { layoutTree, userText, type TreeNode } from "./tree";

/** The conversation's branches: to go on from an earlier place, here or in a new conversation. */
export function TreePanel(props: {
  host: string;
  session: string;
  /** Pi can't leave its place while it works */
  busy: boolean;
  /** The Pi running has the command to move with; one from an older app hasn't */
  canMove: boolean;
  /** text is the question to write anew, "" for none */
  onDone: (text: string) => void;
  onClose: () => void;
}) {
  const { host, session } = props;
  const [data, setData] = useState<{ tree: TreeNode[]; leafId: string | null }>();
  const [chosen, setChosen] = useState("");
  const [summarize, setSummarize] = useState(false);
  const [working, setWorking] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    send(host, session, { type: "get_tree" }).then((d) => setData(d as typeof data & object), (e) => setProblem(message(e)));
  }, [host, session]);
  const rows = data ? layoutTree(data.tree, data.leafId) : [];
  const row = rows.find((r) => r.id === chosen);

  const run = async (command: { type: string } & Record<string, unknown>) => {
    setWorking(true);
    try {
      const result = (await send(host, session, command)) as { cancelled?: boolean } | undefined;
      if (result?.cancelled) throw new Error("확장이 막았습니다");
      props.onDone(row?.kind === "user" ? userText(data!.tree, row.id) : "");
    } catch (e) {
      setProblem(message(e));
      setWorking(false);
    }
  };

  return (
    <Modal label="대화의 갈래" className="tall wide-box" onClose={props.onClose}>
      <h2>대화의 갈래</h2>
      {problem && <p className="problem">{problem}</p>}
      <div className="rows">
        {rows.map((r) => (
          <button
            key={r.id}
            className={`branch by-${r.kind}${r.active ? " active" : ""}${r.id === chosen ? " at" : ""}`}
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
      {props.busy ? (
        <p className="hint">작업이 끝난 뒤에 옮길 수 있습니다.</p>
      ) : (
        <label className="check">
          <input type="checkbox" checked={summarize} onChange={(e) => setSummarize(e.target.checked)} />
          옮길 때 떠나는 갈래를 요약해 두기 (모델을 한 번 씁니다)
        </label>
      )}
      <div className="actions">
        <button onClick={props.onClose}>닫기</button>
        <button disabled={!row || row.kind !== "user" || props.busy || working} onClick={() => void run({ type: "fork", entryId: chosen })}>
          여기서 새 대화로 나누기
        </button>
        <button
          className="primary"
          disabled={!row || !props.canMove || props.busy || working}
          onClick={() => void run({ type: "prompt", message: `/desktop:tree ${JSON.stringify({ target: chosen, summarize })}` })}
        >
          {working ? "옮기는 중…" : row?.kind === "user" ? "이 질문부터 다시" : "여기로 돌아가기"}
        </button>
      </div>
    </Modal>
  );
}
