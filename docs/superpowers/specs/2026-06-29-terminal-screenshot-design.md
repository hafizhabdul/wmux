# wmux — Terminal Screenshot (1-click) — Design

Status: approved 2026-06-29. Scope: v1.

## Tujuan

Satu klik → screenshot pane terminal aktif → masuk **clipboard** → user `Ctrl+V` ke dokumen laporan. Output rapi siap-laporan (padding + background tema), tanpa harus pakai OS Snipping Tool + crop manual.

## Kenapa (hasil riset kompetitor)

Hampir tidak ada terminal besar yang punya native "screenshot ke gambar": Warp (cuma share-link hosted), iTerm2/WezTerm/kitty (tidak ada / DIY script), Windows Terminal/Tabby/Hyper (cuma export teks). Tool gambar populer (carbon/ray.so/silicon) salah karena re-highlight *source code* dan mengabaikan warna ANSI. Model yang benar = render **cell grid asli** (termshot/asciinema) — dan wmux sudah punya grid itu sebagai DOM. Jadi ini fitur pembeda yang murah dibuat.

## Keputusan kunci

| Aspek | Pilihan |
|-------|---------|
| Output | **Clipboard saja** (PNG). Tidak simpan file di v1. |
| Tampilan | **Padding + background warna tema** (frame ala Carbon). Tanpa title bar. |
| Picu | Tombol kamera (1-klik) + `Ctrl+Shift+S` + Command Palette. |
| Scope capture | Pane **aktif**, viewport yang kelihatan (bukan full scrollback). |
| Implementasi | **Frontend-only.** Tidak ada command Rust / plugin / permission Tauri baru. |
| Dependency baru | Hanya `html-to-image` (kecil, no native dep). |

## Arsitektur

Renderer xterm wmux = **DOM** (`@xterm/addon-webgl` ter-install tapi tidak pernah di-load). Karena DOM, capture cukup pakai `html-to-image` pada elemen pane — pixel-perfect, warna tema persis, tanpa jebakan WebGL `preserveDrawingBuffer`.

### Komponen

1. **`getTerminal(uiId)`** — fungsi baru `export` di `src/components/terminal/Terminal.tsx`, di sebelah `disposeTerminal`. Mengembalikan entry `LiveTerminal` dari `REGISTRY` (berisi `xterm`, `holder`, `fit`, `tabId`). Satu-satunya pintu akses instance dari luar.

2. **`captureActivePane()`** — file baru `src/lib/screenshot.ts`. Tanggung jawab tunggal: pane aktif → blob PNG → clipboard.
   - Baca `useTerminalStore.getState().activeUiId` → `getTerminal(activeUiId)` → ambil `.xterm-screen` di dalam `holder`.
   - Siapkan target capture dengan **padding** + `backgroundColor = getTheme(themeName).background` (dari `src/lib/themes.ts` + `settingsStore.themeName`).
   - `htmlToImage.toBlob(target, { pixelRatio: devicePixelRatio * 2, backgroundColor, filter })` — `pixelRatio*2` supaya teks tajam di PDF; `filter` membuang node bertanda `data-screenshot-ignore` (tombol kamera) dan scrollbar.
   - `navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })])` (memperluas pemakaian `navigator.clipboard` yang sudah ada di `Terminal.tsx`).
   - Return status sukses/gagal untuk feedback UI.

3. **Picu (4 surface, semua memanggil capture pane aktif):**
   - **Tombol kamera** — overlay `lucide-react` `Camera` di pojok kanan-atas tiap pane (`Terminal.tsx`), muncul saat pane aktif / hover, `data-screenshot-ignore`. Flash ✓ ~1 dtk setelah berhasil copy.
   - **Keyboard** — `Ctrl+Shift+S` di handler keydown global `App.tsx`.
   - **Command Palette** — item baru di `CommandPalette.tsx`, dispatch `CustomEvent('wmux:screenshot-pane')`, ditangkap di `App.tsx`.
   - **Dokumentasi** — entry di `ShortcutsHelp.tsx`.

### Aliran data

`klik kamera / Ctrl+Shift+S / palette` → `captureActivePane()` → `getTerminal(activeUiId)` → `html-to-image` (DOM `.xterm-screen` + padding + bg tema) → `Blob(image/png)` → `navigator.clipboard.write(...)` → flash ✓.

## Guardrail

- **Renderer DOM-only.** Cara ini valid SELAMA renderer DOM aktif. Jika `@xterm/addon-webgl` pernah di-load, DOM-capture menghasilkan gambar blank/hitam (`preserveDrawingBuffer:false`; html-to-image #531 / xterm.js #5338). Tandai dengan komentar `// ponytail:` di `screenshot.ts` + catat jalur upgrade: fallback ke *buffer-to-canvas* (`xterm.buffer` → OffscreenCanvas) yang renderer-independent.
- **Tombol kamera tidak boleh ikut ter-capture** — dijamin oleh `data-screenshot-ignore` + `filter`.
- **Clipboard image di WebView2** — `ClipboardItem` image/png didukung WebView2; verifikasi saat impl (paste ke Word/Docs).
- **Glyph Nerd Font/powerline** — render ikut DOM/font yang sama dengan app, jadi konsisten; tidak perlu font-embedding khusus (mesin yang sama).

## Out of scope v1 (tambah kalau perlu)

Simpan file PNG; full scrollback; title bar (nama shell/cwd); override light-theme untuk halaman laporan putih; export SVG; copy-as-text/ANSI/RTF; capture pane browser-webview (native webview render blank di DOM-capture — butuh OS capture).

## Check

Repo belum punya test runner (script `build` = `tsc && vite build`), dan ponytail bilang jangan tambah framework cuma buat 1 test. Logika murni di sini tipis (background dari `getTheme`, padding via Canvas 2D) → cukup di-cover oleh **typecheck** `bun run build` (TS strict). Jalur DOM/html-to-image/clipboard butuh DOM nyata → diverifikasi via **manual smoke test**: jalankan app, klik kamera / `Ctrl+Shift+S`, paste ke Word/Docs, cek gambar muncul dgn padding + bg tema.

## Release (TODO setelah fitur jadi)

User minta **update installer** setelah fitur selesai: bump versi (kemungkinan 0.3.0) di `package.json` + `src-tauri/Cargo.toml` + `tauri.conf.json`, lalu rebuild artifact NSIS + portable `.exe`.
