import { useCallback, useEffect, useState } from "react";
import * as bridge from "./bridge";
import type { HostEntry, PiStatus, Resource, ResourceKind, ResourceList } from "./bridge";
import { CopiedFrom } from "./CopiedFrom";
import { AskText } from "./dialogs";
import { NewPackage } from "./NewPackage";
import { FolderSelect } from "./FolderSelect";
import { inFolder } from "./json";
import { TextEditor } from "./TextEditor";
import { message } from "./text";

interface Kind {
  title: string;
  about: string;
  /** The file a new one is, in the folder of its kind */
  file: (name: string) => string[];
  first: (name: string) => string;
}

export const KINDS: Record<ResourceKind, Kind> = {
  skills: {
    title: "스킬",
    about: "Pi가 필요할 때 스스로 읽는 일하는 방법입니다.",
    file: (name) => [name, "SKILL.md"],
    first: (name) => `---\nname: ${name}\ndescription: 언제 이 스킬을 쓰는지 한 문장으로 적습니다.\n---\n\n# ${name}\n\n여기에 일하는 순서를 적습니다.\n`,
  },
  prompts: {
    title: "프롬프트",
    about: "대화에서 /이름 으로 넣는 글입니다. $1, $2, $@ 자리에 뒤에 쓴 말이 들어갑니다.",
    file: (name) => [`${name}.md`],
    first: () => "---\ndescription: 목록에 보일 설명\n---\n\n$@\n",
  },
  extensions: {
    title: "확장",
    about: "Pi에 도구와 명령을 더하는 프로그램입니다. 이 컴퓨터에서 무엇이든 할 수 있으니 아는 것만 켜세요.",
    file: (name) => [`${name}.ts`],
    first: (name) =>
      `import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";\n\nexport default function (pi: ExtensionAPI) {\n  pi.registerCommand("${name}", {\n    description: "설명",\n    handler: async (args, ctx) => {\n      ctx.ui.notify("안녕하세요", "info");\n    },\n  });\n}\n`,
  },
  themes: { title: "테마", about: "터미널의 Pi 화면에 쓰이는 색입니다.", file: (name) => [`${name}.json`], first: () => "{\n}\n" },
};

