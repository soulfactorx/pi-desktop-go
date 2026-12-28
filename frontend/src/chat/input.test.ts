import { expect, test } from "vitest";
import { matches, timeAgo } from "../text";
import { completionAt, filePicks, fileText, findCommands, parse } from "./input";
import { withQuote } from "./quoting";
import { groupModels } from "./models";

test("what a text asks for", () => {
  expect(parse(" 안녕 ")).toEqual({ kind: "prompt", text: "안녕" });
  expect(parse("! ls -la")).toEqual({ kind: "bash", command: "ls -la", exclude: false });
  expect(parse("!!pwd")).toEqual({ kind: "bash", command: "pwd", exclude: true });
  expect(parse("!!!")).toEqual({ kind: "prompt", text: "!!!" });
  expect(parse("/compact 코드만\n남겨")).toEqual({ kind: "app", name: "compact", rest: "코드만\n남겨" });
  expect(parse("/compactor")).toEqual({ kind: "prompt", text: "/compactor" });
  expect(parse("/skill:x y")).toEqual({ kind: "prompt", text: "/skill:x y" });
});

test("where a list helps", () => {
  expect(completionAt("/co", 3)).toEqual({ start: 0, kind: "command", query: "co" });
  expect(completionAt("/co x", 5)).toBeUndefined();
  expect(completionAt("보기 @src/ma 끝", 9)).toEqual({ start: 3, kind: "file", query: "src/m" });
  expect(completionAt('@"내 문서/a b', 11)).toEqual({ start: 0, kind: "file", query: "내 문서/a b" });
  expect(completionAt("me@example.com", 14)).toBeUndefined();
});

test("files", () => {
  expect(fileText("src/main.go", "ma")).toBe("src/main.go ");
  expect(fileText("내 문서.md", "")).toBe('"내 문서.md" ');
  expect(fileText("src/", "s")).toBe("@src/");
  expect(fileText("src/", "src/")).toBe("src/ ");
  expect(filePicks("src/", ["src/a", "src/"])).toEqual(["src/", "src/a"]);
});

test("commands", () => {
  const c = (name: string, description = "") => ({ name, description, source: "x" });
  expect(findCommands([c("b", "about a"), c("desktop:tree"), c("ab"), c("aa")], "a").map((x) => x.name)).toEqual(["aa", "ab", "b"]);
});

test("models by provider, those used last first", () => {
  const models = Array.from({ length: 9 }, (_, i) => ({ id: `m${i}`, provider: i < 5 ? "p" : "q", rank: -i }));
  expect(groupModels(models, "", ["q/m7", "gone/x"]).map((g) => [g.label, g.models.length, g.models[0]!.id])).toEqual([
    ["최근 사용", 1, "m7"],
    ["p", 5, "m4"],
    ["q", 4, "m8"],
  ]);
  expect(groupModels(models, "q M6", []).map((g) => g.models.map((m) => m.id))).toEqual([["m6"]]);
});

test("texts", () => {
  expect(matches("b  a", ["xa", undefined, "B"])).toBe(true);
  const now = new Date(2026, 11, 25, 12).getTime();
  expect([0, 5, 90, 60 * 24 * 3, 60 * 24 * 30].map((m) => timeAgo(now - m * 60_000, now))).toEqual(["방금", "5분 전", "1시간 전", "3일 전", "11월 25일"]);
});

test("a quotation goes under what is written", () => {
  expect(withQuote("", " a\r\n\r\nb ")).toBe("> a\n>\n> b\n\n");
  expect(withQuote("앞 \n", "a")).toBe("앞\n\n> a\n\n");
  expect(withQuote("앞", "  ")).toBe("앞");
});
