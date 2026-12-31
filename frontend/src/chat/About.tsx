import { Fragment, useEffect, useState } from "react";
import * as bridge from "../bridge";
import { copy } from "../clipboard";
import { Modal } from "../dialogs";
import { message } from "../text";
import { formatTokens } from "./chat-state";

interface Stats {
  sessionFile?: string;
  userMessages?: number;
  toolCalls?: number;
  tokens?: { input: number; output: number; cacheRead: number; cacheWrite: number; total: number };
  cost?: number;
  contextUsage?: { tokens: number | null; contextWindow: number };
}

/** What a conversation used so far, and where it is. */
export function About(props: { host: string; session: string; cwd: string; pi?: string; onClose: () => void }) {
  const { host, session } = props;
  const [stats, setStats] = useState<Stats>();
  const [problem, setProblem] = useState("");
  useEffect(() => {
    bridge.send(host, session, { type: "get_session_stats" }).then((s) => setStats(s as Stats), (e) => setProblem(message(e)));
  }, [host, session]);
  const used = stats?.tokens;
  const rows: Array<[string, string | undefined]> = [
    ["폴더", props.cwd],
    ["대화 파일", stats?.sessionFile],
    ["Pi", props.pi],
    ["주고받은 것", stats && `질문 ${stats.userMessages ?? 0}개, 도구 ${stats.toolCalls ?? 0}번`],
    ["토큰", used && `입력 ${formatTokens(used.input)}, 출력 ${formatTokens(used.output)}, 캐시 읽기 ${formatTokens(used.cacheRead)}, 캐시 쓰기 ${formatTokens(used.cacheWrite)}`],
    ["컨텍스트", stats?.contextUsage && `${stats.contextUsage.tokens === null ? "?" : formatTokens(stats.contextUsage.tokens)} / ${formatTokens(stats.contextUsage.contextWindow)}`],
    ["비용", stats?.cost === undefined ? undefined : `$${stats.cost.toFixed(4)}`],
  ];
  return (
    <Modal label="대화 정보" onClose={props.onClose}>
      <h2>대화 정보</h2>
      {problem && <p className="problem">{problem}</p>}
      <div className="page">
        <dl>
          {rows.map(
            ([name, value]) =>
              value && (
                <Fragment key={name}>
                  <dt>{name}</dt>
                  <dd>{value}</dd>
                </Fragment>
              ),
          )}
        </dl>
      </div>
      <div className="actions">
        {stats?.sessionFile && <button onClick={() => void copy(stats.sessionFile!)}>파일 경로 복사</button>}
        <button className="primary" onClick={props.onClose}>
          닫기
        </button>
      </div>
    </Modal>
  );
}
