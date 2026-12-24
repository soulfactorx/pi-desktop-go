import { memo } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { openUrl } from "../bridge";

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
  table: ({ children }) => (
    <div className="wide">
      <table>{children}</table>
    </div>
  ),
};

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

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="markdown">
      <ReactMarkdown remarkPlugins={plugins} components={components}>
        {text}
      </ReactMarkdown>
    </div>
  );
});
