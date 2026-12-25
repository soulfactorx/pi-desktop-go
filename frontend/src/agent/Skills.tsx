import { useCallback, useEffect, useState } from "react";
import type { SkillInput, SkillView } from "../../../agentkit/kit/extensions/skills/types";
import { Problem, Sure } from "./parts";
import { useAgent } from "./useAgent";

const NEW: SkillInput = { name: "", description: "", instructions: "", modelInvocation: true };

/** The agent's own skills or Mate's, apart from Pi's. */
export function Skills({ host, of }: { host: string; of?: "agent" | "mate" }) {
  const { call, run, problem, busy } = useAgent(host, of);
  const who = of === "mate" ? "Mate" : "Agent";
  const [skills, setSkills] = useState<SkillView[]>();
  const [draft, setDraft] = useState<SkillInput & { previous?: string }>();
  const load = useCallback(async () => setSkills(await call<SkillView[]>("skillsList")), [call]);
  useEffect(() => void run(load), [run, load]);

  if (draft) {
    const { previous, ...input } = draft;
    return (
      <div className="page editor">
        <label>
          이름
          <input value={draft.name} autoCapitalize="off" placeholder="weekly-report" onChange={(e) => setDraft({ ...draft, name: e.target.value.toLowerCase() })} />
        </label>
        <label>
          무엇을 하고 언제 쓰는지
          <input value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
        </label>
        <textarea aria-label="일하는 순서" placeholder="일하는 순서를 적습니다" value={draft.instructions} onChange={(e) => setDraft({ ...draft, instructions: e.target.value })} />
        <label className="check">
          <input type="checkbox" checked={draft.modelInvocation} onChange={(e) => setDraft({ ...draft, modelInvocation: e.target.checked })} />
          <span>{who}가 알아서 고를 수 있게 하기</span>
        </label>
        <Problem text={problem} />
        <div className="actions">
          <button onClick={() => setDraft(undefined)}>닫기</button>
          <button
            className="primary"
            disabled={busy || !draft.name.trim() || !draft.description.trim() || !draft.instructions.trim()}
            onClick={() => void run(async () => (await call("skillSave", previous ?? null, input), await load(), setDraft(undefined)))}
          >
            저장
          </button>
        </div>
      </div>
    );
  }
  return (
    <div className="page">
      <p className="hint">되풀이하는 일의 순서입니다. Pi의 스킬과는 따로 두고, 바꾼 것은 {of ? "다음 실행부터" : "새 대화부터"} 쓰입니다.{!of && " 대화에서 “스킬로 만들어 줘”라고 해도 됩니다."}</p>
      <Problem text={problem} />
      {!skills && !problem && <p className="hint">읽는 중…</p>}
      {skills?.length === 0 && <p className="hint">아직 스킬이 없습니다.</p>}
      {skills?.map((s) => (
        <div key={s.folder} className="provider">
          <span>
            <b>/skill:{s.name}</b>
            <small>{s.description}</small>
            {!s.modelInvocation && <small>부를 때만</small>}
          </span>
          <span className="buttons">
            <button onClick={() => setDraft({ previous: s.name, name: s.name, description: s.description, instructions: s.instructions, modelInvocation: s.modelInvocation })}>고치기</button>
            <Sure label="지우기" sure="정말 지우기" disabled={busy} onSure={() => void run(async () => (await call("skillDelete", s.name), await load()))} />
          </span>
        </div>
      ))}
      <div className="actions">
        <button className="primary" onClick={() => setDraft(NEW)}>
          새 스킬
        </button>
      </div>
    </div>
  );
}
