import { useEffect, useState } from "react";
import * as bridge from "../bridge";
import { Problem } from "./parts";
import { useAgent } from "./useAgent";

const OF = {
  agent: {
    name: "Agent",
    copy: bridge.agentImport,
    what: { conversations: "대화", knowledge: "지식", skills: "스킬", schedules: "예약", rules: "승인 규칙", servers: "MCP 서버" },
    note: "예약은 두 앱이 함께 돌지 않게 꺼진 채로 옵니다. 피어 연결과 관리자 권한 설정은 가져오지 않습니다.",
  },
  mate: {
    name: "Mate",
    copy: bridge.mateImport,
    what: { duties: "임무", inbox: "인박스", runs: "실행 기록", lines: "대화", skills: "스킬", servers: "MCP 서버" },
    note: "임무는 두 앱이 함께 돌지 않게 꺼진 채로 옵니다. 예전 앱에서 끈 뒤 임무 화면에서 켜세요. 설정, 관찰, 텔레그램 연결과 적용을 기다리는 변경은 가져오지 않습니다.",
  },
};
type Found = { path: string; exists: boolean };

/** Copies what Pi Desktop from before this app kept for the agent, or Mate. */
export function Import({ host, of = "agent", onDone }: { host: string; of?: keyof typeof OF; onDone?: () => void }) {
  const { name, copy, what, note } = OF[of];
  const { run, problem, busy } = useAgent(host, of);
  const [found, setFound] = useState<Found>();
  const [done, setDone] = useState<Found>();
  useEffect(() => void run(async () => setFound(await copy(host, true))), [run, host, copy]);
  const counts = (r: Found) =>
    Object.entries(what).flatMap(([k, label]) => {
      const n = (r as unknown as Record<string, number>)[k]!;
      return n > 0 ? [`${label} ${n}개`] : [];
    });
  const there = found ? counts(found) : [];
  return (
    <div className="page">
      <p className="hint">예전 Pi Desktop의 {name} 데이터를 복사해 옵니다. 원래 것은 그대로 남습니다.</p>
      <Problem text={problem} />
      {busy && <p className="hint">{found ? "복사하는 중…" : "찾는 중…"}</p>}
      {found && !found.exists && (
        <p className="hint">
          이 기기에는 예전 앱의 {name} 데이터가 없습니다 (<code>{found.path}</code>).
        </p>
      )}
      {done && <p role="status">가져왔습니다: {counts(done).join(", ") || "새로 가져올 것이 없었습니다"}.</p>}
      {found?.exists && !done && !busy && (
        <>
          <p>{there.length ? `가져올 것: ${there.join(", ")}` : "이미 다 가져왔습니다."}</p>
          <p className="hint">여기에 이미 있는 것은 바꾸지 않습니다. {note}</p>
          <div className="actions">
            <button className="primary" disabled={busy || !there.length} onClick={() => void run(async () => setDone(await copy(host, false))).then((ok) => ok && onDone?.())}>
              가져오기
            </button>
          </div>
        </>
      )}
    </div>
  );
}
