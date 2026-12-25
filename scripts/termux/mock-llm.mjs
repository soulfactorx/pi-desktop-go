// A model for the test: answers every prompt with the same words, as OpenAI's API streams them.
// "실행해: <command>" has it call bash first, "고쳐: <file>" write to that file.
// It is Telegram too: what is posted to /say reaches the bot, /said tells what the bot sent.
import { createServer } from "node:http";

const updates = [];
const said = [];

function telegram(method, params, response) {
  const answer = (result) => response.end(JSON.stringify({ ok: true, result }));
  if (method === "getMe") return answer({ id: 1, is_bot: true, username: "mate_bot" });
  if (method !== "getUpdates") return answer({ message_id: said.push(params) });
  // The bot asks and waits; this one looks again soon.
  const fresh = updates.filter((u) => u.update_id >= (params.offset ?? 0));
  setTimeout(() => answer(fresh), fresh.length ? 0 : 300);
}

createServer((request, response) => {
  let body = "";
  request.on("data", (d) => (body += d)).on("end", () => {
    if (request.url === "/said") return response.end(JSON.stringify(said));
    if (request.url === "/say") {
      updates.push({ update_id: updates.length + 1, message: { message_id: updates.length + 1, chat: { id: 7, type: "private", first_name: "나" }, text: body } });
      return response.end();
    }
    if (request.url.startsWith("/bot")) return telegram(request.url.split("/").pop(), JSON.parse(body || "{}"), response);
    const last = JSON.parse(body || "{}").messages?.at(-1);
    const asked = last?.role === "user" ? JSON.stringify(last.content).replace(/["\]}]+$/, "") : "";
    const command = /실행해: (.+)/.exec(asked)?.[1];
    const file = /고쳐: ([\w.]+)/.exec(asked)?.[1];
    const tool = command ? { name: "bash", arguments: JSON.stringify({ command }) } : file && { name: "write", arguments: JSON.stringify({ path: file, content: "고침\n" }) };
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (delta, finish_reason = null) =>
      response.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    send({ role: "assistant", content: "" });
    if (tool) {
      send({ tool_calls: [{ index: 0, id: "c1", type: "function", function: tool }] });
      send({}, "tool_calls");
      return response.end("data: [DONE]\n\n");
    }
    for (const word of ["휴대폰에서 ", "답합니다"]) send({ content: word });
    send({}, "stop");
    response.end("data: [DONE]\n\n");
  });
}).listen(18080, "127.0.0.1");
