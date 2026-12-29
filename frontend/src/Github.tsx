import { ChevronLeft } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import * as bridge from "./bridge";
import { openUrl, type GithubInstall, type GithubItem, type GithubRepo, type Imported } from "./bridge";
import { Markdown } from "./chat/Markdown";
import { FolderSelect } from "./FolderSelect";
import { inFolder } from "./json";
import { KINDS } from "./Resources";
import { fileSize, message, timeAgo } from "./text";

const FIRST = ["anthropics/skills", "badlogic/pi-skills"];
const SCRIPT = /\.(sh|bash|py|js|mjs|cjs|ts|rb|pl|ps1|bat|cmd)$/i;
const sizeOf = (item: GithubItem) => fileSize(item.files.reduce((sum, f) => sum + f.size, 0));
const nameOf = (path: string) => path.split(/[\\/]/).at(-1)!;

/** Single skills and prompts out of a public repository on GitHub. */
export function Github(props: { host: string; agentDir: string; folders: string[] }) {
  const { host } = props;
  const [text, setText] = useState("");
  const [found, setFound] = useState<GithubRepo & { items: GithubItem[]; truncated?: boolean }>();
  const [item, setItem] = useState<GithubItem>();
  const [mine, setMine] = useState<Imported[]>([]);
  const [newer, setNewer] = useState<Record<string, GithubInstall | "same">>({});
  const [removing, setRemoving] = useState("");
  const [doing, setDoing] = useState("");
  const [problem, setProblem] = useState("");
  const [said, setSaid] = useState("");

  const load = useCallback(() => bridge.imports(host).then(setMine, (e) => setProblem(message(e))), [host]);
  useEffect(() => void load(), [load]);
  const attempt = async (what: string, work: () => Promise<unknown>) => {
    setProblem("");
    setSaid("");
    setDoing(what);
    try {
      await work();
    } catch (e) {
      setProblem(message(e));
    }
    setDoing("");
  };
  const browse = (what: string) => {
    setText(what);
    void attempt("읽는 중…", async () => setFound(await bridge.githubBrowse(what)));
  };
  const check = () =>
    attempt("확인하는 중…", async () => {
      const now: typeof newer = {};
      for (const i of mine) now[i.root] = (await bridge.githubNewer(i)) ?? "same";
      setNewer(now);
      if (Object.values(now).every((n) => n === "same")) setSaid("모두 가장 새것입니다");
    });
  const install = async (what: GithubInstall) => {
    await bridge.githubImport(host, what);
    setNewer((now) => ({ ...now, [what.root]: "same" }));
    await load();
    setSaid("새로 여는 대화부터 쓰입니다. 열린 대화에서는 /reload 를 보내세요.");
  };
  const status = (
    <>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {(doing || said) && (
        <p className="hint" role="status">
          {doing || said}
        </p>
      )}
    </>
  );
  if (item && found)
    return (
      <Preview
        {...props}
        repo={found}
        item={item}
        busy={!!doing}
        onInstall={(root) =>
          void attempt("가져오는 중…", async () => {
            const { owner, repo, ref, sha } = found;
            await install({ repo: { owner, repo, ref, sha }, item, root });
            setItem(undefined);
          })
        }
        onBack={() => {
          setProblem("");
          setItem(undefined);
        }}
      >
        {status}
      </Preview>
    );
  return (
    <div className="page">
      <form
        className="pair"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) browse(text);
        }}
      >
        <input
          aria-label="GitHub 저장소"
          placeholder="저장소 (owner/repo 또는 주소)"
          autoCapitalize="off"
          spellCheck={false}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="primary" disabled={!!doing}>
          열기
        </button>
      </form>
      {!found && (
        <div className="buttons">
          {FIRST.map((r) => (
            <button key={r} disabled={!!doing} onClick={() => browse(r)}>
              {r}
            </button>
          ))}
        </div>
      )}
      {status}
      {found && (
        <section aria-label="저장소에 있는 것">
          <h3>
            {found.owner}/{found.repo} · {found.sha.slice(0, 7)}
          </h3>
          {found.truncated && <p className="hint">저장소가 커서 일부만 읽었습니다.</p>}
          {found.items.map((i) => (
            <button key={i.path} className="package" onClick={() => (setSaid(""), setItem(i))}>
              <b>{i.kind === "prompts" ? `/${i.name}` : i.name}</b>{" "}
              {mine.some((m) => m.repo.owner === found.owner && m.repo.repo === found.repo && m.path === i.path) && <span className="good">가져옴</span>}
              <small>
                {KINDS[i.kind].title} · {i.path} · 파일 {i.files.length}개, {sizeOf(i)}
              </small>
            </button>
          ))}
          {found.items.length === 0 && <p className="hint">스킬(SKILL.md)이나 prompts 폴더의 프롬프트가 없습니다.</p>}
        </section>
      )}
      {mine.length > 0 && (
        <section aria-label="가져온 것">
          <h3>가져온 것</h3>
          {mine.map((i) => {
            const next = newer[i.root];
            return (
              <div key={i.root} className="provider">
                <span>
                  <b>{nameOf(i.root)}</b>
                  <small>
                    {i.repo.owner}/{i.repo.repo}
                    {i.path !== "." && `/${i.path}`} · {timeAgo(i.at)}
                    {i.missing && " · 지워짐"}
                    {i.edited && " · 여기서 고침"}
                  </small>
                </span>
                <span className="buttons">
                  {removing === i.root ? (
                    <>
                      <button onClick={() => setRemoving("")}>두기</button>
                      <button
                        className="primary"
                        disabled={!!doing}
                        onClick={() =>
                          void attempt("지우는 중…", async () => {
                            await bridge.removeImport(host, i.root);
                            setRemoving("");
                            await load();
                          })
                        }
                      >
                        정말 지우기
                      </button>
                    </>
                  ) : (
                    <>
                      {next && next !== "same" && (
                        <button className="primary" disabled={!!doing} onClick={() => void attempt("업데이트하는 중…", () => install(next))}>
                          {i.edited ? "고친 것을 버리고 업데이트" : "업데이트"}
                        </button>
                      )}
                      {next === "same" && <small className="good">새것</small>}
                      <button onClick={() => setRemoving(i.root)}>지우기</button>
                    </>
                  )}
                </span>
              </div>
            );
          })}
          <div className="buttons">
            <button disabled={!!doing} onClick={() => void check()}>
              업데이트 확인
            </button>
          </div>
          <p className="hint">바꾸거나 지우면 전의 것은 앱의 trash 폴더로 갑니다.</p>
        </section>
      )}
    </div>
  );
}

