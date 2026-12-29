import { ArrowLeftRight, Blocks, ChartNoAxesColumn, Cpu, FlaskConical, KeyRound, Package, SlidersHorizontal, Store } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Usage } from "./agent/Usage";
import * as bridge from "./bridge";
import type { HostEntry, PiStatus } from "./bridge";
import { Compare } from "./Compare";
import { Tabbed } from "./dialogs";
import { Market } from "./Market";
import { Models } from "./Models";
import { PiVersion } from "./PiVersion";
import { Playground } from "./Playground";
import { Resources } from "./Resources";
import { Settings } from "./Settings";
import { SignIn } from "./SignIn";
import { message } from "./text";

export const TABS = {
  pi: "Pi",
  login: "로그인",
  models: "내 모델",
  settings: "설정",
  resources: "확장·스킬",
  market: "둘러보기",
  compare: "복사",
  usage: "사용량",
  code: "SDK 실험",
};
export type Tab = keyof typeof TABS;
const ICONS: Record<Tab, ReactNode> = {
  pi: <Package />,
  login: <KeyRound />,
  models: <Cpu />,
  settings: <SlidersHorizontal />,
  resources: <Blocks />,
  market: <Store />,
  compare: <ArrowLeftRight />,
  usage: <ChartNoAxesColumn />,
  code: <FlaskConical />,
};
const PAGES = Object.fromEntries((Object.keys(TABS) as Tab[]).map((t) => [t, { name: TABS[t], icon: ICONS[t] }])) as Record<Tab, { name: string; icon: ReactNode }>;

/** Pi's own matters on one machine: its version, sign-ins, models, settings and what is added to it. */
export function PiPanel(props: {
  host: string;
  tab: Tab;
  status: PiStatus;
  onTab: (tab: Tab) => void;
  onInstall: (kind: "install" | "update", args?: string[]) => void;
  onPiScreen: () => void;
  /** Folders that conversations are in, the latest first */
  folders: string[];
  hosts: HostEntry[];
  onModelsChanged: () => void;
  /** Runs Pi with these, in a terminal */
  onPackage: (args: string[], cwd: string) => void;
  onClose: () => void;
}) {
  const { tab, status } = props;
  return (
    <Tabbed label="Pi 관리" tabs={PAGES} tab={tab} onTab={props.onTab} onClose={props.onClose}>
      {tab === "pi" && <Version host={props.host} status={status} onInstall={props.onInstall} />}
      {tab !== "pi" && !(status.pi && status.node.ok) && <p className="hint">먼저 Pi를 설치하세요.</p>}
      {status.pi && status.node.ok && (
        <>
          {tab === "login" && <SignIn host={props.host} onChanged={props.onModelsChanged} onPiScreen={props.onPiScreen} />}
          {tab === "models" && <Models host={props.host} status={status} onChanged={props.onModelsChanged} />}
          {tab === "settings" && <Settings host={props.host} status={status} folders={props.folders} />}
          {tab === "resources" && (
            <Resources host={props.host} hosts={props.hosts} status={status} folders={props.folders} onPackage={props.onPackage} onMarket={() => props.onTab("market")} />
          )}
          {tab === "market" && <Market host={props.host} agentDir={status.data.agentDir} folders={props.folders} onPackage={props.onPackage} />}
          {tab === "compare" && <Compare host={props.host} hosts={props.hosts} />}
          {tab === "usage" && <Usage host={props.host} of="pi" />}
          {tab === "code" && <Playground host={props.host} folders={props.folders} />}
        </>
      )}
    </Tabbed>
  );
}

function Version(props: { host: string; status: PiStatus; onInstall: (kind: "install" | "update", args?: string[]) => void }) {
  const { pi, node, piError, install } = props.status;
  const [latest, setLatest] = useState<string>();
  const [problem, setProblem] = useState("");
  useEffect(() => {
    bridge.piLatest(props.host).then(
      (l) => setLatest(l.version),
      (e) => setProblem(message(e)),
    );
  }, [props.host]);
  if (!pi || !node.ok) {
    return (
      <div className="page">
        <p className="problem">{piError || node.error}</p>
        {install && (
          <p className="hint">
            누르면 터미널에서 <code>{install}</code> 을 실행합니다.
          </p>
        )}
        <div className="actions">
          <button className="primary" onClick={() => props.onInstall("install")}>
            Pi 설치
          </button>
        </div>
      </div>
    );
  }
  const old = latest !== undefined && latest !== pi.version;
  return (
    <div className="page">
      <dl>
        <dt>설치된 버전</dt>
        <dd>{pi.version}</dd>
        <dt>새 버전</dt>
        <dd>{latest === undefined ? problem || "확인하는 중…" : old ? latest : "지금 버전이 가장 새것입니다"}</dd>
        <dt>Pi 위치</dt>
        <dd>
          <code>{pi.packageDir}</code>
        </dd>
        <dt>Node.js</dt>
        <dd>
          {node.version} <code>{node.path}</code>
        </dd>
      </dl>
      {old && (
        <>
          <p className="hint">터미널에서 Pi가 스스로 업데이트합니다. 열어 둔 대화는 닫았다가 다시 열어야 새 버전으로 합니다. 하던 작업이 있으면 끝난 뒤에 하세요.</p>
          <div className="actions">
            <button className="primary" onClick={() => props.onInstall("update")}>
              Pi 업데이트
            </button>
          </div>
        </>
      )}
      <PiVersion host={props.host} version={pi.version} dir={props.status.data.agentDir} onChange={(args) => props.onInstall("install", args)} />
    </div>
  );
}
