import { X } from "lucide-react";
import type { Unseen } from "./bridge";
import type { Page } from "./mate/Nav";
import { SPACES } from "./spaces";
import { timeAgo } from "./text";

/** The page of Mate's that a notice is about, by the titles that agentkit/runner/src/notes.ts gives. */
export const matePage = (title: string): Page => (title.startsWith("새 제안:") ? "inbox" : title.startsWith("임무 ") ? "runs" : "talk");

/** The notices that came while nobody looked, and where each came from. */
export function UnseenList(props: { list: Unseen[]; hostName: (id: string) => string | undefined; onOpen: (n: Unseen) => void; onClear: () => void }) {
  return (
    <section className="unseen" aria-label="확인하지 않은 알림">
      <h2>
        확인하지 않은 알림 {props.list.length}
        <button className="ghost" title="모두 확인한 것으로 하기" aria-label="알림 모두 지우기" onClick={props.onClear}>
          <X />
        </button>
      </h2>
      <div>
        {[...props.list].reverse().map((n) => (
          <button key={n.id} title={`${n.title}\n${n.text}`} onClick={() => props.onOpen(n)}>
            <b className="mark">{SPACES[n.space] ?? n.space}</b>
            <span className="title">{n.title}</span>
            <small>{[props.hostName(n.host), timeAgo(n.at), n.text].filter(Boolean).join(" · ")}</small>
          </button>
        ))}
      </div>
    </section>
  );
}
