// Stands in for `pi --mode rpc`: enough of it for the screens, and always the same.
import { createInterface } from "node:readline";

const out = (record) => process.stdout.write(JSON.stringify(record) + "\n");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const messages = [];
let stop = false;
const answers = new Map();

const add = (message) => {
  out({ type: "message_start", message: message.role === "assistant" ? { ...message, content: [] } : message });
};
const finish = (message) => {
  messages.push(message);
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

async function prompt(text) {
  stop = false;
  out({ type: "agent_start" });
  const message = { role: "user", content: [{ type: "text", text }], timestamp: Date.now() };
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
  } else if (text === "죽어") {
    process.stderr.write("fake-pi: 일부러 끝냄\n");
    process.exit(7);
  } else await say(`메아리: ${text}`, 10);
  out({ type: "agent_settled" });
}

createInterface({ input: process.stdin })
  .on("close", () => process.exit(0))
  .on("line", (line) => {
    const c = JSON.parse(line);
    const answer = (data) => out({ id: c.id, type: "response", command: c.type, success: true, data });
    if (c.type === "extension_ui_response") answers.get(c.id)?.(c);
    else if (c.type === "get_state") answer({ sessionFile: "/fake/session.jsonl" });
    else if (c.type === "get_messages") answer({ messages });
    else if (c.type === "abort") {
      stop = true;
      answer();
    } else if (c.type === "prompt") {
      answer();
      void prompt(c.message);
    } else out({ id: c.id, type: "response", command: c.type, success: false, error: `모르는 명령 ${c.type}` });
  });
