import { useEffect, useState } from "react";
import * as bridge from "../bridge";
import type { AgentImported } from "../bridge";
import { Problem } from "./parts";
import { useAgent } from "./useAgent";

const WHAT = { conversations: "대화", knowledge: "지식", skills: "스킬", schedules: "예약", rules: "승인 규칙", servers: "MCP 서버" } as const;
const counts = (r: AgentImported) => (Object.keys(WHAT) as Array<keyof typeof WHAT>).filter((k) => r[k] > 0).map((k) => `${WHAT[k]} ${r[k]}개`);

/** Copies what Pi Desktop from before this app kept for the agent. */
export function Import({ host }: { host: string }) {
  const { run, problem, busy } = useAgent(host);
  const [found, setFound] = useState<AgentImported>();
  const [done, setDone] = useState<AgentImported>();
  useEffect(() => void run(async () => setFound(await bridge.agentImport(host, true))), [run, host]);
  const there = found ? counts(found) : [];
  return (
    <div className="page">
      <p className="hint">예전 Pi Desktop의 Agent 데이터를 복사해 옵니다. 원래 것은 그대로 남습니다.</p>
      <Problem text={problem} />
      {busy && <p className="hint">{found ? "복사하는 중…" : "찾는 중…"}</p>}
      {found && !found.exists && (
        <p className="hint">
          이 기기에는 예전 앱의 Agent 데이터가 없습니다 (<code>{found.path}</code>).
        </p>
      )}
      {done && <p role="status">가져왔습니다: {counts(done).join(", ") || "새로 가져올 것이 없었습니다"}.</p>}
      {found?.exists && !done && !busy && (
        <>
          <p>{there.length ? `가져올 것: ${there.join(", ")}` : "이미 다 가져왔습니다."}</p>
          <p className="hint">여기에 이미 있는 것은 바꾸지 않습니다. 예약은 두 앱이 함께 돌지 않게 꺼진 채로 옵니다. 피어 연결과 관리자 권한 설정은 가져오지 않습니다.</p>
          <div className="actions">
            <button className="primary" disabled={busy || !there.length} onClick={() => void run(async () => setDone(await bridge.agentImport(host, false)))}>
              가져오기
            </button>
          </div>
        </>
      )}
    </div>
  );
}
