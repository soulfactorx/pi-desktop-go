// A model for the test: answers every prompt with the same words, as OpenAI's API streams them.
// "실행해: <command>" has it call bash first.
import { createServer } from "node:http";

createServer((request, response) => {
  let body = "";
  request.on("data", (d) => (body += d)).on("end", () => {
    const last = JSON.parse(body || "{}").messages?.at(-1);
    const command = last?.role === "user" && /실행해: (.+)/.exec(JSON.stringify(last.content).replace(/["\]}]+$/, ""))?.[1];
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (delta, finish_reason = null) =>
      response.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    send({ role: "assistant", content: "" });
    if (command) {
      send({ tool_calls: [{ index: 0, id: "c1", type: "function", function: { name: "bash", arguments: JSON.stringify({ command }) } }] });
      send({}, "tool_calls");
      return response.end("data: [DONE]\n\n");
    }
    for (const word of ["휴대폰에서 ", "답합니다"]) send({ content: word });
    send({}, "stop");
    response.end("data: [DONE]\n\n");
  });
}).listen(18080, "127.0.0.1");