function Preview(props: {
  agentDir: string;
  folders: string[];
  repo: GithubRepo;
  item: GithubItem;
  busy: boolean;
  onInstall: (root: string) => void;
  onBack: () => void;
  children: React.ReactNode;
}) {
  const { repo, item } = props;
  const [text, setText] = useState<string>();
  const [name, setName] = useState(item.name.toLowerCase().replace(/[^a-z0-9가-힣_-]+/g, "-"));
  const [folder, setFolder] = useState("");
  const [wrong, setWrong] = useState("");
  const skill = item.kind === "skills";
  const main = skill ? [item.path === "." ? "" : `${item.path}/`, item.files.find((f) => f.name.toLowerCase() === "skill.md")!.name].join("") : item.path;
  useEffect(() => {
    bridge.githubText(repo, main).then(setText, (e) => setWrong(message(e)));
  }, [repo, main]);
  const scripts = item.files.filter((f) => f.runs || SCRIPT.test(f.name));
  const [, meta, body] = /^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/.exec(text ?? "") ?? [undefined, "", text];
  const fits = /^[a-z0-9가-힣][a-z0-9가-힣_-]*$/.test(name);
  return (
    <div className="page">
      <div className="buttons">
        <button onClick={props.onBack}><ChevronLeft /> 목록</button>
      </div>
      <h2>{skill ? item.name : `/${item.name}`}</h2>
      <button className="link" onClick={() => openUrl(`https://github.com/${repo.owner}/${repo.repo}/tree/${repo.sha}/${item.path === "." ? "" : item.path}`)}>
        {repo.owner}/{repo.repo}/{item.path === "." ? "" : item.path}
      </button>
      <p className={scripts.length > 0 ? "problem" : "hint"}>
        {skill ? "스킬은 Pi가 따르는 지침입니다. 아래의 내용을 읽고, 만든 사람을 믿을 때만 가져오세요." : `대화에서 /${name} 으로 넣는 글입니다.`}
        {scripts.length > 0 &&
          ` Pi가 실행할 수 있는 스크립트도 ${scripts.length}개 있습니다: ${scripts
            .slice(0, 6)
            .map((s) => s.name)
            .join(", ")}${scripts.length > 6 ? " …" : ""}`}
      </p>
      <div className="pair">
        <input aria-label="가져올 이름" value={name} autoCapitalize="off" spellCheck={false} onChange={(e) => setName(e.target.value)} />
        <FolderSelect label="어디에 둘지" folders={props.folders} value={folder} onChange={setFolder} />
        <button
          className="primary"
          disabled={props.busy || !fits || text === undefined}
          onClick={() => props.onInstall(inFolder(folder ? inFolder(folder, ".pi") : props.agentDir, item.kind, skill ? name : `${name}.md`))}
        >
          가져오기
        </button>
      </div>
      {!fits && <p className="hint">이름은 영어 소문자, 숫자, 한글, -, _ 로 지으세요.</p>}
      {props.children}
      {wrong && <p className="problem">{wrong}</p>}
      {text === undefined && !wrong && <p className="hint">불러오는 중…</p>}
      {meta && <pre>{meta}</pre>}
      {body && <Markdown text={body} />}
    </div>
  );
}
