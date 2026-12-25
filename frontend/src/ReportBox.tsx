import { useState } from "react";
import * as bridge from "./bridge";
import { Problem } from "./agent/parts";
import { Modal } from "./dialogs";
import { issue, issueUrl, noted, type Report } from "./report";
import { message } from "./text";

/** Asks what is wrong, shows all that would be said, and takes the user to GitHub with it. */
export function ReportBox(props: { host: string; about: Report["about"]; onClose: () => void }) {
  const [kind, setKind] = useState<Report["kind"]>("bug");
  const [title, setTitle] = useState("");
  const [text, setText] = useState("");
  const [troubles] = useState(() => [...noted()]);
  const [withTroubles, setWithTroubles] = useState(true);
  const [withLog, setWithLog] = useState(false);
  const [made, setMade] = useState<{ title: string; body: string }>();
  const [problem, setProblem] = useState("");
  const [copied, setCopied] = useState(false);

  const make = async () => {
    setProblem("");
    try {
      const log = withLog ? await bridge.hostLog(props.host) : "";
      setMade(issue({ kind, title, text, about: [...props.about, ["브라우저", navigator.userAgent]], troubles: withTroubles ? troubles : [], log }));
    } catch (e) {
      setProblem(message(e));
    }
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(made!.body);
      setCopied(true);
    } catch {
      setProblem("복사하지 못했습니다. 위의 글을 길게 눌러 모두 고르고 복사하세요.");
    }
  };
  const to = made && issueUrl(kind, made.title, made.body);
  return (
    <Modal label="문제 알리기" className="report" onClose={props.onClose}>
      <h2>문제 알리기</h2>
      <Problem text={problem} />
      {!made ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void make();
          }}
        >
          <select aria-label="종류" value={kind} onChange={(e) => setKind(e.target.value as Report["kind"])}>
            <option value="bug">안 되는 것이 있어요</option>
            <option value="idea">이렇게 되면 좋겠어요</option>
          </select>
          <label>
            한 줄로
            <input autoFocus required value={title} onChange={(e) => setTitle(e.target.value)} />
          </label>
          <label>
            {kind === "bug" ? "무엇을 했고, 어떻게 되었나요?" : "무엇을 바라나요?"}
            <textarea rows={5} value={text} onChange={(e) => setText(e.target.value)} />
          </label>
          {troubles.length > 0 && (
            <label className="check">
              <input type="checkbox" checked={withTroubles} onChange={(e) => setWithTroubles(e.target.checked)} />
              <span>이 화면에서 난 최근 오류 {troubles.length}개도 넣기</span>
            </label>
          )}
          <label className="check">
            <input type="checkbox" checked={withLog} onChange={(e) => setWithLog(e.target.checked)} />
            <span>프로그램 기록도 넣기 (작업 폴더의 이름이 들어 있습니다)</span>
          </label>
          <div className="actions">
            <button type="button" onClick={props.onClose}>
              취소
            </button>
            <button className="primary">보낼 글 보기</button>
          </div>
        </form>
      ) : (
        <>
          <p className="hint">GitHub에 올리면 누구나 볼 수 있습니다. 키·메일·IP 주소로 보이는 것과 사용자 이름은 가렸지만, 남은 것이 없는지 읽어 보고 고치세요. 아직 아무 데도 보내지 않았습니다.</p>
          <input aria-label="제목" value={made.title} onChange={(e) => setMade({ ...made, title: e.target.value })} />
          <textarea aria-label="보낼 글" rows={12} value={made.body} onChange={(e) => (setMade({ ...made, body: e.target.value }), setCopied(false))} />
          {!to!.whole && <p className="hint">글이 길어 GitHub에 함께 넘기지 못합니다. 먼저 복사하고, 열린 화면의 본문에 붙여 넣으세요.</p>}
          <div className="actions">
            <button onClick={() => (setMade(undefined), setCopied(false))}>뒤로</button>
            <button className={to!.whole || copied ? "" : "primary"} onClick={() => void copy()}>
              {copied ? "복사했습니다" : "글 복사"}
            </button>
            <button className={to!.whole || copied ? "primary" : ""} onClick={() => bridge.openUrl(to!.url)}>
              GitHub에서 열기
            </button>
          </div>
        </>
      )}
    </Modal>
  );
}
