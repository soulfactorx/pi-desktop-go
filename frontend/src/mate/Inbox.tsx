import { useEffect, useState } from "react";
import { TOPIC_LABELS, type InsightTopic } from "../../../agentkit/runner/src/activity-types";
import type { InboxView } from "../../../agentkit/runner/src/view-types";
import { Sure } from "../agent/parts";
import { Markdown } from "../chat/Markdown";
import { FolderPicker } from "../FolderPicker";
import { folderName } from "../text";
import { at, isInside } from "./labels";
import type { Mate } from "./useMate";

const SEVERITY: Record<InboxView["severity"], string> = { info: "참고", warn: "확인 필요", action: "할 일" };
const DONE: Record<NonNullable<InboxView["status"]>, string> = { accepted: "확인함", dismissed: "버림", applied: "적용함" };

/** What Mate found, proposes, or changed and waits to be allowed. */
export function Inbox({ mate }: { mate: Mate }) {
  const [handled, setHandled] = useState(false);
  const { now, call, run, busy } = mate;
  const fresh = now.inbox.filter((i) => !i.status);
  const list = handled ? now.inbox.filter((i) => i.status) : fresh;
  // One that changes something is decided by itself.
  const plain = fresh.filter((i) => !i.change && !i.install);
  return (
    <div className="page">
      <div className="spaces" role="radiogroup" aria-label="볼 것">
        <button role="radio" aria-checked={!handled} onClick={() => setHandled(false)}>
          새것 {fresh.length || ""}
        </button>
        <button role="radio" aria-checked={handled} onClick={() => setHandled(true)}>
          처리한 것
        </button>
      </div>
      {list.length === 0 && <p className="hint">{handled ? "처리한 것이 없습니다." : "새로 온 것이 없습니다. 임무가 돌면서 알릴 것이 생기면 여기에 쌓입니다."}</p>}
      {list.slice(0, 100).map((item) => (
        <Item key={item.id} item={item} mate={mate} />
      ))}
      {!handled && plain.length > 1 && (
        <div className="actions">
          <button disabled={busy} onClick={() => void run(() => call("setInbox", plain.map((i) => i.id), "accepted"))}>
            모두 확인함
          </button>
        </div>
      )}
    </div>
  );
}

function Item({ item, mate }: { item: InboxView; mate: Mate }) {
  const { call, run, busy, now } = mate;
  const [picking, setPicking] = useState(false);
  const [preview, setPreview] = useState("");
  const asksInstall = !!item.install && !item.status;
  useEffect(() => {
    if (asksInstall) call<string>("describeInstall", item.id).then(setPreview, () => {});
  }, [asksInstall, call, item.id]);
  const set = (status?: InboxView["status"]) => void run(() => call("setInbox", [item.id], status));
  const leave = (folder?: string) => void run(() => call("delegate", item.id, folder));
  const ask = () =>
    void run(async () => {
      const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
      await call(
        "chatSend",
        ["이 제안을 자세히 설명해 줘: 무엇이 문제인지, 원인으로 짐작되는 것, 그냥 두면 어떻게 되는지, 내가 할 일.", "", `제목: ${item.title}`, cut(item.summary, 1200), cut(item.detail ?? "", 1800)].join("\n"),
      );
      mate.go("talk");
    });
  return (
    <article className="item">
      <small>
        <b className={item.severity === "info" ? "" : "problem"}>{SEVERITY[item.severity]}</b>
        {item.topic ? ` · ${TOPIC_LABELS[item.topic as InsightTopic] ?? item.topic}` : ""} · {item.dutyName} · {at(item.createdAt)}
      </small>
      <b>{item.title}</b>
      <Markdown text={item.summary} />
      {item.detail && (
        <details open={!!item.change && !item.status}>
          <summary>{item.change ? "바뀌는 내용" : "자세히"}</summary>
          <Detail text={item.detail} />
        </details>
      )}
      {preview && <Markdown text={preview} />}
      {item.status ? (
        <div className="actions">
          <span className="hint">{DONE[item.status]}</span>
          {!item.change && item.status !== "applied" && (
            <button disabled={busy} onClick={() => set()}>
              되돌리기
            </button>
          )}
        </div>
      ) : item.change ? (
        <>
          <p className="hint">적용하면 {folderName(item.change.repo)} 폴더에 커밋하지 않은 변경으로 들어갑니다. 그 전까지 폴더는 그대로입니다.</p>
          <div className="actions">
            <Sure label="버리기" sure="변경을 버리기" disabled={busy} onSure={() => void run(() => call("discardChange", item.id))} />
            <button className="primary" disabled={busy} onClick={() => void run(() => call("applyChange", item.id))}>
              적용
            </button>
          </div>
        </>
      ) : (
        <div className="actions">
          <button disabled={busy} onClick={() => set("dismissed")}>
            버리기
          </button>
          {asksInstall ? (
            <button className="primary" disabled={busy} onClick={() => void run(() => call("applyInstall", item.id))}>
              넣기
            </button>
          ) : (
            <>
              <button disabled={busy} onClick={ask}>
                자세히 묻기
              </button>
              <button className={item.followUp ? undefined : "primary"} disabled={busy} onClick={() => set("accepted")}>
                확인함
              </button>
              {item.followUp && (
                <button
                  className="primary"
                  title={item.followUp.prompt}
                  disabled={busy}
                  // One that comes of the machine itself knows no folder to mend.
                  onClick={() => (isInside(item.followUp!.cwd, now.home) ? setPicking(true) : leave())}
                >
                  Mate에게 맡기기
                </button>
              )}
            </>
          )}
        </div>
      )}
      {picking && <FolderPicker host={mate.host} onPick={(folder) => (setPicking(false), leave(folder))} onCancel={() => setPicking(false)} />}
    </article>
  );
}

/** The files and the patch of a change are shown as they are, with colours; the rest is Markdown. */
function Detail({ text }: { text: string }) {
  const patch = /^````diff\n([\s\S]*?)\n````$/m.exec(text);
  if (!patch) return <Markdown text={text} />;
  return (
    <>
      <Markdown text={text.slice(0, patch.index)} />
      <pre className="diff">
        {patch[1]!.split("\n").map((l, i) => (
          <span key={i} className={/^\+(?!\+\+)/.test(l) ? "added" : /^-(?!--)/.test(l) ? "removed" : undefined}>
            {l}
            {"\n"}
          </span>
        ))}
      </pre>
    </>
  );
}
