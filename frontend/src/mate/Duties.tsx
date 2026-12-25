import { useState } from "react";
import type { DutyDraft } from "../../../agentkit/runner/src/view-types";
import { Sure } from "../agent/parts";
import { folderName } from "../text";
import { DutyForm } from "./DutyForm";
import { at, describeTrigger, nextRun, ownDuties, PROFILES, STATUS, TEMPLATES } from "./labels";
import type { Mate } from "./useMate";

/** What Mate does by itself, and when. */
export function Duties({ mate }: { mate: Mate }) {
  const { now, call, run, busy } = mate;
  const [draft, setDraft] = useState<DutyDraft>();
  const duties = ownDuties(now.duties);
  const cwd = duties.at(-1)?.cwd ?? "";
  if (draft) return <DutyForm mate={mate} start={draft} onClose={() => setDraft(undefined)} />;
  return (
    <div className="page">
      <p className="hint">정한 때에 폴더를 살펴보고 결과를 인박스에 남깁니다. 앱을 닫아도 돌지만, 기기를 껐다 켜면 앱을 한 번 열어야 다시 돕니다.</p>
      {now.config.paused && (
        <div className="banner">
          <span>쉬는 중입니다. 정한 때가 되어도 돌지 않습니다.</span>
          <button onClick={() => void run(() => call("saveConfig", { paused: false }))}>다시 돌리기</button>
        </div>
      )}
      {duties.map((d) => (
        <div key={d.id} className="provider">
          <label className="check">
            <input type="checkbox" checked={d.enabled} disabled={busy} onChange={() => void run(() => call("saveDuty", { ...d, enabled: !d.enabled }))} />
            <span>
              <b>{d.name}</b>
              <small>
                {PROFILES[d.profile][0]} · {describeTrigger(d.trigger)} · {folderName(d.cwd)}
              </small>
              <small>
                {nextRun(d, Date.now(), now.config.paused)}
                {d.lastRunAt ? ` · 지난번 ${at(d.lastRunAt)}${d.lastStatus ? ` ${STATUS[d.lastStatus]}` : ""}` : ""}
              </small>
            </span>
          </label>
          <span className="buttons">
            <button disabled={busy || d.queued || d.running} onClick={() => void run(() => call("runNow", d.id))}>
              지금 실행
            </button>
            <button onClick={() => setDraft(d)}>고치기</button>
            <Sure label="지우기" sure="휴지통으로" disabled={busy} onSure={() => void run(() => call("deleteDuty", d.id))} />
          </span>
        </div>
      ))}
      {duties.length === 0 && (
        <section>
          <h3>이런 것으로 시작해 보세요</h3>
          <div className="buttons">
            {TEMPLATES.map((t) => (
              <button key={t.name} onClick={() => setDraft({ ...t, cwd })}>
                {t.name}
              </button>
            ))}
          </div>
        </section>
      )}
      <div className="actions">
        <button className="primary" onClick={() => setDraft({ name: "", enabled: true, cwd, prompt: "", profile: "propose", trigger: { kind: "manual" } })}>
          새 임무
        </button>
      </div>
    </div>
  );
}
