import { useEffect, useMemo, useRef, useState } from "react";
import { send } from "../bridge";
import { Modal } from "../dialogs";
import { message } from "../text";
import { groupModels, modelKey, noteModel, recentModels } from "./models";
import type { Model } from "./useInfo";

export function ModelPicker(props: {
  host: string;
  session: string;
  current?: Model;
  /** What to look for at first */
  query?: string;
  /** Has Pi look for new sign-ins first */
  reread: () => Promise<void>;
  onDone: () => void;
  onLogin: () => void;
  onClose: () => void;
}) {
  const { host, session } = props;
  const [models, setModels] = useState<Model[]>();
  const [query, setQuery] = useState(props.query ?? "");
  const [at, setAt] = useState(0);
  const [problem, setProblem] = useState("");
  /** Enter was pressed before the models came */
  const [early, setEarly] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const recent = useMemo(recentModels, []);

  useEffect(() => {
    const load = async () => {
      const r = (await send(host, session, { type: "get_available_models" })) as { models?: Model[] };
      setModels(r.models ?? []);
    };
    load()
      .then(props.reread)
      .then(load)
      .catch((e) => setProblem(message(e)));
    // Once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const groups = groupModels(models ?? [], query, recent);
  const rows = groups.flatMap((g) => g.models);
  const choose = async (m: Model) => {
    try {
      await send(host, session, { type: "set_model", provider: m.provider, modelId: m.id });
      noteModel(m);
      props.onDone();
    } catch (e) {
      setProblem(message(e));
    }
  };
  useEffect(() => {
    if (!early || !models) return;
    setEarly(false);
    if (rows[at]) void choose(rows[at]);
  });
  useEffect(() => void list.current?.querySelector(".at")?.scrollIntoView({ block: "nearest" }), [at]);

  let index = -1;
  return (
    <Modal label="모델 고르기" className="tall" onClose={props.onClose}>
      <input
        autoFocus
        type="search"
        aria-label="모델 찾기"
        placeholder="모델 찾기"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setEarly(false);
          setAt(0);
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return;
          const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0;
          if (step) {
            e.preventDefault();
            setAt((at + step + rows.length) % Math.max(1, rows.length));
          } else if (e.key === "Enter") {
            e.preventDefault();
            if (!models) setEarly(true);
            else if (rows[at]) void choose(rows[at]);
          }
        }}
      />
      {problem && <p className="problem">{problem}</p>}
      <div className="rows" ref={list}>
        {groups.map((g) => (
          <div key={g.label} role="group" aria-label={g.label}>
            <h3>{g.label}</h3>
            {g.models.map((m) => {
              const i = ++index;
              return (
                <button key={modelKey(m)} className={i === at ? "at" : ""} aria-current={props.current && modelKey(props.current) === modelKey(m)} onClick={() => void choose(m)}>
                  {m.name || m.id}
                  {m.name && m.name !== m.id && <small>{m.id}</small>}
                </button>
              );
            })}
          </div>
        ))}
        {!models && !problem && <p className="hint">불러오는 중…</p>}
        {models?.length === 0 && <p className="hint">쓸 수 있는 모델이 없습니다. 먼저 로그인하세요.</p>}
      </div>
      <div className="actions">
        <button onClick={props.onLogin}>로그인</button>
        <button onClick={props.onClose}>닫기</button>
      </div>
    </Modal>
  );
}
