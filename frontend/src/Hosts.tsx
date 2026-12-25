import { useState } from "react";
import { removeHost, saveHost, type HostEntry, type SshHost } from "./bridge";
import { Modal } from "./dialogs";
import { message } from "./text";

/** What ExplainSSH (internal/remote) begins with when no key was taken. */
export const isKeyProblem = (said: string) => said.includes("키로 로그인할 수 없습니다");

/**
 * Makes this machine a key, if it has none, and has the other one take it: it
 * asks for the password there once. The target has nothing in it that a shell
 * would read otherwise (Check in internal/remote).
 */
export function keyCommand(ssh: SshHost): string {
  const port = ssh.port ? `-p ${ssh.port} ` : "";
  return `[ -f ~/.ssh/id_ed25519.pub ] || ssh-keygen -t ed25519 -N '' -f ~/.ssh/id_ed25519; ssh-copy-id ${port}'${ssh.target}'\r`;
}

/** Adds, changes and removes the machines reached over SSH. */
export function Hosts(props: { hosts: HostEntry[]; onChanged: () => Promise<void>; onGo: (to: { host: string }) => void; onClose: () => void }) {
  const known = props.hosts.flatMap((h) => (h.ssh ? [h.ssh] : []));
  const [before, setBefore] = useState("");
  const [name, setName] = useState("");
  const [target, setTarget] = useState("");
  const [port, setPort] = useState("");
  const [problem, setProblem] = useState("");
  const edit = (h?: SshHost) => {
    setBefore(h?.name ?? "");
    setName(h?.name ?? "");
    setTarget(h?.target ?? "");
    setPort(h?.port ? String(h.port) : "");
    setProblem("");
  };
  const attempt = async (work: () => Promise<void>) => {
    try {
      await work();
    } catch (e) {
      setProblem(message(e));
    }
  };
  const save = () =>
    attempt(async () => {
      const called = name.trim() || target.trim();
      await saveHost(before, { name: called, target: target.trim(), ...(port ? { port: Number(port) } : {}) });
      await props.onChanged();
      props.onClose();
      props.onGo({ host: `ssh:${called}` });
    });

  return (
    <Modal label="컴퓨터" onClose={props.onClose}>
      <h2>다른 컴퓨터의 Pi 쓰기</h2>
      <p className="hint">SSH로 접속할 수 있는 Linux나 macOS 컴퓨터를 넣으세요. 그 컴퓨터에 Node.js와 Pi가 있어야 하고, 연결이 끊겨도 작업은 그곳에서 계속됩니다.</p>
      {known.map((h) => (
        <div key={h.name} className="known">
          <span>
            <b>{h.name}</b> <small className="hint">{h.target + (h.port ? `:${h.port}` : "")}</small>
          </span>
          <button className="ghost" aria-label={`${h.name} 고치기`} onClick={() => edit(h)}>
            고치기
          </button>
          <button
            className="ghost"
            aria-label={`${h.name} 빼기`}
            title="목록에서만 뺍니다. 그 컴퓨터의 대화와 작업은 그대로입니다"
            onClick={() =>
              void attempt(async () => {
                await removeHost(h.name);
                if (before === h.name) edit();
                await props.onChanged();
              })
            }
          >
            빼기
          </button>
        </div>
      ))}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <label>
          접속할 곳
          <input autoFocus value={target} placeholder="user@192.168.0.10" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={(e) => setTarget(e.target.value)} />
        </label>
        <div className="pair">
          <label>
            이름 (선택)
            <input value={name} placeholder="집 PC" onChange={(e) => setName(e.target.value)} />
          </label>
          <label>
            포트 (선택)
            <input value={port} placeholder="22" inputMode="numeric" onChange={(e) => setPort(e.target.value.replace(/\D/g, ""))} />
          </label>
        </div>
        {problem && <p className="problem">{problem}</p>}
        <div className="actions">
          {before && (
            <button type="button" onClick={() => edit()}>
              새로 추가
            </button>
          )}
          <button type="button" onClick={props.onClose}>
            닫기
          </button>
          <button className="primary">{before ? "고치고 연결" : "추가하고 연결"}</button>
        </div>
      </form>
    </Modal>
  );
}