/** What Pi loads: instructions, skills, prompts, extensions, and the packages they come in. */
export function Resources(props: { host: string; hosts: HostEntry[]; status: PiStatus; folders: string[]; onPackage: (args: string[], cwd: string) => void; onMarket: () => void }) {
  const { host, status, onPackage } = props;
  const [folder, setFolder] = useState("");
  const [list, setList] = useState<ResourceList>();
  const [copies, setCopies] = useState<bridge.Copy[]>([]);
  useEffect(() => void bridge.copies(host).then(setCopies, () => {}), [host]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState("");
  const [removing, setRemoving] = useState("");
  const [naming, setNaming] = useState<ResourceKind>();
  const [adding, setAdding] = useState(false);
  /** Where ~ is, once a package is to be made there */
  const [packing, setPacking] = useState("");
  const [editing, setEditing] = useState<{ path: string; first?: string }>();
  const [changed, setChanged] = useState(false);

  const load = useCallback(() => bridge.resources(host, folder).then(setList, (e) => setProblem(message(e))), [host, folder]);
  useEffect(() => {
    setList(undefined);
    setProblem("");
    void load();
  }, [load]);

  const change = async (what: string, work: () => Promise<void>) => {
    setProblem("");
    setBusy(what);
    try {
      await work();
      setChanged(true);
      setRemoving("");
      await load();
    } catch (e) {
      await load();
      setProblem(message(e));
    } finally {
      setBusy("");
    }
  };

  if (editing)
    return (
      <TextEditor
        host={host}
        path={editing.path}
        first={editing.first}
        onSaved={() => {
          setChanged(true);
          void load();
        }}
        onClose={() => setEditing(undefined)}
      />
    );

  if (packing)
    return (
      <NewPackage
        host={host}
        home={packing}
        mine={list?.items.filter((r) => !r.builtin && !r.package) ?? []}
        onInstall={(dir) => onPackage(["install", dir], "")}
        onClose={() => setPacking("")}
      />
    );

  const copyOf = (r: Resource) => copies.find((c) => c.root === r.root);
  const base = folder ? inFolder(folder, ".pi") : status.data.agentDir;
  const local = folder ? ["--local"] : [];
  const create = (kind: ResourceKind, name: string) => {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) return setProblem("이름은 영어 소문자, 숫자, - 로 지으세요");
    setProblem("");
    setEditing({ path: inFolder(base, kind, ...KINDS[kind].file(name)), first: KINDS[kind].first(name) });
  };
  const row = (r: Resource) => (
    <div key={r.path} className="provider">
      <label className="check">
        <input
          type="checkbox"
          checked={r.enabled}
          disabled={!!busy}
          onChange={(e) => {
            const on = e.target.checked;
            setList({ ...list!, items: list!.items.map((i) => (i === r ? { ...r, enabled: on } : i)) });
            void change(r.path, () => bridge.switchResource(host, { cwd: folder, kind: r.kind, path: r.path, on }));
          }}
        />
        <span>
          <b>{r.name}</b>
          {r.description && <small>{r.description}</small>}
          {copyOf(r) && <CopiedFrom copy={copyOf(r)!} hosts={props.hosts} />}
          {(r.builtin || r.package) && <small>{r.builtin ? "Pi에 들어 있음" : r.package}</small>}
        </span>
      </label>
      {!r.builtin && !r.package && (
        <span className="buttons">
          {removing === r.path ? (
            <>
              <button onClick={() => setRemoving("")}>두기</button>
              <button className="primary" disabled={!!busy} onClick={() => void change(r.path, () => bridge.removeResource(host, r.root))}>
                정말 지우기
              </button>
            </>
          ) : (
            <>
              <button onClick={() => setEditing({ path: r.path })}>고치기</button>
              <button onClick={() => setRemoving(r.path)}>지우기</button>
            </>
          )}
        </span>
      )}
    </div>
  );
  return (
    <div className="page">
      <FolderSelect label="어디의 확장과 스킬" folders={props.folders} value={folder} onChange={setFolder} />
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {changed && <p className="hint">바꾼 것은 새로 여는 대화부터 쓰입니다. 열린 대화에서는 /reload 를 보내세요.</p>}
      <section aria-label="지침">
        <h3>지침 (AGENTS.md)</h3>
        <div className="provider">
          <span className="hint">{folder ? "이 폴더에서 일할 때" : "어디서 일하든"} Pi가 늘 따르는 글입니다.</span>
          <button onClick={() => setEditing({ path: inFolder(folder || status.data.agentDir, "AGENTS.md") })}>고치기</button>
        </div>
      </section>
      {!list && !problem && <p className="hint">불러오는 중…</p>}
      {list && (
        <>
          <section aria-label="패키지">
            <h3>패키지</h3>
            <p className="hint">다른 사람이 만든 확장, 스킬, 프롬프트의 묶음입니다.</p>
            {list.packages.map((p) => (
              <div key={p.source} className="provider">
                <span>
                  <b>{p.source}</b>
                  {!p.installed && <small>아직 설치되지 않았습니다</small>}
                </span>
                <button onClick={() => onPackage(["remove", p.source, ...local], folder)}>제거</button>
              </div>
            ))}
            <div className="buttons">
              <button onClick={props.onMarket}>둘러보기</button>
              <button onClick={() => setAdding(true)}>주소로 설치</button>
              <button
                onClick={() =>
                  void bridge.files(host, "").then(
                    (f) => setPacking(f.home),
                    (e) => setProblem(message(e)),
                  )
                }
              >
                내 패키지 만들기
              </button>
              {list.packages.length > 0 && <button onClick={() => onPackage(["update", "--extensions"], folder)}>모두 업데이트</button>}
            </div>
          </section>
          {!!list.over?.length && (
            <section aria-label="이 폴더에서만 고르기">
              <h3>이 폴더에서만 고르기</h3>
              <p className="hint">어디서나 쓰는 패키지의 것을 이 폴더에서만 다르게 켜고 끕니다.</p>
              {[...new Set(list.over.map((o) => o.package))].map((source) => {
                const its = list.over!.filter((o) => o.package === source);
                return (
                  <details key={source} open={its[0]!.changed}>
                    <summary>{source}</summary>
                    {its.map((o) => (
                      <label key={o.kind + o.path} className="check">
                        <input
                          type="checkbox"
                          checked={o.enabled}
                          disabled={!!busy}
                          onChange={(e) => {
                            const on = e.target.checked;
                            setList({ ...list, over: list.over!.map((x) => (x === o ? { ...o, enabled: on } : x)) });
                            void change(o.path, () => bridge.switchResource(host, { cwd: folder, kind: o.kind, path: o.path, on }));
                          }}
                        />
                        <span>
                          {o.name} <span className="hint">{KINDS[o.kind].title}</span>
                        </span>
                      </label>
                    ))}
                    {its[0]!.changed && (
                      <div className="buttons">
                        <button disabled={!!busy} onClick={() => void change(source, () => bridge.switchResource(host, { cwd: folder, kind: "", path: source, on: false }))}>
                          다른 곳과 같게
                        </button>
                      </div>
                    )}
                  </details>
                );
              })}
            </section>
          )}
          {(Object.keys(KINDS) as ResourceKind[]).map((kind) => (
            <section key={kind} aria-label={KINDS[kind].title}>
              <h3>{KINDS[kind].title}</h3>
              <p className="hint">{KINDS[kind].about}</p>
              {list.items.filter((r) => r.kind === kind).map(row)}
              <div className="buttons">
                <button onClick={() => setNaming(kind)}>새 {KINDS[kind].title} 만들기</button>
              </div>
            </section>
          ))}
        </>
      )}
      {naming && (
        <AskText
          label="이름 (영어 소문자, 숫자, -)"
          value=""
          onClose={() => setNaming(undefined)}
          onAnswer={(name) => {
            setNaming(undefined);
            if (name) create(naming, name);
          }}
        />
      )}
      {adding && (
        <AskText
          label="npm:이름, git:github.com/누구/무엇, 또는 폴더 경로"
          value=""
          onClose={() => setAdding(false)}
          onAnswer={(source) => {
            setAdding(false);
            if (source && !source.startsWith("-")) onPackage(["install", source, ...local], folder);
          }}
        />
      )}
    </div>
  );
}
