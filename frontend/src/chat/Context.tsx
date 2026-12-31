import { useEffect, useState } from "react";
import * as bridge from "../bridge";
import { Modal } from "../dialogs";
import { inFolder } from "../json";
import { readJson } from "../json-file";
import { message } from "../text";
import { formatTokens } from "./chat-state";
import { compactionOf, PARTS, partsOf, type Compaction, type Part } from "./context-parts";
import type { Info } from "./useInfo";

/** The settings that count in a folder; a project's only when it is trusted. */
async function readCompaction(host: string, cwd: string, model?: string): Promise<Compaction> {
  const { agentDir } = (await bridge.piStatus(host)).data;
  const [user, trust] = await Promise.all([readJson(host, inFolder(agentDir, "settings.json")), bridge.trust(host, cwd)]);
  const project = trust.effective === "trusted" ? await readJson(host, inFolder(cwd, ".pi", "settings.json")) : undefined;
  return compactionOf(user.data, project?.data, model);
}

/** What fills the context, when Pi sums it up by itself, and to have that done now. */
export function Context(props: {
  host: string;
  session: string;
  cwd: string;
  info: Info;
  readOnly: boolean;
  running: boolean;
  onCompact: (instructions: string) => void;
  /** To change when it begins; not there for who may only look */
  onSettings?: () => void;
  onClose: () => void;
}) {
  const { host, session, cwd, info, readOnly } = props;
  const [parts, setParts] = useState<Part[]>();
  const [compacts, setCompacts] = useState<boolean>();
  const [compaction, setCompaction] = useState<Compaction>();
  const [instructions, setInstructions] = useState("");
  const [problem, setProblem] = useState("");
  const total = info.context?.tokens ?? null;
  const size = info.context?.contextWindow;
  const model = info.model && `${info.model.provider}/${info.model.id}`;
  const { viewer } = bridge.signIn;

  useEffect(() => {
    let stale = false;
    bridge.send(host, session, { type: "get_messages" }).then(
      (r) => !stale && setParts(partsOf((r as { messages?: unknown[] }).messages ?? [], total)),
      (e) => !stale && setProblem(message(e)),
    );
    return () => void (stale = true);
  }, [host, session, total]);
  useEffect(() => {
    bridge.send(host, session, { type: "get_state" }).then((s) => setCompacts((s as { autoCompactionEnabled?: boolean }).autoCompactionEnabled), (e) => setProblem(message(e)));
  }, [host, session]);
  useEffect(() => {
    let stale = false;
    setCompaction(undefined);
    // Without them it is only not told when it begins.
    if (!viewer) readCompaction(host, cwd, model).then((c) => !stale && setCompaction(c), () => {});
    return () => void (stale = true);
  }, [host, cwd, model, viewer]);

  const share = (tokens: number) => (size ? `${((tokens / size) * 100).toFixed(1)}%` : "");
  const begins = compaction && size ? Math.max(0, size - compaction.reserve) : undefined;
  const known = parts?.reduce((n, p) => n + p.tokens, 0) ?? 0;
  const whole = size ?? Math.max(known, 1);
  return (
    <Modal label="컨텍스트" className="context" onClose={props.onClose}>
      <h2>컨텍스트</h2>
      <div className="page">
        <p>
          {total === null ? (
            <>
              {known > 0 && (
                <>
                  대화는 <b className="big">약 {formatTokens(known)}</b> 토큰입니다.{" "}
                </>
              )}
              {size === undefined ? "모델을 고르면 얼마나 찼는지 보입니다." : "시스템 프롬프트까지 더한 정확한 양은 다음 답이 오면 보입니다."}
            </>
          ) : (
            <>
              <b className="big">{share(total)}</b> {formatTokens(total)} / {formatTokens(size)} 토큰을 썼습니다.
            </>
          )}
        </p>
        <div className="parts" aria-hidden>
          {parts?.map((p) => <span key={p.key} style={{ width: `${(p.tokens / whole) * 100}%`, background: `var(--${p.key})` }} title={`${PARTS[p.key]} ${formatTokens(p.tokens)}`} />)}
          {compacts && begins !== undefined && <i style={{ left: `${(begins / whole) * 100}%` }} title="저절로 요약하는 곳" />}
        </div>
        {problem && (
          <p className="problem" role="alert">
            {problem}
          </p>
        )}
        {!parts && !problem && <p className="hint">대화를 읽는 중…</p>}
        {parts && (
          <table>
            <tbody>
              {parts.map((p) => (
                <tr key={p.key}>
                  <td>
                    <span className="swatch" style={{ background: `var(--${p.key})` }} />
                    {PARTS[p.key]}
                  </td>
                  <td>{formatTokens(p.tokens)}</td>
                  <td>{share(p.tokens)}</td>
                </tr>
              ))}
              {size !== undefined && total !== null && (
                <tr>
                  <td>
                    <span className="swatch" />
                    남은 자리
                  </td>
                  <td>{formatTokens(Math.max(0, size - total))}</td>
                  <td>{share(Math.max(0, size - total))}</td>
                </tr>
              )}
            </tbody>
          </table>
        )}
        <p className="hint">종류별 양은 글의 길이로 어림한 것입니다.</p>

        {compacts !== undefined && (
          <section>
            <label className="check">
              <input
                type="checkbox"
                checked={compacts}
                disabled={readOnly}
                onChange={(e) => {
                  const enabled = e.target.checked;
                  setCompacts(enabled);
                  setProblem("");
                  bridge.send(host, session, { type: "set_auto_compaction", enabled }).catch((e) => {
                    setCompacts(!enabled);
                    setProblem(message(e));
                  });
                }}
              />
              <span>
                컨텍스트가 거의 차면 저절로 요약하기
                <small>
                  {begins !== undefined && `${formatTokens(begins)} 토큰(${share(begins)})을 넘으면 앞의 대화를 요약하고, 최근 ${formatTokens(compaction!.keep)} 토큰은 그대로 둡니다. `}
                  새로 여는 대화에도 적용됩니다.
                </small>
              </span>
            </label>
            {props.onSettings && (
              <button className="link" title="설정의 compaction.reserveTokens" onClick={props.onSettings}>
                요약을 시작하는 때 바꾸기
              </button>
            )}
          </section>
        )}
        {!readOnly && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              props.onCompact(instructions.trim());
            }}
          >
            <label>
              요약에 꼭 남길 것 (비워도 됩니다)
              <span className="pair">
                <input placeholder="예: 바꾼 파일과 남은 할 일" value={instructions} onChange={(e) => setInstructions(e.target.value)} />
                <button disabled={props.running}>지금 요약하기</button>
              </span>
            </label>
            {props.running && <p className="hint">작업이 끝나면 요약할 수 있습니다.</p>}
          </form>
        )}
      </div>
      <div className="actions">
        <button className="primary" onClick={props.onClose}>
          닫기
        </button>
      </div>
    </Modal>
  );
}
