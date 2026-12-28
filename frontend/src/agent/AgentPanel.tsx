import { BookOpen, Bot, ChartNoAxesColumn, Download, ListTodo, Plug, ShieldCheck, SlidersHorizontal, Sparkles } from "lucide-react";
import { useState } from "react";
import { Tabbed } from "../dialogs";
import { Import } from "./Import";
import { Knowledge } from "./Knowledge";
import { Mcp } from "./Mcp";
import { Numbers } from "./Numbers";
import { Peers } from "./Peers";
import { Rules } from "./Rules";
import { Skills } from "./Skills";
import { Tasks } from "./Tasks";
import { Usage } from "./Usage";

const PAGES = {
  tasks: { name: "작업·예약", icon: <ListTodo />, Page: Tasks },
  knowledge: { name: "지식", icon: <BookOpen />, Page: Knowledge },
  skills: { name: "스킬", icon: <Sparkles />, Page: Skills },
  mcp: { name: "웹 검색·MCP", icon: <Plug />, Page: Mcp },
  rules: { name: "승인", icon: <ShieldCheck />, Page: Rules },
  usage: { name: "사용량", icon: <ChartNoAxesColumn />, Page: Usage },
  peers: { name: "다른 Agent", icon: <Bot />, Page: Peers },
  import: { name: "가져오기", icon: <Download />, Page: Import },
  numbers: { name: "세부 수치", icon: <SlidersHorizontal />, Page: Numbers },
} as const;
type Name = keyof typeof PAGES;

/** What the agent keeps on one machine. */
export function AgentPanel(props: { host: string; onClose: () => void }) {
  const [page, setPage] = useState<Name>("tasks");
  const { Page } = PAGES[page];
  return (
    <Tabbed label="Agent 관리" tabs={PAGES} tab={page} onTab={setPage} onClose={props.onClose}>
      <Page host={props.host} />
    </Tabbed>
  );
}
