# wmux — Lounge (pojok santai) — Design + Plan

Status: approved 2026-06-29. Scope: v1. Frontend-only.

## Tujuan

Saat mumet nunggu agent coding, buka situs santai (X, Threads, Instagram, TikTok, YouTube, bacaan) **tanpa buka Chrome lagi**. Ikon ☕ di activity bar → panel **Lounge** (deretan tombol situs) → klik → kebuka di **browser pane native** yang sudah ada.

## Keputusan

| Aspek | Pilihan |
|-------|---------|
| Lokasi | View ketiga di ActivityBar (`lounge`), panel sidebar `w-72` ngikut `SourceControlPanel`. |
| Browsing | Reuse `useBrowserStore.open(url)` → browser pane gede (native webview, cookie kepisah, bisa login). |
| Daftar situs | Default seed (6 situs), **editable** (add/remove). |
| Persist | `zustand` `persist` middleware → **localStorage** (`wmux-lounge`). Nggak nyentuh config.toml/Rust. |
| Ikon situs | Avatar huruf depan (privacy: no favicon dari server luar, sesuai "no telemetry"). |
| Dependency | **Nol baru** (`zustand` + `zustand/middleware` sudah ada). |

## Komponen & file

- Create `src/stores/loungeStore.ts` — `LoungeSite {id,label,url}`, `sites`, `add(label,url)`, `remove(id)`, seed default, persist localStorage.
- Create `src/components/lounge/LoungePanel.tsx` — header + list tombol situs (avatar huruf + label → `open(url)`, × hapus saat hover) + baris input "tambah URL" (auto-label dari hostname).
- Modify `src/stores/activityBarStore.ts` — `ActivityView` tambah `"lounge"`.
- Modify `src/components/sidebar/ActivityBar.tsx` — `ITEMS` tambah `{ view:"lounge", icon: Coffee, label:"Lounge" }`.
- Modify `src/App.tsx` — render `<LoungePanel/>` saat `activeView==="lounge"` (ternary → 3-arah).
- Modify `src/components/palette/CommandPalette.tsx` — item "Open Lounge (break)" → `setView("lounge")`.

## Default situs

X `https://x.com` · Threads `https://www.threads.net` · Instagram `https://www.instagram.com` · TikTok `https://www.tiktok.com` · YouTube `https://www.youtube.com` · Baca `https://medium.com`

## Langkah implementasi

1. `loungeStore.ts` (store + persist + seed).
2. `LoungePanel.tsx` (panel + add/remove + URL normalize).
3. `activityBarStore.ts` + `ActivityBar.tsx` (view ketiga).
4. `App.tsx` (render panel) + `CommandPalette.tsx` (item break).
5. `bunx tsc --noEmit` + `bun run build` hijau.
6. Commit, lalu manual smoke: klik ☕ → klik situs → kebuka di pane; add/remove situs; reload app → list tetap (localStorage).

## Out of scope v1

Auto-trigger pas agent "working"; reorder/drag; brand icon asli; edit label in-place; sinkron lintas device; per-situs setting di config.toml.

## Check

Logika non-trivial = normalisasi URL (prepend `https://`, label dari hostname). Tipis → di-cover `tsc` + manual smoke (add "youtube.com" → jadi label "Youtube", url `https://youtube.com`). Tidak ada test runner di repo (lihat spec screenshot).
