import { useState } from "react";
import { Coffee, Plus, X } from "lucide-react";
import { useLoungeStore } from "@/stores/loungeStore";
import { useBrowserStore } from "@/stores/browserStore";

/** Turn a pasted URL into {label, url}: prepend https://, label from hostname. */
function normalize(raw: string): { label: string; url: string } | null {
  let u = raw.trim();
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) u = "https://" + u;
  try {
    const host = new URL(u).hostname.replace(/^www\./, "");
    const base = host.split(".")[0] ?? host;
    const label = base.charAt(0).toUpperCase() + base.slice(1);
    return { label, url: u };
  } catch {
    return null;
  }
}

export function LoungePanel() {
  const sites = useLoungeStore((s) => s.sites);
  const add = useLoungeStore((s) => s.add);
  const remove = useLoungeStore((s) => s.remove);
  const open = useBrowserStore((s) => s.open);
  const [draft, setDraft] = useState("");

  const submit = () => {
    const n = normalize(draft);
    if (!n) return;
    add(n.label, n.url);
    setDraft("");
  };

  return (
    <aside className="flex h-full w-72 flex-col border-r border-border bg-card/40 select-none">
      <header className="flex items-center gap-2 border-b border-border px-3 py-2">
        <Coffee className="size-3.5 shrink-0 text-primary/80" />
        <span className="font-mono text-xs font-semibold text-foreground">
          Lounge
        </span>
        <span className="ml-auto font-mono text-[10px] text-muted-foreground">
          break dulu
        </span>
      </header>

      <div className="flex-1 overflow-y-auto p-2">
        <ul className="flex flex-col gap-1">
          {sites.map((site) => (
            <li key={site.id} className="group flex items-center">
              <button
                type="button"
                onClick={() => open(site.url)}
                title={site.url}
                className="flex flex-1 items-center gap-2 overflow-hidden rounded px-2 py-1.5 text-left font-mono text-xs text-foreground hover:bg-accent hover:text-accent-foreground"
              >
                <span className="flex size-5 shrink-0 items-center justify-center rounded bg-primary/15 text-[10px] font-semibold text-primary">
                  {site.label.charAt(0).toUpperCase()}
                </span>
                <span className="flex-1 truncate">{site.label}</span>
              </button>
              <button
                type="button"
                onClick={() => remove(site.id)}
                title="Hapus"
                aria-label={`Hapus ${site.label}`}
                className="ml-1 shrink-0 rounded p-1 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
              >
                <X className="size-3" />
              </button>
            </li>
          ))}
          {sites.length === 0 && (
            <li className="px-2 py-6 text-center font-mono text-[10px] text-muted-foreground/60">
              Belum ada situs. Tambah di bawah.
            </li>
          )}
        </ul>
      </div>

      <div className="flex items-center gap-1 border-t border-border p-2">
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && submit()}
          placeholder="Tambah situs (URL)…"
          className="h-7 flex-1 rounded border border-border bg-background px-2 font-mono text-xs text-foreground outline-none placeholder:text-muted-foreground/60 focus:border-primary/50"
        />
        <button
          type="button"
          onClick={submit}
          title="Tambah"
          aria-label="Tambah situs"
          className="shrink-0 rounded p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
        >
          <Plus className="size-3.5" />
        </button>
      </div>
    </aside>
  );
}
