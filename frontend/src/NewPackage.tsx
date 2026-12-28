import { useState } from "react";
import * as bridge from "./bridge";
import type { Resource } from "./bridge";
import { inFolder } from "./json";
import { KINDS } from "./Resources";
import { message } from "./text";

const GIVEN = { "@earendil-works/pi-coding-agent": "*", "@earendil-works/pi-ai": "*", typebox: "*" }; // Pi brings these

const readme = (name: string, about: string, dir: string) =>
  `# ${name}\n\n${about}\n\n## 쓰기\n\n이 폴더를 그대로 설치하면 고친 것이 바로 쓰입니다.\n\n    pi install ${dir}\n\n## 나누기\n\n- git 저장소에 올리면 \`pi install git:github.com/<계정>/${name}\` 으로 설치합니다.\n- npm에 올리면(\`npm publish\`) \`pi install npm:${name}\` 으로 설치합니다. \`pi-package\` 키워드가 있어 둘러보기에서도 찾을 수 있습니다.\n`;

/** Puts the user's own extensions, skills and prompts in a package, to share or to keep together. */
export function NewPackage(props: { host: string; home: string; mine: Resource[]; onInstall: (dir: string) => void; onClose: () => void }) {
  const { host } = props;
  const [name, setName] = useState("");
  const [about, setAbout] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [doing, setDoing] = useState(false);
  const [problem, setProblem] = useState("");
  const [made, setMade] = useState("");
  const dir = inFolder(props.home, "pi-packages", name || "이름");

  const make = async () => {
    setDoing(true);
    setProblem("");
    try {
      if ((await bridge.readText(host, inFolder(dir, "package.json"))).exists) throw new Error(`이미 있습니다: ${dir}`);
      const items = props.mine.filter((r) => chosen.includes(r.path));
      const write = (file: string, text: string) => bridge.writeText(host, { path: inFolder(dir, file), text, mark: "", noBackup: true });
      const said = about.trim() || `${name} Pi 패키지`;
      const manifest = {
        name,
        version: "0.1.0",
        description: said,
        keywords: ["pi-package"],
        license: "MIT",
        type: "module",
        files: ["extensions", "skills", "prompts", "themes", "README.md"],
        ...(items.some((r) => r.kind === "extensions") ? { peerDependencies: GIVEN } : {}),
      };
      await write("package.json", `${JSON.stringify(manifest, null, 2)}\n`);
      await write("README.md", readme(name, said, dir));
      await write(".gitignore", "node_modules/\n");
      for (const kind of new Set(items.map((r) => r.kind))) {
        await bridge.changeFiles(host, { what: "folder", to: dir, name: kind });
        await bridge.changeFiles(host, { what: "copy", paths: items.filter((r) => r.kind === kind).map((r) => r.root), to: inFolder(dir, kind) });
      }
      setMade(dir);
    } catch (e) {
      setProblem(message(e));
    }
    setDoing(false);
  };
  if (made)
    return (
      <div className="page">
        <p role="status">
          <b>{made}</b>에 만들었습니다.
        </p>
        <p className="hint">설치하면 이 폴더의 것을 그대로 씁니다. 넣은 것의 원본은 그대로 있으니, 두 번 읽히지 않게 원본은 끄거나 지우세요.</p>
        <div className="actions">
          <button onClick={props.onClose}>닫기</button>
          <button className="primary" onClick={() => props.onInstall(made)}>
            설치
          </button>
        </div>
      </div>
    );
  const fits = /^[a-z0-9][a-z0-9._-]*$/.test(name);
  return (
    <form
      className="page"
      onSubmit={(e) => {
        e.preventDefault();
        if (fits && !doing) void make();
      }}
    >
      <h2>내 패키지 만들기</h2>
      <p className="hint">만든 확장, 스킬, 프롬프트를 한 폴더에 묶습니다. 다른 컴퓨터나 다른 사람에게 그대로 나눌 수 있습니다.</p>
      <label>
        이름 (영어 소문자, 숫자, -)
        <input autoFocus autoCapitalize="off" spellCheck={false} value={name} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        설명
        <input value={about} onChange={(e) => setAbout(e.target.value)} />
      </label>
      {props.mine.length > 0 && <h3>넣을 것</h3>}
      {props.mine.map((r) => (
        <label key={r.path} className="check">
          <input
            type="checkbox"
            checked={chosen.includes(r.path)}
            onChange={(e) => setChosen(e.target.checked ? [...chosen, r.path] : chosen.filter((p) => p !== r.path))}
          />
          <span>
            {r.name} <small>{KINDS[r.kind].title}</small>
          </span>
        </label>
      ))}
      <p className="hint">{dir}</p>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      <div className="actions">
        <button type="button" onClick={props.onClose}>
          취소
        </button>
        <button className="primary" disabled={!fits || doing}>
          만들기
        </button>
      </div>
    </form>
  );
}
