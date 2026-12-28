import { ChevronLeft } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import * as bridge from "./bridge";
import type { MarketDetail, MarketPackage } from "./bridge";
import { openUrl } from "./bridge";
import { Markdown } from "./chat/Markdown";
import { FolderSelect } from "./FolderSelect";
import { Github } from "./Github";
import { KINDS } from "./Resources";
import { message, timeAgo } from "./text";

/** What others made for Pi. */
export function Market(props: { host: string; agentDir: string; folders: string[]; onPackage: (args: string[], cwd: string) => void }) {
  const [from, setFrom] = useState<"npm" | "github">("npm");
  return (
    <>
      <div className="spaces" role="radiogroup" aria-label="어디에서">
        <button role="radio" aria-checked={from === "npm"} onClick={() => setFrom("npm")}>
          npm 패키지
        </button>
        <button role="radio" aria-checked={from === "github"} onClick={() => setFrom("github")}>
          GitHub의 스킬·프롬프트
        </button>
      </div>
      {from === "npm" ? <Packages {...props} /> : <Github {...props} />}
    </>
  );
}

/** The packages for Pi on npm: to find, read about, and install. */
function Packages(props: { host: string; folders: string[]; onPackage: (args: string[], cwd: string) => void }) {
  const { host } = props;
  const [query, setQuery] = useState("");
  const [found, setFound] = useState<MarketPackage[]>();
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState("");
  const [detail, setDetail] = useState<MarketDetail>();
  const [folder, setFolder] = useState("");
  /** "" goes with the newest, also later */
  const [version, setVersion] = useState("");
  const [installed, setInstalled] = useState<string[]>([]);

  const search = useCallback(async (text: string, from: number) => {
    setLoading(true);
    setProblem("");
    try {
      const page = await bridge.searchPackages(text, from);
      setFound((all) => (from ? [...(all ?? []), ...page.packages] : page.packages));
      setTotal(page.total);
    } catch (e) {
      setProblem(message(e));
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => void search("", 0), [search]);
  useEffect(() => {
    bridge.resources(host, folder).then(
      (r) => setInstalled(r.packages.map((p) => p.source)),
      () => setInstalled([]),
    );
  }, [host, folder]);
  const has = (name: string) => installed.some((s) => s === `npm:${name}` || s.startsWith(`npm:${name}@`));

  const open = async (name: string) => {
    setLoading(true);
    setProblem("");
    try {
      setDetail(await bridge.packageDetail(name));
      setVersion("");
    } catch (e) {
      setProblem(message(e));
    } finally {
      setLoading(false);
    }
  };
  const trouble = problem && (
    <p className="problem" role="alert">
      {problem}
    </p>
  );
  if (detail) {
    const runs = !detail.kinds || detail.kinds.includes("extensions");
    return (
      <div className="page">
        <div className="buttons">
          <button onClick={() => setDetail(undefined)}><ChevronLeft /> 목록</button>
        </div>
        <h2>
          {detail.name} <small className="hint">{detail.version}</small>
        </h2>
        <p>
          {detail.kinds ? `들어 있는 것: ${detail.kinds.map((k) => KINDS[k].title).join(", ")}` : "무엇이 들어 있는지 패키지가 밝히지 않았습니다."}
          {detail.license && ` · ${detail.license}`}
        </p>
        {(runs || detail.scripts) && (
          <p className="problem">
            {runs && "확장은 이 컴퓨터에서 무엇이든 실행할 수 있습니다. 만든 사람과 소스를 보고, 믿을 때만 설치하세요. "}
            {detail.scripts && "설치할 때 실행되는 스크립트도 들어 있습니다."}
          </p>
        )}
        <div className="pair">
          <FolderSelect label="어디에 설치" folders={props.folders} value={folder} onChange={setFolder} />
          {!has(detail.name) && detail.versions && (
            <label>
              버전
              <select value={version} onChange={(e) => setVersion(e.target.value)}>
                <option value="">최신 (업데이트를 따라감)</option>
                {detail.versions.map((v) => (
                  <option key={v} value={v}>
                    {v}에 고정
                  </option>
                ))}
              </select>
            </label>
          )}
          {has(detail.name) ? (
            <button onClick={() => props.onPackage(["remove", installed.find((s) => s.startsWith(`npm:${detail.name}`))!, ...(folder ? ["--local"] : [])], folder)}>제거</button>
          ) : (
            <button className="primary" onClick={() => props.onPackage(["install", `npm:${detail.name}${version && `@${version}`}`, ...(folder ? ["--local"] : [])], folder)}>
              설치
            </button>
          )}
        </div>
        <button className="link" onClick={() => openUrl(`https://www.npmjs.com/package/${detail.name}`)}>
          npm에서 보기
        </button>
        {detail.readme && <Markdown text={detail.readme} />}
      </div>
    );
  }
  return (
    <div className="page">
      <form
        className="pair"
        onSubmit={(e) => {
          e.preventDefault();
          void search(query, 0);
        }}
      >
        <input type="search" aria-label="패키지 찾기" placeholder="패키지 찾기" value={query} onChange={(e) => setQuery(e.target.value)} />
        <button className="primary">찾기</button>
      </form>
      {trouble}
      {found?.map((p) => (
        <button key={p.name} className="package" onClick={() => void open(p.name)}>
          <b>{p.name}</b> {has(p.name) && <span className="good">설치됨</span>}
          <small>{p.description}</small>
          <small>
            {[p.publisher, p.downloads && `한 달에 ${p.downloads.toLocaleString()}번 받음`, p.updated && timeAgo(Date.parse(p.updated))].filter(Boolean).join(" · ")}
          </small>
        </button>
      ))}
      {found?.length === 0 && <p className="hint">찾은 것이 없습니다.</p>}
      {loading && <p className="hint">불러오는 중…</p>}
      {!loading && found && found.length < total && found.length > 0 && <button onClick={() => void search(query, found.length)}>더 보기</button>}
    </div>
  );
}
