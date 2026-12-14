import { memo, useState, type ReactNode } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import { Check, Copy } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";

/** Copy-to-clipboard button with a short "copied" tick. */
export function CopyButton({ text, className }: { text: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      title="Copy"
      aria-label="Copy"
      onClick={() => {
        navigator.clipboard
          .writeText(text)
          .then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          })
          .catch(() => {});
      }}
      className={
        className ??
        "rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
      }
    >
      {copied ? <Check className="size-3.5" /> : <Copy className="size-3.5" />}
    </button>
  );
}

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textOf((node.props as { children?: ReactNode }).children);
  }
  return "";
}

const COMPONENTS: Components = {
  // A plain <a> would navigate the whole wmux webview away (and orphan every
  // PTY). Open in the system browser instead.
  a: ({ href, children }) => (
    <a
      href={href}
      onClick={(e) => {
        e.preventDefault();
        if (href && /^https?:\/\//i.test(href)) openUrl(href).catch(console.error);
      }}
      className="text-primary underline underline-offset-2"
    >
      {children}
    </a>
  ),
  // ponytail: no remote image loading — model output (or a prompt-injected
  // page it summarized) could embed tracking pixels. Shown as a link instead.
  img: ({ src, alt }) => (
    <a
      href={typeof src === "string" ? src : undefined}
      onClick={(e) => {
        e.preventDefault();
        if (typeof src === "string" && /^https?:\/\//i.test(src)) openUrl(src).catch(console.error);
      }}
      className="text-primary underline underline-offset-2"
    >
      [image: {alt || "untitled"}]
    </a>
  ),
  pre: ({ children }) => {
    const code = textOf(children).replace(/\n$/, "");
    return (
      <div className="group relative my-2">
        <pre className="overflow-x-auto rounded border border-border bg-card p-3 font-mono text-xs leading-relaxed">
          {children}
        </pre>
        <CopyButton
          text={code}
          className="absolute right-1.5 top-1.5 rounded bg-secondary/80 p-1 text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100"
        />
      </div>
    );
  },
  code: ({ className, children }) =>
    // Fenced blocks carry `language-x` or, without a language, still end in a
    // newline; inline code has neither.
    className || String(children).includes("\n") ? (
      <code className={className}>{children}</code>
    ) : (
      <code className="rounded bg-secondary px-1 py-0.5 font-mono text-[0.85em]">{children}</code>
    ),
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="border-collapse text-xs [&_td]:border [&_td]:border-border [&_td]:px-2 [&_td]:py-1 [&_th]:border [&_th]:border-border [&_th]:px-2 [&_th]:py-1">
        {children}
      </table>
    </div>
  ),
};

const PLUGINS = [remarkGfm];

/** GFM markdown, raw HTML skipped (never rendered). */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  return (
    <div className="text-sm leading-relaxed [&_blockquote]:border-l-2 [&_blockquote]:border-border [&_blockquote]:pl-3 [&_blockquote]:text-muted-foreground [&_h1]:mb-2 [&_h1]:mt-3 [&_h1]:text-lg [&_h1]:font-semibold [&_h2]:mb-2 [&_h2]:mt-3 [&_h2]:text-base [&_h2]:font-semibold [&_h3]:mb-1 [&_h3]:mt-2 [&_h3]:font-semibold [&_hr]:my-3 [&_hr]:border-border [&_li]:my-0.5 [&_ol]:my-2 [&_ol]:list-decimal [&_ol]:pl-6 [&_p]:my-2 [&_ul]:my-2 [&_ul]:list-disc [&_ul]:pl-6">
      <ReactMarkdown remarkPlugins={PLUGINS} components={COMPONENTS} skipHtml>
        {text}
      </ReactMarkdown>
    </div>
  );
});
