import { CornerLeftUp, FileText, Folder, House, Image, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import * as bridge from "./bridge";
import type { FileEntry, FileList, FileUsage } from "./bridge";
import { copy } from "./clipboard";
import { AskText, Menu, Modal, type MenuItem } from "./dialogs";
import { inFolder } from "./json";
import { TextEditor } from "./TextEditor";
import { fileSize, matches, message, timeAgo } from "./text";

const PICTURE: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
};
const pictureType = (name: string) => PICTURE[name.split(".").at(-1)!.toLowerCase()];
const LARGEST_PICTURE = 30 << 20;

/** The files of a machine: to look at, edit, bring, take and put in order. */
export function Files(props: { host: string; at: string; onOpen: (cwd: string) => void; onTerminal: (cwd: string) => void; onClose: () => void }) {
  const { host } = props;
  const [list, setList] = useState<FileList>();
  const [typed, setTyped] = useState(props.at);
  const [query, setQuery] = useState("");
  const [hidden, setHidden] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  /** What waits to be put into the folder that is gone to */
  const [carried, setCarried] = useState<{ what: "copy" | "move"; paths: string[] }>();
  const [asking, setAsking] = useState<{ label: string; value: string; answer: (text: string) => void }>();
  const [erasing, setErasing] = useState<string[]>();
  const [usage, setUsage] = useState<FileUsage>();
  const [editing, setEditing] = useState("");
  const [picture, setPicture] = useState<{ name: string; url: string }>();
  const [doing, setDoing] = useState("");
  const [said, setSaid] = useState("");
  const [problem, setProblem] = useState("");
  const [over, setOver] = useState(false);
  const chooser = useRef<HTMLInputElement>(null);
  const latest = useRef(0);

  const go = useCallback(
    async (path: string) => {
      const mine = ++latest.current;
      setProblem("");
      try {
        const found = await bridge.files(host, path);
        if (mine !== latest.current) return;
        setList(found);
        setTyped(found.path);
        setChosen((now) => now.filter((p) => found.files.some((f) => f.path === p)));
      } catch (e) {
        if (mine === latest.current) setProblem(message(e));
      }
    },
    [host],
  );
  useEffect(() => void go(props.at), [go, props.at]);
  useEffect(() => () => void (picture && URL.revokeObjectURL(picture.url)), [picture]);
  const enter = (path: string) => {
    setQuery("");
    setUsage(undefined);
    setSaid("");
    void go(path);
  };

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
  const change = (what: string, value: bridge.FileChange) =>
    attempt(what, async () => {
      try {
        await bridge.changeFiles(host, value);
      } finally {
        const reason = await go(list!.path).then(() => "");
        if (reason) setProblem(reason);
      }
    });

  const open = (f: FileEntry) => {
    if (f.dir) return enter(f.path);
    const type = pictureType(f.name);
    if (type && f.size <= LARGEST_PICTURE)
      return void attempt("여는 중…", async () => setPicture({ name: f.name, url: URL.createObjectURL(await bridge.readFile(host, f, type)) }));
    setEditing(f.path);
  };
  const bring = (picked: File[]) =>
    void attempt("올리는 중…", async () => {
      for (const file of picked) {
        const id = await bridge.moveIn(host, file, (part) => setDoing(`${file.name} 올리는 중… ${Math.round(part * 100)}%`));
        await bridge.changeFiles(host, { what: "put", name: id, to: inFolder(list!.path, file.name) });
      }
      await go(list!.path);
      setSaid(`${picked.length}개를 올렸습니다`);
    });
  const carry = (what: "copy" | "move", paths: string[]) => {
    setCarried({ what, paths });
    setChosen([]);
    setSaid("");
  };

  if (editing)
    return (
      <Modal label="파일" className="wide-box manage" onClose={() => setEditing("")}>
        <TextEditor host={host} path={editing} own onSaved={() => void go(list!.path)} onClose={() => setEditing("")} />
      </Modal>
    );

  const shown = list?.files.filter((f) => (hidden || !f.name.startsWith(".")) && matches(query, [f.name]));
  const unseen = hidden ? 0 : (list?.files.filter((f) => f.name.startsWith(".")).length ?? 0);
  const sizeOf = (f: FileEntry) => (f.dir ? usage && fileSize(usage.sizes[f.name] ?? 0) : fileSize(f.size));
  const menu = (f: FileEntry): MenuItem[] => [
    ...(f.dir
      ? [
          { label: "이 폴더에서 대화", run: () => props.onOpen(f.path) },
          { label: "이 폴더에서 터미널", run: () => props.onTerminal(f.path) },
        ]
      : [
          { label: "글로 열기", run: () => setEditing(f.path) },
          {
            label: "내려받기",
            run: () =>
              void attempt("받는 중…", async () => setSaid(`저장했습니다: ${await bridge.saveFile(host, f, (part) => setDoing(`받는 중… ${Math.round(part * 100)}%`))}`)),
          },
        ]),
    {
      label: "이름 바꾸기",
      run: () =>
        setAsking({ label: "새 이름", value: f.name, answer: (name) => name && name !== f.name && void change("바꾸는 중…", { what: "name", paths: [f.path], name }) }),
    },
    { label: "복사", run: () => carry("copy", [f.path]) },
    { label: "옮기기", run: () => carry("move", [f.path]) },
    { label: "경로 복사", run: () => void copy(f.path).then((ok) => setSaid(ok ? "경로를 복사했습니다" : f.path)) },
    { label: "지우기", run: () => setErasing([f.path]) },
  ];
  const busy = !!doing || !list;
  return (
    <Modal label="파일" className="wide-box manage" onClose={props.onClose}>
      <header>
        <h2>파일</h2>
        <button className="ghost" aria-label="닫기" onClick={props.onClose}>
          <X />
        </button>
      </header>
      <div
        className={`page files${over ? " over" : ""}`}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes("Files")) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (!busy && e.dataTransfer.files.length > 0) bring([...e.dataTransfer.files]);
        }}
      >
        <form
          className="pair"
          onSubmit={(e) => {
            e.preventDefault();
            enter(typed);
          }}
        >
          <button type="button" aria-label="위 폴더" title="위 폴더" disabled={!list?.parent} onClick={() => enter(list!.parent!)}>
            <CornerLeftUp />
          </button>
          <button type="button" aria-label="홈 폴더" title="홈 폴더" onClick={() => enter("")}>
            <House />
          </button>
          <input aria-label="폴더 경로" value={typed} spellCheck={false} autoCapitalize="off" onChange={(e) => setTyped(e.target.value)} />
          <button>이동</button>
        </form>
        <div className="buttons">
          <button disabled={busy} onClick={() => props.onOpen(list!.path)}>
            여기서 대화
          </button>
          <button disabled={busy} onClick={() => chooser.current!.click()}>
            올리기
          </button>
          <button
            disabled={busy}
            onClick={() => setAsking({ label: "새 폴더 이름", value: "", answer: (name) => name && void change("만드는 중…", { what: "folder", to: list!.path, name }) })}
          >
            새 폴더
          </button>
          <button
            disabled={busy}
            onClick={() => setAsking({ label: "새 파일 이름", value: "", answer: (name) => name && void change("만드는 중…", { what: "file", to: list!.path, name }) })}
          >
            새 파일
          </button>
          <button disabled={busy} onClick={() => void attempt("크기를 세는 중…", async () => setUsage(await bridge.fileUsage(host, list!.path)))}>
            폴더 크기
          </button>
        </div>
        <input ref={chooser} type="file" multiple hidden aria-label="올릴 파일" onChange={(e) => (bring([...(e.target.files ?? [])]), (e.target.value = ""))} />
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
        {carried && (
          <div className="carried">
            <span>
              {carried.paths.length}개를 {carried.what === "copy" ? "복사" : "옮기기"} 위해 들고 있습니다. 둘 폴더로 가세요.
            </span>
            <span className="buttons">
              <button onClick={() => setCarried(undefined)}>그만두기</button>
              <button
                className="primary"
                disabled={busy}
                onClick={() => {
                  void change(carried.what === "copy" ? "복사하는 중…" : "옮기는 중…", { ...carried, to: list!.path });
                  setCarried(undefined);
                }}
              >
                여기에 두기
              </button>
            </span>
          </div>
        )}
        {chosen.length > 0 && (
          <div className="carried">
            <span>{chosen.length}개를 골랐습니다</span>
            <span className="buttons">
              <button onClick={() => setChosen([])}>고르지 않기</button>
              <button onClick={() => carry("copy", chosen)}>복사</button>
              <button onClick={() => carry("move", chosen)}>옮기기</button>
              <button onClick={() => setErasing(chosen)}>지우기</button>
            </span>
          </div>
        )}
        {usage && (
          <details>
            <summary>
              모두 {fileSize(usage.total)}
              {usage.partial && " (너무 많아 일부만 셌습니다)"}. 큰 파일 {usage.largest.length}개
            </summary>
            {usage.largest.map((f) => (
              <button key={f.path} className="provider row" onClick={() => enter(f.path.slice(0, -f.name.length).replace(/(.)[\\/]$/, "$1"))}>
                <span>
                  {f.name}
                  <small>{f.path}</small>
                </span>
                {fileSize(f.size)}
              </button>
            ))}
          </details>
        )}
        {(list?.files.length ?? 0) > 12 && (
          <input type="search" aria-label="이 폴더에서 찾기" placeholder="이 폴더에서 찾기" value={query} onChange={(e) => setQuery(e.target.value)} />
        )}
        <div role="list" aria-label="파일 목록">
          {shown?.map((f) => (
            <div key={f.path} role="listitem" className="file">
              <input
                type="checkbox"
                aria-label={`${f.name} 고르기`}
                checked={chosen.includes(f.path)}
                onChange={(e) => setChosen(e.target.checked ? [...chosen, f.path] : chosen.filter((p) => p !== f.path))}
              />
              <button disabled={!!doing} onClick={() => open(f)}>
                {f.dir ? <Folder className="folder" /> : pictureType(f.name) ? <Image /> : <FileText />}
                <span>
                  {f.name}
                  <small>{[sizeOf(f), f.modified > 0 && timeAgo(f.modified), f.link && "링크"].filter(Boolean).join(" · ")}</small>
                </span>
              </button>
              <Menu label={`${f.name} 메뉴`} items={menu(f)} />
            </div>
          ))}
        </div>
        {shown?.length === 0 && <p className="hint">{query ? "찾은 것이 없습니다." : "빈 폴더입니다."}</p>}
        {list?.truncated && <p className="hint">너무 많아 앞의 {list.files.length.toLocaleString()}개만 보입니다.</p>}
        {(unseen > 0 || hidden) && (
          <label className="check">
            <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
            <span>숨은 파일도 보기{unseen > 0 && ` (${unseen}개)`}</span>
          </label>
        )}
      </div>
      {asking && (
        <AskText
          label={asking.label}
          value={asking.value}
          onClose={() => setAsking(undefined)}
          onAnswer={(text) => {
            setAsking(undefined);
            asking.answer(text);
          }}
        />
      )}
      {erasing && (
        <Modal label="지우기" onClose={() => setErasing(undefined)}>
          <p>
            {erasing.length === 1 ? <b>{erasing[0]}</b> : <b>{erasing.length}개</b>}를 지울까요? 폴더는 안에 든 것까지 지워지고, <b>되살릴 수 없습니다.</b>
          </p>
          <div className="actions">
            <button onClick={() => setErasing(undefined)}>취소</button>
            <button
              className="primary"
              onClick={() => {
                setErasing(undefined);
                void change("지우는 중…", { what: "erase", paths: erasing });
              }}
            >
              지우기
            </button>
          </div>
        </Modal>
      )}
      {picture && (
        <Modal label={picture.name} className="wide-box" onClose={() => setPicture(undefined)}>
          <img className="whole" src={picture.url} alt={picture.name} />
          <div className="actions">
            <button onClick={() => setPicture(undefined)}>닫기</button>
          </div>
        </Modal>
      )}
    </Modal>
  );
}
