import { useState } from "react";
import { Modal } from "../dialogs";
import { Import } from "./Import";
import { Knowledge } from "./Knowledge";
import { Mcp } from "./Mcp";
import { Numbers } from "./Numbers";
import { Peers } from "./Peers";
import { Rules } from "./Rules";
import { Skills } from "./Skills";
import { Tasks } from "./Tasks";
import { Usage } from "./Usage";

const PAGES = { tasks: ["작업·예약", Tasks], knowledge: ["지식", Knowledge], skills: ["스킬", Skills], mcp: ["웹 검색·MCP", Mcp], rules: ["승인", Rules], usage: ["사용량", Usage], peers: ["다른 Agent", Peers], import: ["가져오기", Import], numbers: ["세부 수치", Numbers] } as const;
type Name = keyof typeof PAGES;

/** What the agent keeps on one machine. */
export function AgentPanel(props: { host: string; onClose: () => void }) {
  const [page, setPage] = useState<Name>("tasks");
  const Page = PAGES[page][1];
  return (
    <Modal label="Agent 관리" className="wide-box manage" onClose={props.onClose}>
      <header>
        <div role="tablist">
          {(Object.keys(PAGES) as Name[]).map((p) => (
            <button key={p} role="tab" aria-selected={p === page} onClick={() => setPage(p)}>
              {PAGES[p][0]}
            </button>
          ))}
        </div>
        <button className="ghost" aria-label="닫기" onClick={props.onClose}>
          ×
        </button>
      </header>
      <Page host={props.host} />
    </Modal>
  );
}
