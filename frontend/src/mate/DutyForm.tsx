import { X } from "lucide-react";
import { useEffect, useState } from "react";
import type { SkillView } from "../../../agentkit/kit/extensions/skills/types";
import type { McpServerView } from "../../../agentkit/isolation/src/mcp-presets";
import type { DutyDraft } from "../../../agentkit/runner/src/view-types";
import type { Trigger } from "../../../agentkit/runner/src/types";
import { Problem } from "../agent/parts";
import { FolderPicker } from "../FolderPicker";
import { describeGrant, PROFILES, TRIGGERS, WEEKDAYS } from "./labels";
import { ModelSelect } from "./ModelSelect";
import type { Mate } from "./useMate";

/** Makes a duty or changes one. */
export function DutyForm({ mate, start, onClose }: { mate: Mate; start: DutyDraft; onClose: () => void }) {
  const { call, run, busy, now } = mate;
  const [draft, setDraft] = useState(start);
  const [picking, setPicking] = useState(false);
  const [skills, setSkills] = useState<SkillView[]>([]);
  const [servers, setServers] = useState<McpServerView[]>([]);
  useEffect(() => {
    call<SkillView[]>("skillsList").then(setSkills, () => {});
    call<McpServerView[]>("mcpList").then(setServers, () => {});
  }, [call]);
  const set = (part: Partial<DutyDraft>) => setDraft((d) => ({ ...d, ...part }));
  const toggle = (list: string[], name: string) => (list.includes(name) ? list.filter((n) => n !== name) : [...list, name]);
  const number = (value: number | undefined, change: (n: number | undefined) => void, more: { label: string; placeholder?: string; min?: number; step?: number }) => (
    <label>
      {more.label}
      <input type="number" inputMode="decimal" min={more.min} step={more.step ?? "any"} placeholder={more.placeholder} value={value ?? ""} onChange={(e) => change(e.target.value === "" ? undefined : Number(e.target.value))} />
    </label>
  );
  return (
    <form
      className="page"
      onSubmit={(e) => {
        e.preventDefault();
        void run(() => call("saveDuty", draft)).then((ok) => ok && onClose());
      }}
    >
      <label>
        이름
        <input value={draft.name} onChange={(e) => set({ name: e.target.value })} />
      </label>
      <label>
        폴더
        <span className="pair">
          <input value={draft.cwd} autoCapitalize="off" onChange={(e) => set({ cwd: e.target.value })} />
          <button type="button" onClick={() => setPicking(true)}>
            고르기
          </button>
        </span>
      </label>
      <label>
        할 일
        <textarea rows={6} placeholder="무엇을 살펴보고 무엇을 알려 줄지 적습니다" value={draft.prompt} onChange={(e) => set({ prompt: e.target.value })} />
      </label>
      <section>
        <h3>어디까지 하나</h3>
        {(Object.keys(PROFILES) as Array<DutyDraft["profile"]>).map((p) => (
          <label key={p} className="check">
            <input type="radio" name="profile" checked={draft.profile === p} onChange={() => set({ profile: p })} />
            <span>
              <b>{PROFILES[p][0]}</b> {PROFILES[p][1]}
            </span>
          </label>
        ))}
        <p className="hint">명령은 읽기만 하는 것만 됩니다. 다른 명령이 필요하면 막아 두고 대화에서 허용할지 묻습니다.</p>
        {!!draft.grants?.length && (
          <div className="buttons">
            {draft.grants.map((g) => (
              <button key={g} type="button" title="허용을 거둡니다" onClick={() => set({ grants: draft.grants!.filter((o) => o !== g) })}>
                {describeGrant(g)} 허용함 <X />
              </button>
            ))}
          </div>
        )}
      </section>
      <When trigger={draft.trigger} onChange={(trigger) => set({ trigger })} number={number} />
      <details>
        <summary>스킬, 바깥 도구, 모델과 상한</summary>
        <section>
          <label className="check">
            <input type="checkbox" checked={!draft.skills} onChange={(e) => set({ skills: e.target.checked ? undefined : skills.map((s) => s.name) })} />
            <span>스킬을 모두 쓰기</span>
          </label>
          {draft.skills &&
            skills.map((s) => (
              <label key={s.name} className="check">
                <input type="checkbox" checked={draft.skills!.includes(s.name)} onChange={() => set({ skills: toggle(draft.skills!, s.name) })} />
                <span>{s.name}</span>
              </label>
            ))}
          {servers.map((s) => (
            <label key={s.name} className="check">
              <input type="checkbox" checked={!!draft.mcpServers?.includes(s.name)} onChange={() => set({ mcpServers: toggle(draft.mcpServers ?? [], s.name) })} />
              <span>
                {s.name} 쓰기{!s.enabled && " (꺼져 있음)"}
              </span>
            </label>
          ))}
          <ModelSelect host={mate.host} label="모델" otherwise={`Mate 설정대로 (${now.config.model || "Pi의 기본 모델"})`} value={draft.model ?? ""} onChange={(model) => set({ model: model || undefined })} />
          {number(draft.timeoutSec, (timeoutSec) => set({ timeoutSec }), { label: "시간 제한 (초)", placeholder: "300", min: 30 })}
          {number(draft.maxCostUsd, (maxCostUsd) => set({ maxCostUsd }), { label: "한 번의 비용 상한 (달러, 비우면 설정대로)", placeholder: String(now.config.maxCostUsd), min: 0 })}
        </section>
      </details>
      <Problem text={mate.problem} />
      <div className="actions">
        <button type="button" onClick={onClose}>
          닫기
        </button>
        <button className="primary" disabled={busy || !draft.name.trim() || !draft.cwd.trim() || !draft.prompt.trim()}>
          저장
        </button>
      </div>
      {picking && <FolderPicker host={mate.host} onPick={(cwd) => (set({ cwd }), setPicking(false))} onCancel={() => setPicking(false)} />}
    </form>
  );
}

