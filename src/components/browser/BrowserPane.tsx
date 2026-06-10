import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, RotateCw, X, Globe, ExternalLink } from "lucide-react";
import { openUrl } from "@tauri-apps/plugin-opener";
import { useBrowserStore } from "@/stores/browserStore";
import { useOverlayStore } from "@/stores/overlayStore";
import {
  browserOpen,
  browserNavigate,
  browserSetBounds,
  browserShow,
  browserHide,
  browserBack,
  browserForward,
  browserReload,
  type BrowserBounds,
} from "@/lib/tauri";

function measure(el: HTMLElement): BrowserBounds {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, width: r.width, height: r.height };
}

export function BrowserPane() {
  const visible = useBrowserStore((s) => s.visible);
  const history = useBrowserStore((s) => s.history);
  const historyIdx = useBrowserStore((s) => s.historyIdx);
  const close = useBrowserStore((s) => s.close);
  const navigate = useBrowserStore((s) => s.navigate);
  const goBack = useBrowserStore((s) => s.goBack);
  const goForward = useBrowserStore((s) => s.goForward);

  const overlayCount = useOverlayStore((s) => s.openCount);

  const currentUrl = history[historyIdx] ?? null;
  const canGoBack = historyIdx > 0;
  const canGoForward = historyIdx >= 0 && historyIdx < history.length - 1;

  const hostRef = useRef<HTMLDivElement>(null);
  const [inputUrl, setInputUrl] = useState("");
  const openedRef = useRef(false);

  useEffect(() => {
    setInputUrl(currentUrl ?? "");
  }, [currentUrl]);

  // Open / navigate the native webview whenever the current URL changes.
  useLayoutEffect(() => {
    if (!visible || !currentUrl || !hostRef.current) return;
    const bounds = measure(hostRef.current);
    if (!openedRef.current) {
      openedRef.current = true;
      browserOpen(currentUrl, bounds).catch(console.error);
    } else {
      browserNavigate(currentUrl).catch(console.error);
    }
  }, [visible, currentUrl]);

  // Keep the native webview positioned over the host div.
  useLayoutEffect(() => {
    if (!visible || !hostRef.current) return;
    const el = hostRef.current;
    const sync = () => {
      if (openedRef.current) browserSetBounds(measure(el)).catch(() => {});
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    window.addEventListener("resize", sync);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", sync);
    };
  }, [visible, currentUrl]);

  // Show/hide based on pane visibility + open overlays (webview paints on top
  // of the DOM, so it must hide when any modal is open).
  useEffect(() => {
    if (!openedRef.current) return;
    if (visible && overlayCount === 0) browserShow().catch(() => {});
    else browserHide().catch(() => {});
  }, [visible, overlayCount]);

  // NOTE: destroying the native webview on close is handled in App.tsx via a
  // browserStore subscription (visible:true->false), not here. Tying it to this
  // component's unmount is unreliable: closing the pane removes <BrowserPane>
  // from the tree, and React runs effect *cleanups* but not bodies on unmount.

  if (!visible) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    let url = inputUrl.trim();
    if (!url) return;
    if (!/^https?:\/\//i.test(url)) {
      // Default scheme: http:// only for local dev targets (localhost / loopback
      // / private IPs / anything with an explicit port). Public domains get
      // https:// — many only serve https and http:// would just time out.
      const host = url.split(/[/?#]/)[0] ?? url;
      const hostNoPort = host.split(":")[0] ?? host;
      const hasPort = /:\d+/.test(host);
      const isLocal =
        hostNoPort === "localhost" ||
        hostNoPort === "0.0.0.0" ||
        hostNoPort === "::1" ||
        hostNoPort.endsWith(".local") ||
        /^127\./.test(hostNoPort) ||
        /^10\./.test(hostNoPort) ||
        /^192\.168\./.test(hostNoPort) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(hostNoPort);
      url = isLocal || hasPort ? `http://${url}` : `https://${url}`;
    }
    navigate(url);
  };

  const openExternal = () => {
    if (currentUrl) openUrl(currentUrl).catch(console.error);
  };

  return (
    <div className="flex h-full flex-col border-l border-border bg-card/20">
      <div className="flex items-center gap-1 border-b border-border bg-card/40 px-2 py-1.5">
        <button type="button" onClick={() => { goBack(); browserBack().catch(() => {}); }}
          disabled={!canGoBack}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-30"
          aria-label="Back" title="Back">
          <ArrowLeft className="size-3.5" />
        </button>
        <button type="button" onClick={() => { goForward(); browserForward().catch(() => {}); }}
          disabled={!canGoForward}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:opacity-30"
          aria-label="Forward" title="Forward">
          <ArrowRight className="size-3.5" />
        </button>
        <button type="button" onClick={() => browserReload().catch(() => {})}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          aria-label="Reload" title="Reload">
          <RotateCw className="size-3.5" />
        </button>
        <form onSubmit={handleSubmit} className="flex flex-1 items-center">
          <Globe className="size-3 text-muted-foreground/60" />
          <input type="text" value={inputUrl} onChange={(e) => setInputUrl(e.target.value)}
            placeholder="Enter URL or localhost:port"
            className="flex-1 bg-transparent px-2 py-0.5 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/50"
            spellCheck={false} />
        </form>
        {currentUrl && (
          <button type="button" onClick={openExternal}
            className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            aria-label="Open in external browser" title="Open in external browser">
            <ExternalLink className="size-3.5" />
          </button>
        )}
        <button type="button" onClick={close}
          className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          aria-label="Close browser" title="Close browser">
          <X className="size-3.5" />
        </button>
      </div>
      {/* Host region — the native webview is positioned over this div. */}
      <div ref={hostRef} className="flex-1 overflow-hidden bg-background">
        {!currentUrl && (
          <div className="flex h-full items-center justify-center font-mono text-sm text-muted-foreground">
            Enter a URL above to start browsing
          </div>
        )}
      </div>
    </div>
  );
}
