import { useCallback, useEffect, useState } from "react";
import { WEB_SEARCH_PRESETS, type McpCheckResult, type McpServerView } from "../../../agentkit/isolation/src/mcp-presets";
import { Problem, Sure } from "./parts";
import { useAgent } from "./useAgent";

/** The MCP servers of the agent, or of Mate; a web search is one of them. */
export function Mcp({ host, of }: { host: string; of?: "agent" | "mate" }) {
  const { call, run, problem, busy } = useAgent(host, of);
  const [servers, setServers] = useState<McpServerView[]>();
  const [keys, setKeys] = useState<Record<string, string>>({});
  const [text, setText] = useState<string>();
  const [check, setCheck] = useState<McpCheckResult>();
  const [checking, setChecking] = useState(false);
  const load = useCallback(async () => setServers(await call<McpServerView[]>("mcpList")), [call]);
  useEffect(() => void run(load), [run, load]);
  const change = (name: string, ...args: unknown[]) => run(async () => (setCheck(undefined), await call(name, ...args), await load()));

  if (text !== undefined)
    return (
      <div className="page editor">
        <p className="hint">mcp.json입니다. 키 값이 그대로 보입니다.</p>
        <textarea aria-label="mcp.json" spellCheck={false} autoCapitalize="off" value={text} onChange={(e) => setText(e.target.value)} />
        <Problem text={problem} />
        <div className="actions">
          <button onClick={() => setText(undefined)}>닫기</button>
          <button className="primary" disabled={busy} onClick={() => void change("mcpWriteText", text).then((ok) => ok && setText(undefined))}>
            저장
          </button>
        </div>
      </div>
    );
  return (
    <div className="page">
      <p className="hint">
        {of === "mate" ? "Mate가 쓰는 바깥 도구입니다. 임무에서, 그리고 대화에서는 설정에서 고른 것만 쓰고, 도구마다 처음에 허용을 묻습니다." : "Agent가 쓰는 바깥 도구입니다. 바꾼 것은 새 대화부터 쓰입니다."}
      </p>
      <Problem text={problem} />
      <section>
        <h3>웹 검색 넣기</h3>
        {WEB_SEARCH_PRESETS.map((p) => {
          const added = servers?.some((s) => s.name === p.name);
          return (
            <div key={p.id} className="provider">
              <span>
                <b>{p.label}</b>
                <small>{p.detail}</small>
                {p.keyEnv && !added && (
                  <input
                    type="password"
                    aria-label={`${p.label} 키`}
                    placeholder="API 키"
                    autoComplete="off"
                    value={keys[p.id] ?? ""}
                    onChange={(e) => setKeys({ ...keys, [p.id]: e.target.value })}
                  />
                )}
                {p.keyUrl && !added && (
                  <a href={p.keyUrl} target="_blank" rel="noreferrer">
                    키 받기
                  </a>
                )}
              </span>
              <button disabled={busy || !servers || added || (!!p.keyEnv && !keys[p.id]?.trim())} onClick={() => void change("mcpAddPreset", p.id, keys[p.id]?.trim())}>
                {added ? "넣음" : "넣기"}
              </button>
            </div>
          );
        })}
      </section>
      <section>
        <h3>쓰는 서버</h3>
        {servers?.length === 0 && <p className="hint">아직 없습니다.</p>}
        {servers?.map((s) => (
          <div key={s.name} className="provider">
            <label className="check">
              <input
                type="checkbox"
                checked={s.enabled}
                disabled={busy}
                onChange={(e) => {
                  const on = e.target.checked;
                  setServers(servers.map((o) => (o === s ? { ...s, enabled: on } : o)));
                  void change("mcpSetEnabled", s.name, on);
                }}
              />
              <span>
                <b>{s.name}</b>
                <small>{s.target}</small>
                {s.warning && <small className="problem">{s.warning}</small>}
              </span>
            </label>
            <span className="buttons">
              <Sure label="빼기" sure="정말 빼기" disabled={busy} onSure={() => void change("mcpRemove", s.name)} />
            </span>
          </div>
        ))}
        <div className="buttons">
          <button disabled={busy} onClick={() => void run(async () => setText((await call<{ text: string }>("mcpReadText")).text))}>
            mcp.json 고치기
          </button>
          <button
            disabled={busy || !servers?.length}
            onClick={() => {
              setChecking(true);
              void run(async () => setCheck(await call<McpCheckResult>("mcpCheck"))).then(() => setChecking(false));
            }}
          >
            {checking ? "연결해 보는 중…" : "연결 확인"}
          </button>
        </div>
        {check && (
          <>
            <p className={check.ok ? "hint" : "problem"}>{check.ok ? "모든 서버에 연결됩니다." : "연결되지 않는 서버가 있습니다."}</p>
            <pre>{check.output.trim()}</pre>
          </>
        )}
      </section>
    </div>
  );
}
