// Stands in for `pi --mode rpc`: enough of it for the screens, and always the same.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline";

if (process.argv[2] === "install" || process.argv[2] === "remove") {
  const file = join(process.env.PI_CODING_AGENT_DIR, "settings.json");
  const settings = existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};
  const others = (settings.packages ?? []).filter((p) => p !== process.argv[3]);
  writeFileSync(file, JSON.stringify({ ...settings, packages: process.argv[2] === "install" ? [...others, process.argv[3]] : others }));
  process.exit(0);
}

if (process.argv[2] === "update") {
  const file = join(import.meta.dirname, "package.json");
  writeFileSync(file, readFileSync(file, "utf8").replace('"1.0.0"', '"1.1.0"'));
  console.log("updated");
  process.exit(0);
}

if (process.argv.includes("-p")) {
  console.log(process.argv.at(-1).includes("User: 고쳐줘") ? "테스트도 돌려줘" : "NONE");
  process.exit(0);
}

if (!process.argv.includes("--mode")) {
  console.log(`Pi 화면: ${process.argv.includes("--session") ? "이어진 대화" : "새 대화"}`);
  await new Promise((r) => setTimeout(r, 60_000));
  process.exit(0);
}

const out = (record) => process.stdout.write(JSON.stringify(record) + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const messages = [];
let stop = false;
const answers = new Map();
let model = { id: "one", name: "모델 하나", provider: "fake", input: ["text"] };
const models = [model, { id: "two", name: "모델 둘", provider: "fake", input: ["text"] }];
let thinking = "medium";
let name = "";
let compacts = true;
const argument = (flag) => process.argv[process.argv.indexOf(flag) + 1];

// Conversations are kept as Pi keeps them, so that the app's list has them.
const dir = join(process.env.PI_CODING_AGENT_DIR ?? "/fake", "sessions", `--${process.cwd().replace(/^\//, "").replace(/\//g, "-")}--`);
let file = process.argv.includes("--session") ? argument("--session") : join(dir, `${process.pid}.jsonl`);
const source = process.argv.includes("--fork") ? argument("--fork") : file;
if (existsSync(source)) {
  for (const line of readFileSync(source, "utf8").trim().split("\n").slice(1)) {
    const entry = JSON.parse(line);
    if (entry.type === "message") messages.push(entry.message);
    if (entry.type === "session_info") name = entry.name;
  }
}
const save = () => {
  if (!process.env.PI_CODING_AGENT_DIR) return;
  mkdirSync(dir, { recursive: true });
  const header = { type: "session", version: 3, id: String(process.pid), timestamp: new Date().toISOString(), cwd: process.cwd() };
  const entries = messages.map((message, i) => ({ type: "message", id: `e${i}`, parentId: i ? `e${i - 1}` : null, message }));
  writeFileSync(file, [header, ...entries, { type: "session_info", name }].map((e) => JSON.stringify(e)).join("\n") + "\n");
};

const add = (message) => {
  out({ type: "message_start", message: message.role === "assistant" ? { ...message, content: [] } : message });
};
const finish = (message) => {
  messages.push(message);
  save();
  out({ type: "message_end", message });
};

async function say(text, ms) {
  const message = { role: "assistant", content: [{ type: "text", text }], stopReason: "stop", timestamp: Date.now() };
  add(message);
  let said = "";
  for (const word of text.match(/\S+\s*/g)) {
    if (stop) return finish({ ...message, content: [{ type: "text", text: said }], stopReason: "aborted" });
    said += word;
    out({ type: "message_update", assistantMessageEvent: { type: "text_delta", contentIndex: 0, delta: word } });
    await sleep(ms);
  }
  finish(message);
}

async function prompt(text, images = []) {
  stop = false;
  out({ type: "agent_start" });
  const message = { role: "user", content: [{ type: "text", text }, ...images], timestamp: Date.now() };
  add(message);
  finish(message);
  if (text === "세기" || text === "count") await say(Array.from({ length: 60 }, (_, i) => `n${i}`).join(" "), 40);
  else if (text === "HTML") await say(`<img src="/api/call/Version" onerror="document.title='뚫림'"> ![그림](https://example.com/x.png) [밖](javascript:alert(1)) **굵게**`, 5);
  else if (text === "질문") {
    const reply = await new Promise((resolve) => {
      answers.set("q1", resolve);
      out({ type: "extension_ui_request", id: "q1", method: "select", title: "어느 쪽?", options: ["왼쪽", "오른쪽"] });
    });
    await say(`고른 것: ${reply.value ?? "없음"}`, 5);
  } else if (text === "승인") {
    const reply = await new Promise((resolve) => {
      answers.set("q2", resolve);
      const options = ["이번만 허용", "이 세션에서 계속 허용: npm test*", "항상 허용: npm test*", "거부"];
      out({ type: "extension_ui_request", id: "q2", method: "select", title: "[승인 요청] bash · 실행 · 명령 실행\nnpm test", options });
    });
    await say(`답: ${reply.value}, ${process.env.PI_DESKTOP_AGENT_HOME ? "agent" : "pi"}`, 5);
  } else if (text === "오류") {
    out({ type: "auto_retry_start", attempt: 1, maxAttempts: 3, delayMs: 2000, errorMessage: "529" });
    await sleep(500);
    out({ type: "auto_retry_end", success: false, attempt: 1, finalError: "529" });
  } else if (text === "죽어") {
    process.stderr.write("fake-pi: 일부러 끝냄\n");
    process.exit(7);
  } else await say(`메아리: ${text}${images.length ? ` (이미지 ${images.length}장)` : ""}`, 10);
  out({ type: "agent_settled" });
}

createInterface({ input: process.stdin })
  .on("close", () => process.exit(0))
  .on("line", (line) => {
    const c = JSON.parse(line);
    const answer = (data) => out({ id: c.id, type: "response", command: c.type, success: true, data });
    if (c.type === "extension_ui_response") answers.get(c.id)?.(c);
    else if (c.type === "get_state") answer({ sessionFile: file, sessionName: name, model, thinkingLevel: thinking, autoCompactionEnabled: compacts });
    else if (c.type === "get_available_thinking_levels") answer({ levels: ["off", "medium", "high"] });
    else if (c.type === "get_session_stats") answer({ cost: 0.5, contextUsage: { tokens: 1000, contextWindow: 200000, percent: 12.4 } });
    else if (c.type === "get_commands") answer({ commands: [{ name: "skill:그림", description: "그림을 그립니다", source: "skill" }, { name: "desktop:tree", source: "extension" }, { name: "desktop:reload", source: "extension" }] });
    else if (c.type === "get_available_models") answer({ models });
    else if (c.type === "set_model") {
      model = models.find((m) => m.id === c.modelId);
      answer(model);
    } else if (c.type === "set_thinking_level") {
      thinking = c.level;
      answer();
    } else if (c.type === "set_session_name") {
      name = c.name;
      save();
      answer();
    } else if (c.type === "set_auto_compaction") {
      compacts = c.enabled;
      answer();
    } else if (c.type === "export_html") {
      writeFileSync(c.outputPath, `<!doctype html><title>${name}</title>${messages.length}`);
      answer({ path: c.outputPath });
    } else if (c.type === "clone") {
      file = join(dir, `${process.pid}-clone.jsonl`);
      save();
      answer({ cancelled: false });
    } else if (c.type === "bash") {
      answers.set("bash", () => answer({ output: "", cancelled: true, truncated: false }));
    } else if (c.type === "abort_bash") {
      answers.get("bash")();
      answer();
    } else if (c.type === "get_tree") {
      const nodes = messages.map((message, i) => ({ entry: { type: "message", id: `e${i}`, parentId: i ? `e${i - 1}` : null, timestamp: String(i).padStart(4, "0"), message }, children: [] }));
      nodes.forEach((n, i) => i && nodes[i - 1].children.push(n));
      answer({ tree: nodes.slice(0, 1), leafId: messages.length ? `e${messages.length - 1}` : null });
    } else if (c.type === "fork" || (c.type === "prompt" && c.message.startsWith("/desktop:tree "))) {
      const target = c.entryId ?? JSON.parse(c.message.slice(14)).target;
      const at = Number(target.slice(1));
      if (c.type === "fork") file = join(dir, `${process.pid}-${at}.jsonl`);
      messages.length = messages[at].role === "user" ? at : at + 1;
      save();
      answer({ cancelled: false });
    }
    else if (c.type === "compact") {
      out({ type: "compaction_start", reason: "manual" });
      out({ type: "compaction_end", reason: "manual", result: { tokensBefore: 1000, estimatedTokensAfter: 200, summary: `요약했습니다: ${c.customInstructions}` } });
      answer({});
    } else if (c.type === "get_messages") answer({ messages });
    else if (c.type === "abort") {
      stop = true;
      answer();
    } else if (c.type === "prompt") {
      answer();
      void prompt(c.message, c.images);
    } else out({ id: c.id, type: "response", command: c.type, success: false, error: `모르는 명령 ${c.type}` });
  });
