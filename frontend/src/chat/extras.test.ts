import { expect, test } from "vitest";
import type { ChatItem } from "./chat-state";
import { kindOf, quoteFile } from "./images";
import { extensionRoots } from "./dev";
import { talkOf } from "./next";
import { clock, frameTimes } from "./video";

test("a text file goes in a fence that it can't end", async () => {
  expect(kindOf({ type: "", name: "a.MOV" })).toBe("video");
  expect(kindOf({ type: "image/png", name: "a" })).toBe("image");
  expect(await quoteFile(new File(["a\n```\nb\n"], "x.md"))).toBe("x.md:\n````\na\n```\nb\n````");
  await expect(quoteFile(new File([new Uint8Array([0xff, 0xfe, 0])], "x.bin"))).rejects.toThrow("글 파일이 아닙니다");
});

test("frames of a video", () => {
  expect(frameTimes(60, 3)).toEqual([10, 30, 50]);
  expect(frameTimes(Infinity, 3)).toEqual([0]);
  expect([clock(7.9), clock(3723)]).toEqual(["0:07", "1:02:03"]);
});

test("extensions to watch", () => {
  const found = [
    { kind: "extensions", root: "/a/extensions/x.ts", path: "/a/extensions/x.ts" },
    { kind: "extensions", root: "/else/y", path: "/else/y/index.ts" },
    { kind: "extensions", root: "/n/z", path: "/n/z/z.ts", package: "npm:z" },
    { kind: "skills", root: "/s", path: "/s/SKILL.md" },
  ];
  expect(extensionRoots(found, "/w", "/a")).toEqual(["/a/extensions", "/w/.pi/extensions", "/else/y"]);
});

test("the end of a talk", () => {
  const items = [
    { kind: "user", key: "1", text: "해줘" },
    { kind: "tool", key: "2" },
    {
      kind: "assistant",
      key: "3",
      done: true,
      blocks: [
        { type: "thinking", text: "음" },
        { type: "text", text: "했습니다" },
      ],
    },
  ] as unknown as ChatItem[];
  expect(talkOf(items)).toBe("User: 해줘\n\nAgent: 했습니다");
});
