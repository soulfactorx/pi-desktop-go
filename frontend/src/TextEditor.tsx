import { useEffect, useState } from "react";
import * as bridge from "./bridge";
import type { TextFile } from "./bridge";
import { parse } from "./json";
import { message } from "./text";

/** Edits one text file of a machine. */
export function TextEditor(props: {
  host: string;
  path: string;
  /** What a new one begins with */ first?: string;
  /** A file that is not Pi's: saved as it is, with nothing beside it */ own?: boolean;
  onSaved: () => void;
  onClose: () => void;
}) {
  const { host, path } = props;
  const [file, setFile] = useState<TextFile>();
  const [text, setText] = useState("");
  const [problem, setProblem] = useState("");
  const [saving, setSaving] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const first = props.first ?? "";
  useEffect(() => {
    bridge.readText(host, path).then(
      (f) => {
        setFile(f);
        setText(f.exists ? f.text : first);
      },
      (e) => setProblem(message(e)),
    );
  }, [host, path, first]);
  const changed = !!file && text !== (file.exists ? file.text : first);

  const save = async () => {
    setSaving(true);
    setProblem("");
    try {
      if (path.endsWith(".json") && !props.own) {
        try {
          parse(text);
        } catch (e) {
          throw new Error(`JSON 문법이 틀렸습니다: ${message(e)}`);
        }
      }
      await bridge.writeText(host, { path: file!.path, mark: file!.mark, text, noBackup: props.own });
      props.onSaved();
      props.onClose();
    } catch (e) {
      setProblem(message(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div className="page editor">
      <code>{file?.path ?? path}</code>
      <textarea aria-label="파일 내용" spellCheck={false} autoCapitalize="off" disabled={!file} value={text} onChange={(e) => setText(e.target.value)} />
      {problem && (
        <p className="problem" role="alert">
          {problem}
        </p>
      )}
      {file?.exists && !props.own && <p className="hint">저장하면 전의 것은 옆에 .bak으로 남습니다.</p>}
      <div className="actions">
        <button onClick={() => (changed && !leaving ? setLeaving(true) : props.onClose())}>{leaving ? "고친 것을 버리고 닫기" : "닫기"}</button>
        <button className="primary" disabled={saving || !file || (file.exists && !changed)} onClick={() => void save()}>
          저장
        </button>
      </div>
    </div>
  );
}