type NumberField = (value: number | undefined, change: (n: number | undefined) => void, more: { label: string; placeholder?: string; min?: number }) => React.ReactNode;

function When({ trigger: t, onChange, number }: { trigger: Trigger; onChange: (t: Trigger) => void; number: NumberField }) {
  const days = t.kind === "daily" || t.kind === "interval" ? (t.weekdays?.length ? t.weekdays : [0, 1, 2, 3, 4, 5, 6]) : [];
  return (
    <section>
      <h3>언제 하나</h3>
      <select aria-label="언제" value={t.kind} onChange={(e) => onChange(TRIGGERS[e.target.value as Trigger["kind"]].start)}>
        {Object.entries(TRIGGERS).map(([kind, { label }]) => (
          <option key={kind} value={kind}>
            {label}
          </option>
        ))}
      </select>
      <p className="hint">{TRIGGERS[t.kind].hint}</p>
      {t.kind === "daily" && (
        <label>
          시각
          <input type="time" required value={t.time} onChange={(e) => onChange({ ...t, time: e.target.value })} />
        </label>
      )}
      {t.kind === "interval" && (
        <>
          {number(t.minutes, (minutes) => onChange({ ...t, minutes: minutes ?? 15 }), { label: "몇 분마다 (15분부터)", min: 15 })}
          <label className="check">
            <input type="checkbox" checked={!!t.from} onChange={(e) => onChange({ kind: "interval", minutes: t.minutes, weekdays: t.weekdays, ...(e.target.checked ? { from: "08:00", to: "20:00" } : {}) })} />
            <span>시간대 정하기</span>
          </label>
          {t.from && (
            <span className="pair">
              <input type="time" aria-label="부터" required value={t.from} onChange={(e) => onChange({ ...t, from: e.target.value })} />
              <input type="time" aria-label="까지" required value={t.to} onChange={(e) => onChange({ ...t, to: e.target.value })} />
            </span>
          )}
        </>
      )}
      {(t.kind === "daily" || t.kind === "interval") && (
        <div className="buttons days" role="group" aria-label="요일">
          {WEEKDAYS.map((name, day) => (
            <button key={day} type="button" aria-pressed={days.includes(day)} onClick={() => onChange({ ...t, weekdays: (days.includes(day) ? days.filter((d) => d !== day) : [...days, day]).sort() })}>
              {name}
            </button>
          ))}
        </div>
      )}
      {t.kind === "poll" && (
        <>
          <label>
            명령
            <input value={t.command} autoCapitalize="off" spellCheck={false} onChange={(e) => onChange({ ...t, command: e.target.value })} />
          </label>
          {number(t.minutes, (minutes) => onChange({ ...t, minutes: minutes ?? 15 }), { label: "몇 분마다 볼지", min: 15 })}
        </>
      )}
      {t.kind === "files" && number(t.quietSeconds, (quietSeconds) => onChange({ ...t, quietSeconds }), { label: "저장이 몇 초 없으면", min: 10 })}
      {(t.kind === "git" || t.kind === "files" || t.kind === "session") &&
        number(t.cooldownMinutes, (cooldownMinutes) => onChange({ ...t, cooldownMinutes }), { label: "한 번 하면 몇 분은 쉴지", min: 5 })}
    </section>
  );
}
