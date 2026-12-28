import { ChevronLeft } from "lucide-react";
import { Import } from "../agent/Import";
import { Mcp } from "../agent/Mcp";
import { Problem } from "../agent/parts";
import { Skills } from "../agent/Skills";
import { Usage } from "../agent/Usage";
import { Duties } from "./Duties";
import { Inbox } from "./Inbox";
import { Locked } from "./Locked";
import { PAGES, type Page } from "./Nav";
import { Observe } from "./Observe";
import { Phone } from "./Phone";
import { Runs } from "./Runs";
import { Settings } from "./Settings";
import { Talk } from "./Talk";
import type { Mate } from "./useMate";

const VIEWS: Record<Page, (props: { mate: Mate }) => React.ReactNode> = {
  talk: Talk,
  duties: Duties,
  inbox: Inbox,
  runs: Runs,
  observe: Observe,
  phone: Phone,
  skills: ({ mate }) => <Skills host={mate.host} of="mate" />,
  mcp: ({ mate }) => <Mcp host={mate.host} of="mate" />,
  usage: ({ mate }) => <Usage host={mate.host} of="mate" />,
  settings: Settings,
  import: ({ mate }) => <Import host={mate.host} of="mate" onDone={() => void mate.run(async () => {})} />,
};

/** One of Mate's pages. */
export function MatePage(props: { mate?: Mate; page: string; onBack: () => void }) {
  const page = (props.page in PAGES ? props.page : "talk") as Page;
  const View = VIEWS[page];
  const { mate } = props;
  return (
    <section className="chat mate">
      <header>
        <button className="ghost back" aria-label="목록으로" onClick={props.onBack}>
          <ChevronLeft />
        </button>
        <strong>{PAGES[page]}</strong>
      </header>
      {mate && <Problem text={mate.problem} />}
      {mate && (mate.now.lock ? <Locked mate={mate} lock={mate.now.lock} /> : <View key={page} mate={mate} />)}
    </section>
  );
}
