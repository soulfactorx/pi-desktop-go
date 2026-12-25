import { useEffect, useState } from "react";
import type { TunableItem } from "../../../agentkit/kit/src/tunables-core";
import { matches } from "../text";
import { Problem } from "./parts";
import { useAgent } from "./useAgent";

/** The numbers and prompts the agent goes by, or Mate. */
export function Numbers({ host, of }: { host: string; of?: "agent" | "mate" }) {
  const { call, run, problem, busy } = useAgent(host, of);
  const [items, setItems] = useState<TunableItem[]>();
  const [query, setQuery] = useState("");
  useEffect(() => void run(async () => setItems(await call<TunableItem[]>("tunablesList"))), [run, call]);
  const save = (id: string, value: string | number | null) =>
    void run(async () => {
      const changed = await call<TunableItem>("tunableSet", id, value);
      setItems((all) => all?.map((o) => (o.id === id ? changed : o)));
    });
  return (
    <div className="page">
      <p className="hint">그대로 두어도 됩니다. 바꾼 값은 다음에 쓸 때부터 듣고, 언제든 처음 값으로 되돌릴 수 있습니다.</p>
      <Problem text={problem} />
      {!items && busy && <p className="hint">읽는 중…</p>}
      {items && <input type="search" aria-label="수치 찾기" placeholder="찾기" value={query} onChange={(e) => setQuery(e.target.value)} />}
      {items
        ?.filter((t) => !t.locked && matches(query, [t.group, t.label, t.purpose]))
        .map((t) => <Tunable key={`${t.id}${t.value}`} item={t} busy={busy} onSave={(value) => save(t.id, value)} />)}
    </div>
  );
}

function Tunable({ item, busy, onSave }: { item: TunableItem; busy: boolean; onSave: (value: string | number | null) => void }) {
  const [text, setText] = useState(String(item.value));
  return (
    <details>
      <summary>
        {item.group} · {item.label}
        {item.overridden && " (바꿈)"}
      </summary>
      <p className="hint">{item.purpose}</p>
      {item.problem && <p className="problem">{item.problem}</p>}
      {item.kind === "number" ? (
        <input type="number" aria-label={item.label} step="any" min={item.min} max={item.max} value={text} onChange={(e) => setText(e.target.value)} />
      ) : (
        <textarea aria-label={item.label} rows={8} value={text} onChange={(e) => setText(e.target.value)} />
      )}
      <div className="actions">
        {item.overridden && (
          <button disabled={busy} onClick={() => onSave(null)}>
            처음 값으로
          </button>
        )}
        <button className="primary" disabled={busy || text === String(item.value)} onClick={() => onSave(item.kind === "number" ? Number(text) : text)}>
          저장
        </button>
      </div>
    </details>
  );
}
