import { Ellipsis } from "lucide-react";
import { useState, type ReactNode } from "react";
import type { StoredSession } from "./bridge";
import { titleOf } from "./Stored";
import { folderName, matches, timeAgo } from "./text";

const FIRST = 20;

/** The saved conversations that are not open now, the latest first. */
export function History(props: { list: StoredSession[]; disabled: boolean; onOpen: (session: StoredSession) => void; onManage?: (session: StoredSession) => void; /** Beside its name */ actions?: ReactNode }) {
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(FIRST);
  /** Those put aside, not the others */
  const [aside, setAside] = useState(false);
  const away = props.list.filter((s) => s.archived).length;
  const showing = aside && away > 0;
  const list = props.list.filter((s) => !!s.archived === showing);
  const found = list.filter((s) => matches(query, [s.name, s.firstMessage, s.cwd]));
  if (props.list.length === 0 && !props.actions) return null;
  return (
    <section aria-label="지난 대화">
      <h2>
        {showing ? "보관한 대화" : "지난 대화"}
        <span>{props.actions}</span>
      </h2>
      {props.list.length > 5 && (
        <input type="search" aria-label="지난 대화 찾기" placeholder="찾기" value={query} onChange={(e) => setQuery(e.target.value)} />
      )}
      {found.slice(0, shown).map((s) => (
        <div key={s.path} className="entry past">
          <button disabled={props.disabled || s.cwdMissing} onClick={() => props.onOpen(s)} title={s.cwdMissing ? `폴더가 없습니다: ${s.cwd}` : s.cwd}>
            <span className="title">{titleOf(s)}</span>
            <span className="folder">
              {folderName(s.cwd)} · {s.cwdMissing ? "폴더 없음" : timeAgo(s.modified)}
            </span>
          </button>
          {props.onManage && (
            <button className="ghost close" title="이름, 보관, 지우기" aria-label="지난 대화 관리" onClick={() => props.onManage!(s)}>
              <Ellipsis />
            </button>
          )}
        </div>
      ))}
      {found.length === 0 && <p className="hint">{query ? "찾는 대화가 없습니다." : "없습니다."}</p>}
      {found.length > shown && (
        <button className="ghost" onClick={() => setShown(shown + 100)}>
          {found.length - shown}개 더 보기
        </button>
      )}
      {away > 0 && (
        <button className="ghost" onClick={() => setAside(!showing)}>
          {showing ? "지난 대화로 돌아가기" : `보관한 대화 ${away}개`}
        </button>
      )}
    </section>
  );
}
