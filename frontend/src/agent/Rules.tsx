import { useCallback, useEffect, useState } from "react";
import { Problem } from "./parts";
import { useAgent, when } from "./useAgent";

interface Rule {
  toolName: string;
  pattern: string;
  action: "allow" | "deny";
}

/** agentkit/kit/extensions/permissions/store.ts */
interface AuditRecord {
  at: string;
  toolName: string;
  target: string;
  decision: string;
}

const DECISIONS: Record<string, string> = {
  "allow-rule": "규칙으로 허용",
  "deny-rule": "규칙으로 거부",
  "session-rule": "이 대화에서 허용",
  once: "한 번 허용",
  session: "이 대화에서 허용",
  always: "항상 허용",
  deny: "거부",
  "repeat-deny": "다시 거부",
  blocked: "막음",
  unattended: "사람이 없어 거부",
  "peer-folder": "맡은 폴더 안이라 허용",
};

/** What the agent may do without asking, and what was answered. */
export function Rules({ host }: { host: string }) {
  const { call, run, problem, busy } = useAgent(host);
  const [rules, setRules] = useState<Rule[]>();
  const [audit, setAudit] = useState<AuditRecord[]>();
  const [elevation, setElevation] = useState<boolean>();
  const load = useCallback(async () => {
    setRules(await call<Rule[]>("listRules"));
    setAudit(await call<AuditRecord[]>("listAudit"));
  }, [call]);
  useEffect(() => void run(async () => (await load(), setElevation(await call("getElevation")))), [run, load, call]);
  return (
    <div className="page">
      <Problem text={problem} />
      <section>
        <h3>묻지 않고 하는 것</h3>
        <p className="hint">물었을 때 “항상 허용”을 고르면 여기에 남습니다. 지우면 다시 묻습니다.</p>
        {rules?.length === 0 && <p className="hint">없습니다.</p>}
        {rules?.map((r) => (
          <div key={`${r.toolName} ${r.pattern} ${r.action}`} className="provider">
            <span>
              <b>{r.pattern}</b>
              <small>
                {r.toolName} · {r.action === "allow" ? "허용" : "거부"}
              </small>
            </span>
            <button disabled={busy} onClick={() => void run(async () => (await call("removeRule", r), await load()))}>
              지우기
            </button>
          </div>
        ))}
      </section>
      <section>
        <h3>관리자 권한</h3>
        <label className="check">
          <input
            type="checkbox"
            checked={elevation ?? false}
            disabled={elevation === undefined}
            onChange={(e) => {
              const on = e.target.checked;
              setElevation(on);
              void run(() => call("setElevation", on)).then((ok) => ok || setElevation(!on));
            }}
          />
          <span>관리자 권한이 드는 일도 부탁할 수 있게 하기 (그때마다 묻습니다)</span>
        </label>
      </section>
      <section>
        <h3>지금까지의 답</h3>
        {audit?.length === 0 && <p className="hint">없습니다.</p>}
        {audit?.map((a, i) => (
          <div key={i} className="provider">
            <span>
              <b>{a.target}</b>
              <small>
                {when(a.at)} · {a.toolName} · {DECISIONS[a.decision] ?? a.decision}
              </small>
            </span>
          </div>
        ))}
      </section>
    </div>
  );
}
