import { useEffect, useState } from "react";
import type { McpServerView } from "../../../agentkit/isolation/src/mcp-presets";
import type { TunableItem } from "../../../agentkit/kit/src/tunables-core";
import type { MateConfig } from "../../../agentkit/runner/src/types";
import { Sure } from "../agent/parts";
import { at, describeGrant } from "./labels";
import { ModelSelect } from "./ModelSelect";
import type { Mate } from "./useMate";

/** Mate's settings, its wastebasket, and the numbers and prompts it goes by. */
export function Settings({ mate }: { mate: Mate }) {
  const { call, run, busy, now } = mate;
  const { config } = now;
  const [servers, setServers] = useState<McpServerView[]>([]);
  const [tunables, setTunables] = useState<TunableItem[]>();
  useEffect(() => void call<McpServerView[]>("mcpList").then(setServers, () => {}), [call]);
  const save = (part: Partial<MateConfig>) => void run(() => call("saveConfig", part));
  const flip = (list: string[], name: string) => (list.includes(name) ? list.filter((n) => n !== name) : [...list, name]);
  return (
    <div className="page">
      <label className="check">
        <input type="checkbox" checked={config.paused} disabled={busy} onChange={() => save({ paused: !config.paused })} />
        <span>
          <b>쉬게 하기</b> 정한 때가 되어도 돌지 않습니다. “지금 실행”은 됩니다.
        </span>
      </label>
      <ModelSelect host={mate.host} label="모델" otherwise="Pi의 기본 모델" value={config.model} onChange={(model) => save({ model })} />
      <Amount label="하루에 스스로 돌 수 있는 횟수" value={config.dailyRunLimit} busy={busy} onSave={(dailyRunLimit) => save({ dailyRunLimit })} />
      <Amount label="한 번의 비용 상한 (달러, 0이면 없음)" value={config.maxCostUsd} busy={busy} onSave={(maxCostUsd) => save({ maxCostUsd })} />
      {servers.length > 0 && (
        <section>
          <h3>대화에서 쓸 바깥 도구</h3>
          {servers.map((s) => (
            <label key={s.name} className="check">
              <input type="checkbox" checked={config.chatMcpServers.includes(s.name)} disabled={busy} onChange={() => save({ chatMcpServers: flip(config.chatMcpServers, s.name) })} />
              <span>{s.name}</span>
            </label>
          ))}
        </section>
      )}
      {config.chatGrants.length > 0 && (
        <section>
          <h3>대화에서 허용한 것</h3>
          <div className="buttons">
            {config.chatGrants.map((g) => (
              <button key={g} title="허용을 거둡니다" disabled={busy} onClick={() => save({ chatGrants: flip(config.chatGrants, g) })}>
                {describeGrant(g)} ×
              </button>
            ))}
          </div>
        </section>
      )}
      {now.trash.length > 0 && (
        <details>
          <summary>휴지통 ({now.trash.length})</summary>
          {now.trash.map((t) => (
            <div key={t.id} className="provider">
              <span>
                <b>{t.title}</b>
                <small>{at(t.deletedAt)}에 지움</small>
              </span>
              <button disabled={busy} onClick={() => void run(() => call("restoreTrash", t.id))}>
                되살리기
              </button>
            </div>
          ))}
          <div className="actions">
            <Sure label="비우기" sure="모두 아주 지우기" disabled={busy} onSure={() => void run(() => call("emptyTrash"))} />
          </div>
        </details>
      )}
      <details onToggle={(e) => e.currentTarget.open && !tunables && void run(async () => setTunables(await call<TunableItem[]>("tunablesList")))}>
        <summary>세부 수치와 프롬프트</summary>
        {tunables
          ?.filter((t) => !t.locked)
          .map((t) => (
            <Tunable key={`${t.id}${t.value}`} item={t} busy={busy} onSave={(value) => void run(async () => {
              const changed = await call<TunableItem>("tunableSet", t.id, value);
              setTunables((all) => all?.map((o) => (o.id === t.id ? changed : o)));
            })} />
          ))}
      </details>
      <p className="hint">Mate의 데이터: {now.home}</p>
    </div>
  );
}

function Amount(props: { label: string; value: number; busy: boolean; onSave: (value: number) => void }) {
  const [text, setText] = useState(String(props.value));
  const value = Number(text);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        props.onSave(value);
      }}
    >
      <label>
        {props.label}
        <span className="pair">
          <input type="number" inputMode="decimal" min={0} step="any" value={text} onChange={(e) => setText(e.target.value)} />
          <button disabled={props.busy || text.trim() === "" || value === props.value || !(value >= 0)}>저장</button>
        </span>
      </label>
    </form>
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
