import { useCallback, useEffect, useMemo, useState } from "react";
import * as bridge from "./bridge";
import type { ModelName, PiStatus } from "./bridge";
import { FolderSelect } from "./FolderSelect";
import { inFolder, type Json } from "./json";
import { changeJson, readJson } from "./json-file";
import { COMMON, fields, fromText, toText, valueAt, withValue, type Field } from "./settings-form";
import { TextEditor } from "./TextEditor";
import { matches, message } from "./text";

/** Pi's settings: the user's, or those of one project. Each is saved as it is changed. */
export function Settings(props: { host: string; status: PiStatus; folders: string[] }) {
  const { host, status } = props;
  /** The project's folder; empty: the user's own */
  const [folder, setFolder] = useState("");
  const [schema, setSchema] = useState<Json>();
  const [data, setData] = useState<Json>();
  const [models, setModels] = useState<ModelName[]>([]);
  const [query, setQuery] = useState("");
  const [problem, setProblem] = useState("");
  const [editing, setEditing] = useState(false);
  const path = folder ? inFolder(folder, ".pi", "settings.json") : inFolder(status.data.agentDir, "settings.json");
  const pi = status.pi!.packageDir;

  useEffect(() => {
    readJson(host, inFolder(pi, "schemas", "settings.schema.json")).then((s) => setSchema(s.data), (e) => setProblem(message(e)));
    bridge.piModels(host).then(setModels, () => {});
  }, [host, pi]);
  const load = useCallback(() => {
    setProblem("");
    setData(undefined);
    readJson(host, path).then((s) => setData(s.data), (e) => setProblem(message(e)));
  }, [host, path]);
  useEffect(load, [load]);

  const all = useMemo(() => (schema ? fields(schema) : []), [schema]);
  const change = async (field: Field, value: unknown) => {
    setProblem("");
    try {
      setData(
        await changeJson(host, path, (now) => {
          const next = withValue(now, field.path, value);
          // Pi reads the two together.
          const [key] = field.path;
          const own = key === "defaultModel" && models.filter((m) => m.id === value);
          if (own && own.length > 0 && !own.some((m) => m.provider === next.defaultProvider)) next.defaultProvider = own[0]!.provider;
          if (key === "defaultProvider" && next.defaultModel && !models.some((m) => m.provider === value && m.id === next.defaultModel)) delete next.defaultModel;
          return next;
        }),
      );
    } catch (e) {
      setProblem(message(e));
    }
  };

  if (editing) return <TextEditor host={host} path={path} first={"{\n}\n"} onSaved={load} onClose={() => setEditing(false)} />;

  const shown = all.filter((f) => matches(query, [f.path.join("."), COMMON[f.path.join(".")], f.description]));
  const common = shown.filter((f) => COMMON[f.path.join(".")]);
  const others = shown.filter((f) => !COMMON[f.path.join(".")]);
  const suggestions = (f: Field): string[] => {
    if (f.path[0] === "defaultProvider") return [...new Set(models.map((m) => m.provider))];
    if (f.path[0] !== "defaultModel") return [];
    const own = models.filter((m) => m.provider === data?.defaultProvider);
    return [...new Set((own.length > 0 ? own : models).map((m) => m.id))];
  };
  const row = (f: Field) => <Row key={`${path} ${f.path.join(".")}`} field={f} value={valueAt(data, f.path)} suggestions={suggestions(f)} onChange={(v) => void change(f, v)} />;
  return (
    <div className="page">
      <div className="pair">
        <FolderSelect label="어디의 설정" folders={props.folders} value={folder} onChange={setFolder} />
        <button onClick={() => setEditing(true)}>파일 고치기</button>
      </div>
      <input type="search" aria-label="설정 찾기" placeholder="설정 찾기" value={query} onChange={(e) => setQuery(e.target.value)} />
      <p className="hint">
        바꾸면 바로 저장되고, 새로 여는 대화부터 쓰입니다. {folder && "이 폴더를 믿을 때만 쓰이고, 모든 폴더의 설정보다 앞섭니다."}
      </p>
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {data && (
        <>
          {common.map(row)}
          {others.length > 0 && (
            <details open={!!query || undefined}>
              <summary>그 밖의 설정 {others.length}가지 (Pi의 설명 그대로)</summary>
              {others.map(row)}
            </details>
          )}
        </>
      )}
    </div>
  );
}

function Row(props: { field: Field; value: unknown; suggestions: string[]; onChange: (value: unknown) => void }) {
  const { field, value, suggestions } = props;
  const name = field.path.join(".");
  const [text, setText] = useState(toText(value));
  const [wrong, setWrong] = useState("");
  useEffect(() => setText(toText(value)), [value]);
  const usual = field.fallback === undefined ? "정하지 않음" : `기본값 (${shown(field.fallback)})`;
  const commit = () => {
    setWrong("");
    if (text === toText(value)) return;
    try {
      props.onChange(fromText(field, text));
    } catch (e) {
      setWrong(message(e));
    }
  };
  // A setting an older or newer Pi wrote can have a value that isn't among them.
  const choices: unknown[] = field.type ? suggestions : field.options;
  const all = value === undefined || choices.some((c) => c === value) ? choices : [...choices, value];
  return (
    <label className="setting">
      <span>
        <b>{COMMON[name] ?? name}</b>
        {COMMON[name] ? <small>{name}</small> : field.description && <small>{field.description}</small>}
      </span>
      {choices.length > 0 ? (
        <select value={all.indexOf(value)} onChange={(e) => props.onChange(e.target.value === "-1" ? undefined : all[Number(e.target.value)])}>
          <option value={-1}>{usual}</option>
          {all.map((c, i) => (
            <option key={i} value={i}>
              {shown(c)}
            </option>
          ))}
        </select>
      ) : field.list ? (
        <textarea rows={Math.max(2, text.split("\n").length)} placeholder="한 줄에 하나씩" value={text} onChange={(e) => setText(e.target.value)} onBlur={commit} />
      ) : (
        <input
          inputMode={field.type === "number" && field.options.length === 0 ? "decimal" : undefined}
          autoCapitalize="off"
          spellCheck={false}
          placeholder={[usual, ...field.options.map(String)].join(" · ")}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => e.key === "Enter" && !e.nativeEvent.isComposing && commit()}
        />
      )}
      {wrong && <span className="problem">{wrong}</span>}
    </label>
  );
}

const shown = (value: unknown) => (value === true ? "켬" : value === false ? "끔" : toText(value));
