import { useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  RotateCw,
  X,
  Globe,
  ExternalLink,
} from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useBrowserStore } from "@/stores/browserStore";
import { cn } from "@/lib/utils";

export function BrowserPane() {
  const visible = useBrowserStore((s) => s.visible);
  const history = useBrowserStore((s) => s.history);
  const historyIdx = useBrowserStore((s) => s.historyIdx);
  const close = useBrowserStore((s) => s.close);
  const navigate = useBrowserStore((s) => s.navigate);
  const goBack = useBrowserStore((s) => s.goBack);
  const goForward = useBrowserStore((s) => s.goForward);

  const currentUrl = history[historyIdx] ?? null;
  const canGoBack = historyIdx > 0;
  const canGoForward = historyIdx >= 0 && historyIdx < history.length - 1;

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const [inputUrl, setInputUrl] = useState("");
  const [loading, setLoading] = useState(false);
  const [iframeKey, setIframeKey] = useState(0);

  useEffect(() => {
    setInputUrl(currentUrl ?? "");
  }, [currentUrl]);

  if (!visible) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let url = inputUrl.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) {
      // If it looks like host:port, prepend http://
      if (/^[\w.-]+(:\d+)?(\/|$)/.test(url)) {
        url = `http://${url}`;
      } else {
        url = `https://${url}`;
      }
    }
    navigate(url);
  };

  const handleReload = () => {
    setIframeKey((k) => k + 1);
  };

  const openExternal = () => {
    if (currentUrl) {
      openUrl(currentUrl).catch(console.error);
    }
  };

  return (
    <div className="flex h-full flex-col border-l border-border bg-card/20">
      <div className="flex items-center gap-1 border-b border-border bg-card/40 px-2 py-1.5">
        <button
          type="button"
          onClick={goBack}
          disabled={!canGoBack}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-30 disabled:hover:bg-transparent"
          aria-label="Back"
          title="Back"
        >
          <ArrowLeft className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={goForward}
          disabled={!canGoForward}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-30 disabled:hover:bg-transparent"
          aria-label="Forward"
          title="Forward"
        >
          <ArrowRight className="size-3.5" />
        </button>
        <button
          type="button"
          onClick={handleReload}
          className={cn(
            "rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground",
            loading && "animate-spin",
          )}
          aria-label="Reload"
          title="Reload"
        >
          <RotateCw className="size-3.5" />
        </button>
        <form onSubmit={handleSubmit} className="flex flex-1 items-center">
          <Globe className="size-3 text-muted-foreground/60" />
          <input
            type="text"
            value={inputUrl}
            onChange={(e) => setInputUrl(e.target.value)}
            placeholder="Enter URL or localhost:port"
            className="flex-1 bg-transparent px-2 py-0.5 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/50"
            spellCheck={false}
          />
        </form>
        {currentUrl && (
          <button
            type="button"
            onClick={openExternal}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            aria-label="Open in external browser"
            title="Open in external browser"
          >
            <ExternalLink className="size-3.5" />
          </button>
        )}
        <button
          type="button"
          onClick={close}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          aria-label="Close browser"
          title="Close browser"
        >
          <X className="size-3.5" />
        </button>
      </div>
      <div className="flex-1 overflow-hidden bg-white">
        {currentUrl ? (
          <iframe
            key={`${currentUrl}-${iframeKey}`}
            ref={iframeRef}
            src={currentUrl}
            className="size-full border-none"
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals"
            onLoad={() => setLoading(false)}
            onLoadStart={() => setLoading(true)}
          />
        ) : (
          <div className="flex h-full items-center justify-center font-mono text-sm text-muted-foreground bg-background">
            Enter a URL above to start browsing
          </div>
        )}
      </div>
    </div>
  );
}
