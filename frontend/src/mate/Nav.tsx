import { ChartNoAxesColumn, Download, Eye, History, Inbox, ListTodo, MessageCircle, OctagonX, Plug, SlidersHorizontal, Smartphone, Sparkles } from "lucide-react";
import type { ReactNode } from "react";
import type { Mate } from "./useMate";

export const PAGES = {
  talk: "대화",
  duties: "임무",
  inbox: "인박스",
  runs: "실행 기록",
  observe: "관찰",
  phone: "휴대폰",
  skills: "스킬",
  mcp: "웹 검색·MCP",
  usage: "사용량",
  settings: "설정",
  import: "가져오기",
} as const;
export type Page = keyof typeof PAGES;

const ICONS: Record<Page, ReactNode> = {
  talk: <MessageCircle />,
  duties: <ListTodo />,
  inbox: <Inbox />,
  runs: <History />,
  observe: <Eye />,
  phone: <Smartphone />,
  skills: <Sparkles />,
  mcp: <Plug />,
  usage: <ChartNoAxesColumn />,
  settings: <SlidersHorizontal />,
  import: <Download />,
};
/** What Mate does comes first, then how it is set up */
const SETUP: Page = "phone";

/** Mate's pages, in place of the list of conversations. */
export function Nav(props: { mate?: Mate; away: string; page: string; onPage: (page: Page) => void }) {
  const now = props.mate?.now;
  const asks = now?.chat.lines.filter((l) => l.kind === "question" && !now.chat.lines.some((a) => a.answerTo === l.id)).length;
  const marks: Partial<Record<Page, string | false | undefined>> = {
    talk: now?.chat.busy ? "답하는 중" : !!asks && `질문 ${asks}`,
    duties: now?.config.paused ? "쉬는 중" : !!now?.runner.running?.length && `${now.runner.running.length}개 하는 중`,
    inbox: now && String(now.inbox.filter((i) => !i.status).length || ""),
    phone: now?.runner.phone && "켜짐",
  };
  return (
    <>
      {(Object.keys(PAGES) as Page[]).map((p) => (
        <div key={p} className={`entry${p === props.page ? " selected" : ""}${p === SETUP ? " apart" : ""}`}>
          <button className="plain" aria-current={p === props.page ? "page" : undefined} onClick={() => props.onPage(p)}>
            {ICONS[p]}
            <span className="title">{PAGES[p]}</span>
            {marks[p] && <span className="mark">{marks[p]}</span>}
          </button>
        </div>
      ))}
      {props.away ? (
        <p className="problem" role="alert">
          {props.away}
        </p>
      ) : (
        !now && <p className="hint">Mate를 켜는 중…</p>
      )}
      {now && !now.lock && (
        <button className="ghost stop" title="하던 임무와 대화를 바로 멈추고 Mate를 잠급니다" onClick={() => void props.mate!.run(() => props.mate!.call("emergencyStop", "app"))}>
          <OctagonX /> 비상 정지
        </button>
      )}
    </>
  );
}
