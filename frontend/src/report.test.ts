import { expect, test } from "vitest";
import { issue, issueUrl, redact } from "./report";

test("what looks secret or personal is taken out", () => {
  const secrets = ["sk-ant-abcdefghijklmnop1234", "ghp_abcdefghijklmnopqrstuvwx", "hunter22", "me@example.org", "192.168.0.7", "someone"];
  const out = redact(`키 ${secrets[0]} ${secrets[1]} password: "${secrets[2]}" ${secrets[3]} http://${secrets[4]}:4317 /home/${secrets[5]}/일/a.txt C:\\Users\\${secrets[5]}\\b`);
  for (const s of secrets) expect(out).not.toContain(s);
  expect(out).toContain("/일/a.txt");
  expect(redact("http://127.0.0.1:4317 v0.1.33")).toBe("http://127.0.0.1:4317 v0.1.33");
});

test("an issue has all parts redacted, and a long one goes without its body", () => {
  const r = { kind: "bug" as const, title: "a@b.kr 안 됨", text: "```\n코드\n```", about: [["앱", "0.1.1"]] as Array<[string, string]>, troubles: [{ at: 0, text: "token=abcdef123" }], log: "cwd=/home/someone/x ``` " };
  const { title, body } = issue(r);
  expect(title).toBe("[버그] <메일 숨김> 안 됨");
  expect(body).not.toMatch(/abcdef123|someone/);
  expect(body).toContain("````\ncwd=");
  expect(new URL(issueUrl("bug", title, body).url).searchParams.get("body")).toBe(body);
  const long = issueUrl("idea", title, "가".repeat(1000));
  expect(long.whole).toBe(false);
  expect(long.url.length).toBeLessThan(7000);
});
