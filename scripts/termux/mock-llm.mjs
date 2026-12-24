// A model for the test: answers every prompt with the same words, as OpenAI's API streams them.
import { createServer } from "node:http";

createServer((request, response) => {
  request.resume().on("end", () => {
    response.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (delta, finish_reason = null) =>
      response.write(`data: ${JSON.stringify({ id: "x", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason }] })}\n\n`);
    send({ role: "assistant", content: "" });
    for (const word of ["휴대폰에서 ", "답합니다"]) send({ content: word });
    send({}, "stop");
    response.end("data: [DONE]\n\n");
  });
}).listen(18080, "127.0.0.1");
