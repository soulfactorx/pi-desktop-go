import { memo, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import rehypeHighlight from "rehype-highlight";
import remarkGfm from "remark-gfm";
import { openUrl } from "../bridge";
import { copy } from "../clipboard";

const isWeb = (url: string | undefined): url is string => /^https?:\/\//i.test(url ?? "");

/**
 * What the model writes is not to be trusted: HTML in it stays text, links
 * open outside of the app, and pictures are links, for loading one tells its
 * server that and when the answer was read.
 */
const components: Components = {
  a: ({ href, children }) => (isWeb(href) ? <WebLink url={href}>{children}</WebLink> : <span>{children}</span>),
  img: ({ src, alt }) =>
    typeof src === "string" && isWeb(src) ? <WebLink url={src}>🖼 {alt || src}</WebLink> : <span>[이미지: {alt || "?"}]</span>,
  pre: ({ children }) => <Code>{children}</Code>,
  table: ({ children }) => (
    <div className="wide">
      <table>{children}</table>
    </div>
  ),
};

function Code({ children }: { children?: React.ReactNode }) {
  const text = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);
  return (
    <div className="code">
      <pre ref={text}>{children}</pre>
      <button
        className="tools"
        title="이 코드 복사"
        onClick={() =>
          void copy(text.current!.textContent!.replace(/\n$/, "")).then((done) => {
            setCopied(done);
            setTimeout(() => setCopied(false), 1500);
          })
        }
      >
        {copied ? "복사했습니다" : "복사"}
      </button>
    </div>
  );
}

function WebLink({ url, children }: { url: string; children: React.ReactNode }) {
  return (
    <a
      href={url}
      title={url}
      onClick={(e) => {
        e.preventDefault();
        openUrl(url);
      }}
      onAuxClick={(e) => e.preventDefault()}
    >
      {children}
    </a>
  );
}

const plugins = [remarkGfm];
const colors = [rehypeHighlight];
const none: [] = [];

/** writing: more of the text is to come; its code gets its colors after that. */
export const Markdown = memo(function Markdown({ text, writing }: { text: string; writing?: boolean }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={plugins} rehypePlugins={writing ? none : colors} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
