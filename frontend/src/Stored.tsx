import { useCallback, useEffect, useState } from "react";
import * as bridge from "./bridge";
import type { StoredSession, TrashedSession } from "./bridge";
import { Sure } from "./agent/parts";
import { Modal } from "./dialogs";
import { folderName, message, timeAgo } from "./text";

export const titleOf = (s: Pick<StoredSession, "name" | "firstMessage">) => s.name || (s.firstMessage === "(no messages)" ? "빈 대화" : s.firstMessage);

/** What can be done with a saved conversation that is not open. */
export function Stored(props: { host: string; session: StoredSession; onOpen: () => void; onMove: () => void; onDone: () => void; onClose: () => void }) {
  const s = props.session;
  const [name, setName] = useState(s.name ?? "");
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const change = async (what: bridge.StoredChange["what"], more?: { name: string }) => {
    setBusy(true);
    try {
      await bridge.changeStored(props.host, { what, path: s.path, ...more });
      props.onDone();
    } catch (e) {
      setProblem(message(e));
      setBusy(false);
    }
  };
  return (
    <Modal label="지난 대화 관리" onClose={props.onClose}>
      <h2>{titleOf(s)}</h2>
      <p className="hint said">
        {s.cwd}
        {"\n"}
        {timeAgo(s.modified)}, 메시지 {s.messageCount}개
      </p>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void change("name", { name });
        }}
      >
        <label>
          이름
          <input value={name} placeholder="첫 질문을 이름으로" onChange={(e) => setName(e.target.value)} />
        </label>
        <div className="buttons">
          <button disabled={busy || name.trim() === (s.name ?? "")}>이름 바꾸기</button>
        </div>
      </form>
      {problem && <p className="problem">{problem}</p>}
      <div className="buttons">
        <button disabled={busy} onClick={props.onMove}>
          다른 컴퓨터로 옮기기
        </button>
        <button disabled={busy} title="목록에서만 숨깁니다. 터미널의 Pi에는 그대로 보입니다" onClick={() => void change(s.archived ? "unarchive" : "archive")}>
          {s.archived ? "보관에서 꺼내기" : "보관하기"}
        </button>
        <button disabled={busy} onClick={() => void change("trash")}>
          휴지통으로 옮기기
        </button>
      </div>
      <div className="actions">
        <button onClick={props.onClose}>닫기</button>
        <button className="primary" disabled={busy || s.cwdMissing} onClick={props.onOpen}>
          열기
        </button>
      </div>
    </Modal>
  );
}

/** The conversations that were thrown away. */
export function Trash(props: { host: string; onChanged: () => void; onClose: () => void }) {
  const { host, onChanged } = props;
  const [list, setList] = useState<TrashedSession[]>();
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => bridge.trash(host).then(setList, (e) => setProblem(message(e))), [host]);
  useEffect(() => void load(), [load]);
  const change = async (what: "restore" | "erase", id?: string) => {
    setBusy(true);
    setProblem("");
    await bridge.changeStored(host, { what, id }).catch((e) => setProblem(message(e)));
    await load();
    setBusy(false);
    onChanged();
  };
  return (
    <Modal label="휴지통" className="tall" onClose={props.onClose}>
      <h2>휴지통</h2>
      {problem && <p className="problem">{problem}</p>}
      <div className="page">
        {list?.map((s) => (
          <div key={s.id} className="provider">
            <span>
              {titleOf(s)}
              <small>
                {folderName(s.cwd)} · {timeAgo(s.deletedAt)} 지움
              </small>
            </span>
            <span className="buttons">
              <button disabled={busy} onClick={() => void change("restore", s.id)}>
                되살리기
              </button>
              <Sure label="지우기" sure="아주 지우기" disabled={busy} onSure={() => void change("erase", s.id)} />
            </span>
          </div>
        ))}
        {list?.length === 0 && <p className="hint">비어 있습니다.</p>}
      </div>
      <div className="actions">
        {!!list?.length && <Sure label="모두 비우기" sure={`${list.length}개 아주 지우기`} disabled={busy} onSure={() => void change("erase")} />}
        <button className="primary" onClick={props.onClose}>
          닫기
        </button>
      </div>
    </Modal>
  );
}
