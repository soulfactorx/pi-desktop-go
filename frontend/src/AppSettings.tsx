import { Bell, LogOut, MessageSquareWarning, Palette, SlidersHorizontal, Smartphone } from "lucide-react";
import { createContext, useState, type ReactNode } from "react";
import { Access } from "./Access";
import { AutoStart } from "./AutoStart";
import * as bridge from "./bridge";
import type { Space } from "./bridge";
import { setSuggests, useSuggests } from "./chat/useNext";
import { Tabbed } from "./dialogs";
import { Look } from "./Look";
import * as notify from "./notify";
import { hiddenSpaces, hideSpaces, SPACES } from "./spaces";
import { message } from "./text";

const PAGES = {
  general: { name: "일반", icon: <SlidersHorizontal /> },
  notices: { name: "알림", icon: <Bell /> },
  look: { name: "화면 모양", icon: <Palette /> },
  access: { name: "다른 기기에서 접속", icon: <Smartphone /> },
};
export type SettingsPage = keyof typeof PAGES;

/** Which of them there are for who is here: what is this machine's own is set only there. */
export function settingsPages(): Partial<Record<SettingsPage, { name: string; icon: ReactNode }>> {
  const { general, notices, look, access } = PAGES;
  const { afar, viewer } = bridge.signIn;
  return { general, ...(!viewer && { notices }), look, ...(!afar && { access }) };
}

/** Opens the settings from inside of another page. */
export const OpenSettings = createContext<(page: SettingsPage) => void>(() => {});

/** What applies to the whole app. Pi's own settings are in PiPanel, those of Agent and Mate with them. */
export function AppSettings(props: {
  page: SettingsPage;
  onPage: (page: SettingsPage) => void;
  notices: notify.State;
  onNotices: (now: notify.State) => void;
  onSpaces: () => void;
  onReport: () => void;
  onClose: () => void;
}) {
  const { page } = props;
  return (
    <Tabbed label="설정" tabs={settingsPages() as typeof PAGES} tab={page} onTab={props.onPage} onClose={props.onClose}>
      {page === "general" && <General onSpaces={props.onSpaces} onReport={props.onReport} />}
      {page === "notices" && <Notices now={props.notices} onChange={props.onNotices} />}
      {page === "look" && <Look />}
      {page === "access" && <Access />}
    </Tabbed>
  );
}

function General(props: { onSpaces: () => void; onReport: () => void }) {
  const { afar, viewer } = bridge.signIn;
  const [hidden, setHidden] = useState(hiddenSpaces);
  const suggests = useSuggests();
  const show = (space: Space, on: boolean) => {
    const next = on ? hidden.filter((s) => s !== space) : [...hidden, space];
    setHidden(next);
    hideSpaces(next);
    props.onSpaces();
  };
  return (
    <div className="page">
      <AutoStart />
      {!viewer && (
        <label className="provider check">
          <input type="checkbox" checked={suggests} onChange={(e) => setSuggests(e.target.checked)} />
          <span>
            <b>다음 말 제안</b>
            <small>답이 끝나면 이어서 할 말을 짐작해 보입니다. 모델을 한 번 더 부릅니다.</small>
          </span>
        </label>
      )}
      <section>
        <h3>목록에 보일 작업 공간</h3>
        {(["agent", "mate"] as Space[]).map((s) => (
          <label key={s} className="check">
            <input type="checkbox" checked={!hidden.includes(s)} onChange={(e) => show(s, e.target.checked)} />
            <span>{SPACES[s]}</span>
          </label>
        ))}
        <p className="hint">숨겨도 예약과 임무는 계속됩니다.</p>
      </section>
      <div className="buttons">
        {!viewer && (
          <button onClick={props.onReport}>
            <MessageSquareWarning /> 문제 알리기
          </button>
        )}
        {afar && (
          <button onClick={() => void bridge.logout()}>
            <LogOut /> 로그아웃
          </button>
        )}
      </div>
    </div>
  );
}

function Notices(props: { now: notify.State; onChange: (now: notify.State) => void }) {
  const { now } = props;
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState("");
  const [problem, setProblem] = useState("");
  const attempt = async (work: () => Promise<void>) => {
    setBusy(true);
    setSaid("");
    setProblem("");
    try {
      await work();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setBusy(false);
    }
  };
  const change = (on: boolean) =>
    attempt(async () => {
      const next = await (on ? notify.allow() : notify.turnOff());
      props.onChange(next);
      if (next === "blocked") throw new Error(notify.BLOCKED);
    });
  if (now === "none") return <p className="hint">{bridge.signIn.afar ? "알림은 앱이 켜진 기기에서 받습니다." : "이 브라우저는 알림을 지원하지 않습니다."}</p>;
  return (
    <div className="page">
      <label className="provider check">
        <input type="checkbox" checked={now === "on"} disabled={busy} onChange={(e) => void change(e.target.checked)} />
        <span>
          <b>작업이 끝나거나 Pi가 물으면 알림 받기</b>
          <small>앱을 보고 있지 않을 때만 옵니다. 예약한 일과 Mate의 알림도 함께 켜고 끕니다.</small>
        </span>
      </label>
      {now === "on" && (
        <div className="buttons">
          <button disabled={busy} onClick={() => void attempt(async () => setSaid(await notify.test()))}>
            알림 시험
          </button>
        </div>
      )}
      {said && (
        <p className="hint" role="status">
          {said}
        </p>
      )}
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
    </div>
  );
}
