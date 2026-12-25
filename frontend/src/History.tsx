import { useState } from "react";
import type { StoredSession } from "./bridge";
import { folderName, matches, timeAgo } from "./text";

const FIRST = 20;

/** The saved conversations that are not open now, the latest first. */
export function History(props: { list: StoredSession[]; disabled: boolean; onOpen: (session: StoredSession) => void }) {
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(FIRST);
  const found = props.list.filter((s) => matches(query, [s.name, s.firstMessage, s.cwd]));
  if (props.list.length === 0) return null;
  return (
    <section aria-label="지난 대화">
      <h2>지난 대화</h2>
      {props.list.length > 5 && (
        <input type="search" aria-label="지난 대화 찾기" placeholder="찾기" value={query} onChange={(e) => setQuery(e.target.value)} />
      )}
      {found.slice(0, shown).map((s) => (
        <div key={s.path} className="entry">
          <button disabled={props.disabled || s.cwdMissing} onClick={() => props.onOpen(s)} title={s.cwdMissing ? `폴더가 없습니다: ${s.cwd}` : s.cwd}>
            <span />
            <span className="title">{s.name || (s.firstMessage === "(no messages)" ? "빈 대화" : s.firstMessage)}</span>
            <span className="folder">
              {folderName(s.cwd)} · {s.cwdMissing ? "폴더 없음" : timeAgo(s.modified)}
            </span>
          </button>
        </div>
      ))}
      {found.length === 0 && <p className="hint">찾는 대화가 없습니다.</p>}
      {found.length > shown && (
        <button className="ghost" onClick={() => setShown(shown + 100)}>
          {found.length - shown}개 더 보기
        </button>
      )}
    </section>
  );
}
