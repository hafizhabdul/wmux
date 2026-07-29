# wmux — Kerjaan (task kantor + papan coret-coret) — Design

Status: approved 2026-07-29. Scope: v1. 3 potong (frontend → papan → notifikasi).

## Tujuan

Task kantor pengguna nggak punya rumah: ketumpuk di kepala, di chat, di sticky note. **Kerjaan** = panel toggle dari activity bar (`Ctrl+Shift+T`) yang mengambil alih area utama sebagai overlay: **kiri** daftar task ber-section otomatis (Kelewat / Hari ini / Terjadwal / Suatu hari / Kelar hari ini), **kanan** papan Excalidraw satu-per-project buat coret-coret. Task dikelompokkan per **project** (entity sendiri: nama + warna), disimpan di localStorage; papan disimpan sebagai file per project di `%APPDATA%\wmux\boards\`. Ini urusan kantor — **lepas total dari workspace/tab terminal**, panel global, isinya sama di workspace mana pun. Bahasa UI Indonesia santai, ngikut `LoungePanel.tsx`.

## Keputusan

| Aspek | Pilihan |
|-------|---------|
| Lokasi | Tombol **toggle** di ActivityBar (ikon `ListTodo`), dipisah garis tipis dari tiga item view di atasnya. **Bukan** anggota `ActivityView` — panel kiri (tabs/scm/lounge) tetap tampil apa adanya, overlay Kerjaan cuma menutupi area utama. |
| Kenapa toggle, bukan view keempat | Kalau Kerjaan jadi `ActivityView`, memilihnya menyembunyikan panel daftar tab — titik status agent (nilai inti wmux) justru ilang pas kamu lagi nyusun kerjaan pagi. |
| Mount | `<div className="absolute inset-0 z-30 bg-background">` sebagai **saudara sesudah `<Group>`** di dalam `<div className="flex-1 overflow-hidden">` (`src/App.tsx:524`) — div itu dapat tambahan satu kata `relative`. Jadi overlay menutup **seluruh area utama** (terminal **dan** shell DOM browser pane), bukan cuma `<Panel id="terminal-area">`. `<Group>`/`<Panel>`/`tabGroups.map` tidak disentuh → terminal **tidak** pernah unmount. |
| Shortcut | `Ctrl+Shift+T` → `toggleKerjaan()` (dipastikan bebas — grep repo: nol binding huruf T). Pola `Ctrl+Shift+M` mailbox (`App.tsx:366`) persis: boolean, `preventDefault + stopPropagation + return`. Guard keyboard blanket ditaruh **sesudah** blok ini, biar Kerjaan tetap bisa ditutup pakai keyboard. |
| Split | `react-resizable-panels` **v4** (`Group`/`Panel`/`Separator`, prop `orientation`) — pola `App.tsx:529`. Kiri `defaultSize={38} minSize={0}`, kanan `minSize={0}`. Gagang bisa ditarik mentok = pengganti tombol toggle. |
| Task+project | `zustand/persist` → localStorage `"wmux-tasks"`, persis pola `src/stores/loungeStore.ts:25`. **Nol Rust** di potong 1. |
| Papan | 1 papan per project → file `%APPDATA%\wmux\boards\<projectId>.json`, command Rust baru, debounce 800 ms, tulis atomik (`.tmp` → rename). |
| Canvas | `@excalidraw/excalidraw@^0.18.1` (peer React 19 OK). **Satu-satunya dependency baru.** Dua hal yang gampang kelewat: `import "@excalidraw/excalidraw/index.css"` (tanpa itu komponennya mount tapi seluruh UI-nya tanpa style), dan aset di-copy ke `public/` + `window.EXCALIDRAW_ASSET_PATH` → jalan offline. `theme="dark"` statis. |
| Browser pane | Saat Kerjaan kebuka → `useOverlay(true)` → `browserHide()`. Yang hilang **cuma webview native**; DOM pane-nya (toolbar back/forward/URL) tetap dirender — itu ketutup overlay karena overlay-nya menutup seluruh area utama. **Jangan** mengkondisikan `<Panel id="browser-pane">` pada `kerjaanOpen`: BrowserPane bakal unmount sebelum effect `[visible, overlayCount]`-nya (`BrowserPane.tsx:77`) sempat manggil `browserHide()` — React jalanin cleanup, bukan body — jadi webview native malah **tetap kelihatan** di atas canvas. |
| Notifikasi | Dari **frontend** (bukan Rust), karena data task ada di localStorage yang Rust nggak bisa baca. Jam + on/off di `Settings` Rust, "terakhir kirim" di store task. |
| Test | `bun test` (built-in Bun, **bukan** dependency baru). Satu file, logika murni saja. |

## Bentuk data

### Task + Project — `src/stores/tasksStore.ts`

```ts
export interface Project {
  id: string;      // base36, Math.random().toString(36).slice(2) — alnum, aman jadi nama file
  name: string;
  color: string;   // hex dari palet tetap, dirender via inline style (Tailwind nggak bisa class dinamis)
}

export interface Task {
  id: string;
  title: string;             // judul saja — nggak ada catatan, nggak ada subtask
  projectId: string;
  plannedFor: string | null; // 'YYYY-MM-DD' lokal, null = "suatu hari"
  doneAt: number | null;     // epoch ms, null = belum kelar
}

interface TasksStore {
  projects: Project[];
  tasks: Task[];                    // urutan array = urutan bikin (nggak ada createdAt)
  filterProjectId: string | null;   // null = chip "semua"
  lastProjectId: string | null;     // dipakai quick-add saat filter = "semua"
  selectedTaskId: string | null;    // papan ngikut ini
  lastBoardProjectId: string | null;// papan terakhir dibuka (fallback)
  reminderSentOn: string | null;    // 'YYYY-MM-DD' terakhir notif pagi dikirim
  // project
  addProject(name: string, color: string): void;
  renameProject(id: string, name: string): void;
  recolorProject(id: string, color: string): void;
  removeProject(id: string): void;  // buang task-nya juga (file papan dihapus di komponen)
  // task
  addTask(title: string, projectId: string, plannedFor: string | null): void;
  renameTask(id: string, title: string): void;
  setPlanned(id: string, plannedFor: string | null): void;
  setTaskProject(id: string, projectId: string): void;
  toggleDone(id: string): void;     // set doneAt = Date.now() / null
  removeTask(id: string): void;
  // ui
  setFilter(id: string | null): void;
  selectTask(id: string): void;
  markReminderSent(day: string): void;
}
```

Palet warna project (8 swatch, fixed):
`#60a5fa #f472b6 #34d399 #fbbf24 #a78bfa #f87171 #22d3ee #a3e635`

### File papan — `%APPDATA%\wmux\boards\<projectId>.json`

Persis output `serializeAsJSON(elements, appState, files, "local")` dari Excalidraw — helper itu **sudah** membuang appState volatil (`collaborators` dkk). Kita nggak nulis whitelist sendiri.

```json
{
  "type": "excalidraw",
  "version": 2,
  "source": "wmux",
  "elements": [ /* ExcalidrawElement[] — bentuk milik Excalidraw */ ],
  "appState": { "gridSize": null, "viewBackgroundColor": "#121212" },
  "files": { "<fileId>": { "id": "…", "mimeType": "image/png", "dataURL": "data:image/png;base64,…", "created": 0 } }
}
```

> `ponytail:` Rust **tidak pernah parse** isi file ini — payload IPC-nya `String` mentah, ditulis apa adanya. Nol risiko field ke-drop, nol maintenance saat Excalidraw ganti skema. Plafon: kalau nanti Rust perlu baca isinya (mis. index/pencarian lintas papan), baru ganti ke `serde_json::Value` verbatim seperti `PersistedTabGroup.root` (`src-tauri/src/persistence.rs:31`).

### Field Settings baru — `src-tauri/src/persistence.rs`

```rust
// struct Settings (:62) — WAJIB #[serde(default...)], kalau nggak config.toml lama gagal
// parse dan SELURUH settings user diam-diam balik ke default.
#[serde(default = "default_kerjaan_reminder_enabled")]
pub kerjaan_reminder_enabled: bool,
/// "HH:MM" 24 jam, waktu lokal.
#[serde(default = "default_kerjaan_reminder_time")]
pub kerjaan_reminder_time: String,

fn default_kerjaan_reminder_enabled() -> bool { true }
fn default_kerjaan_reminder_time() -> String { "09:00".to_string() }
// impl Default (:89) — tambah kedua field (ini satu-satunya yang gagal compile kalau lupa),
// kerjaan_reminder_enabled: true.
```

Pengingat **default NYALA** (keputusan: "default 09:00, bisa dimatikan" → user mematikan, bukan menyalakan). Karena itu `#[serde(default)]` polos **tidak cukup** untuk field ini: `Default::default()` untuk `bool` = `false`, jadi semua `config.toml` lama bakal masuk dengan pengingat mati. Wajib fungsi `default_kerjaan_reminder_enabled()` yang mengembalikan `true`, dan mirror-nya di `DEFAULTS` TS = `true`.

Mirror TS di `src/lib/tauri.ts:146`: `kerjaanReminderEnabled: boolean; kerjaanReminderTime: string;`

"Terakhir kirim tanggal berapa" **tidak** masuk Settings — dia hidup di `tasksStore.reminderSentOn` (localStorage). Alasan: notifnya dikirim frontend, jadi nggak perlu ronde-tripping `saveSettings` tiap pagi.

## Aturan section (`src/lib/kerjaan.ts` — murni, nol React/Tauri)

`today` = `dayKey(new Date())`. Semua perbandingan tanggal = **perbandingan string leksikografis** `'YYYY-MM-DD'` (valid karena zero-padded).

| Section | Rumus | Ekstra | Urutan |
|---|---|---|---|
| `KELEWAT (n)` | `doneAt === null && plannedFor !== null && plannedFor < today` | umur nunggak wajib: `daysBetween(plannedFor, today)` → "3 hari" | `plannedFor` asc (paling lama di atas) |
| `HARI INI` | `doneAt === null && plannedFor === today` | — | urutan array |
| `TERJADWAL` | `doneAt === null && plannedFor !== null && plannedFor > today` | `diff === 1 ? "besok" : toLocaleDateString("id-ID", {weekday:"short", day:"numeric", month:"short"})` | `plannedFor` asc |
| `SUATU HARI` | `doneAt === null && plannedFor === null` | — | urutan array |
| `KELAR HARI INI (n)` | `doneAt !== null && dayKey(new Date(doneAt)) === today` | jam selesai `HH:MM` (mis. `09:40`) | `doneAt` desc |

Task yang kelar di hari **lain** nggak muncul di mana pun (cuma ikut ke laporan mingguan). Itu disengaja: daftar tetap pendek. **Konsekuensinya diterima:** salah centang yang baru ketahuan besoknya **nggak bisa dibatalkan** dari UI — task itu nggak ada di lima bucket, nggak ada pencarian/arsip, jadi dia cuma nongol di laporan minggu ini lalu lenyap dari layar (datanya tetap di localStorage). Nggak ada toggle "kemarin", nggak ada arsip.

```ts
/** Kunci hari LOKAL. JANGAN pakai toISOString() — itu UTC; di WIB (UTC+7) jam
 *  00:00–06:59 bakal kebaca sebagai tanggal KEMARIN dan seluruh section geser. */
export function dayKey(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

/** Selisih hari kalender antar dua key. Date.UTC → bebas DST/offset. */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number) as [number, number, number];
  const [by, bm, bd] = b.split("-").map(Number) as [number, number, number];
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}
```

**`today` dihitung ulang** saat window `focus` + timer 60 detik (`src/hooks/useTodayKey.ts`), `setState` cuma kalau key-nya berubah. Tanpa ini, wmux yang nyala semalaman bakal nyangkut di tanggal kemarin dan "hari ini" isinya salah. Timer yang sama dipakai ulang buat cek notifikasi pagi — satu interval, dua kerjaan.

### Quick-add

Tiap section punya baris `+ ketik di sini…` sendiri, **kecuali** KELAR. Enter → bikin task. Nggak ada parser tanggal bahasa alami, nggak ada `#tag`, nggak ada dialog form.

| Ngetik di | `plannedFor` |
|---|---|
| KELEWAT | `today` |
| HARI INI | `today` |
| TERJADWAL | besok (`today + 1`), habis itu bisa diubah di baris task |
| SUATU HARI | `null` |

`projectId` = chip filter yang aktif; kalau filter `"semua"` → `lastProjectId`; kalau itu pun kosong → project pertama. Tiap `addTask` nge-set `lastProjectId`.

Ubah setelah dibuat, langsung di baris task (`TaskRow.tsx`): dobel-klik judul → input rename; kontrol tanggal → `<input type="date">` **native** (nol dependency date-picker); titik warna → dropdown pilih project. Kotak centang → `toggleDone`.

### Laporan (`buildReport`)

**Dua tombol teks kecil** — `hari ini` dan `minggu ini` — di **kanan header `TaskList`** (`ml-auto`, bukan di baris chip, bukan satu tombol ikon). Klik → markdown ke clipboard lewat `navigator.clipboard.writeText`. Rentang minggu = Senin–Minggu (`monday = today - ((getDay() + 6) % 7)` hari). Laporan selalu memakai **semua** task & project, nggak ikut chip filter.

```markdown
## Kerjaan — beres hari ini (Rab, 29 Jul 2026)

### Veritrace
- Fix login redirect — 09:40
- Deploy staging — 14:02

### Internal
- Review PR #12 — 11:15

_3 task._
```

Rentang minggu: judul jadi rentang tanggal, suffix per baris jadi nama hari singkat (`Sel`) ganti jam. Kosong → `_Belum ada yang kelar._`. Project tanpa task di rentang itu nggak dicetak.

## Aturan papan mengikuti task

| Kejadian | Efek |
|---|---|
| Klik **baris** task | `selectTask(id)` → papan pindah ke `task.projectId`, `lastBoardProjectId` ikut di-set |
| Klik **kotak centang** | `toggleDone` saja — papan **tidak** pindah (hentikan propagasi klik) |
| Klik **chip project** (bukan chip `semua`) | `setFilter(id)` **juga** set `lastBoardProjectId = id` + `selectedTaskId = null` → papan pindah ke project itu. Tanpa baris ini, project yang belum punya task satu pun **nggak akan pernah bisa dibuka papannya**, dan filter ke project kosong bikin kamu menggambar di papan project lain tanpa sadar. Chip `semua` (`id === null`) **tidak** memindahkan papan. |
| Project task terpilih **diganti** lewat pemilih project di baris | papan ikut pindah ke project baru (papan lama ke-flush duluan lewat cleanup `useEffect([projectId])`). Konsisten: papan selalu = project dari task yang lagi terpilih. |
| Belum ada yang diklik | papan = `lastBoardProjectId` |
| `lastBoardProjectId` kosong | papan = project pertama |
| Nggak ada project sama sekali | keadaan kosong di kedua sisi: "Belum ada project. Bikin dulu di atas." + tombol ke input tambah project |
| Project aktif dihapus | `selectedTaskId`/`lastBoardProjectId` di-null-kan → balik ke project pertama atau keadaan kosong |

Karena papan berpindah **secara implisit** (klik baris, klik chip, fallback), pane kanan wajib punya **header tipis** di atas kanvas: titik warna project + namanya (`font-mono text-[10px] text-muted-foreground`, pola header `LoungePanel.tsx:37`). Nol dependency, dan itu satu-satunya penanda kamu lagi mencoret papan yang mana.

Ganti papan = **`<KerjaanBoard key={boardProjectId} projectId={boardProjectId} />`** — `key` di **komponen pembungkus**, bukan di `<Excalidraw>`. Kalau `key`-nya ditaruh di `<Excalidraw>` sementara `KerjaanBoard` tetap hidup, `<Excalidraw>` remount duluan dengan `initialData` milik project **lama**, `onChange` pertama nembak, dan 800 ms kemudian isi papan A ditulis ke file papan B — papan B hilang permanen tanpa error. Dengan `key` di pembungkus, seluruh state (`initial`, `pending`, `timer`) ikut reset dan cleanup-nya nge-flush coretan terakhir ke file yang **benar**.

Simpan: `onChange` → debounce 800 ms → `serializeAsJSON(...)` → `saveBoard(projectId, json)`. Muat: `loadBoard(projectId)` → `JSON.parse` → `initialData = { elements, appState: {...appState, theme: "dark"}, files, scrollToContent: true }`.

### Hapus project

Dialog konfirmasi (kerangka modal hand-rolled `SettingsDialog.tsx:145`, **bukan** `window.confirm` — itu nggak naikin overlay counter) yang nyebut angka konkret:

> Hapus project **Veritrace**? **14 task (9 sudah kelar) + papan 240 KB** ikut terhapus permanen. Nggak ada undo.

Hapus beneran: `removeProject(id)` (task ikut) + `deleteBoard(id)`. Nggak ada arsip, nggak ada undo.

> `ponytail:` ukuran papan diambil dari `loadBoard(id).length` (Blob size), bukan command `board_size` baru. Satu IPC ekstra cuma pas user klik hapus. Plafon: kalau papan udah tembus ~5 MB dan dialognya kerasa nge-lag, baru tambah `board_size(id) -> u64` (6 baris Rust).

## File yang ditambah / disunting

### Potong 1 — frontend murni, 0 Rust (berdiri sendiri: task manager tanpa papan)

**Create**
- `src/stores/tasksStore.ts` — store di atas, `persist({ name: "wmux-tasks" })`.
- `src/lib/kerjaan.ts` — **murni, nol import React/Tauri** (syarat biar bisa di-`bun test`): `dayKey`, `daysBetween`, `splitSections`, `labelTerjadwal`, `buildReport`.
- `src/hooks/useTodayKey.ts` — 60 s interval + listener `focus`, set state cuma saat key berubah.
- `src/components/kerjaan/KerjaanView.tsx` — root overlay + `useOverlay(true)` + `Group`/`Panel`/`Separator` + header papan (titik warna + nama project) + keadaan kosong.
- `src/components/kerjaan/TaskList.tsx` — header (judul + 2 tombol laporan `hari ini`/`minggu ini`) + `<ProjectChips>` + 5 section + quick-add per section.
- `src/components/kerjaan/TaskRow.tsx` — checkbox, rename dobel-klik, `<input type="date">`, pemilih project, hapus saat hover (`opacity-0 group-hover:opacity-100`, pola `LoungePanel.tsx:67`).
- `src/components/kerjaan/ProjectChips.tsx` — `[semua][<project>…]` + titik warna + tambah/rename/ganti warna inline.
- `src/components/kerjaan/HapusProjectDialog.tsx` — konfirmasi angka konkret.
- `tests/kerjaan.test.ts` — **di luar `src/`** (lihat Verifikasi).

**Modify**
- `src/stores/activityBarStore.ts` — union `ActivityView` **tidak disentuh**; tambah field terpisah di store yang sama: `kerjaanOpen: boolean`, `toggleKerjaan(): void`, `setKerjaan(v: boolean): void`. Satu store, supaya ActivityBar cukup langganan satu store. Preseden toggle: `mailboxOpen` (`App.tsx:53`).
- `src/components/sidebar/ActivityBar.tsx` — tombol toggle Kerjaan (ikon `ListTodo`) dirender **di luar** `ITEMS.map`, dipisah visual tipis (`border-t` + margin) supaya kebaca beda jenis. `aria-pressed={kerjaanOpen}`, `onClick={toggleKerjaan}`. Indikator aktifnya **jangan** garis kiri milik item view — itu bakal nipu soal view mana yang lagi aktif; pakai latar aksen + `text-foreground`.
- `src/App.tsx` — (a) tambah `relative` di `<div className="flex-1 overflow-hidden">` (`:524`) + sisip overlay sebagai saudara sesudah `</Group>` (`:541`), dirender saat `kerjaanOpen`; (b) blok `Ctrl+Shift+T` di `onKey` deket `:366` → `toggleKerjaan()`, pakai `useActivityBarStore.getState()` (deps array `[]` → jangan baca state langsung); (c) guard keyboard (bawah); (d) `useEffect` **terpisah** yang mengamati `kerjaanOpen`: `prev === true && next === false` → `getTerminal(activeUiId)?.xterm.focus()` (field-nya `xterm`, bukan `term`). Wajib di effect, **bukan** di dalam blok `Ctrl+Shift+T` — kalau di sana, keluar lewat **klik ikon ActivityBar** (surface utamanya!) bikin terminal balik tapi mati keyboard sampai diklik.
- `src/components/help/ShortcutsHelp.tsx:46` — grup "Panels" += `Ctrl Shift T` → "Toggle Kerjaan (task kantor)". Daftarnya statis, nggak auto-update.
- `src/components/palette/CommandPalette.tsx:260` — `PaletteItem` "Buka Kerjaan (task kantor)" → `useActivityBarStore.getState().setKerjaan(true)`, pola item Lounge.

### Potong 2 — Excalidraw + papan

**Create**
- `src-tauri/src/boards.rs` — `load_board(id) -> Option<String>`, `save_board(id, json) -> Result<(), String>`, `delete_board(id) -> Result<(), String>`. Sanitasi id wajib (`is_alphanumeric() || '-' || '_'`, tolak kosong) — pola `src-tauri/src/mailbox.rs:42`, tanpa itu id `..\..` nulis/hapus di luar `%APPDATA%\wmux`. `boards_dir()` = `data_dir()` + `boards` + `create_dir_all`. Tulis atomik: `fs::write(tmp)` → `fs::rename(tmp, path)` (di Windows `fs::rename` menimpa). LOAD infallible (`Option`, kegagalan cuma `warn!`), SAVE/DELETE `Result<(), String>` — ikut konvensi `persistence.rs`.
- `src/components/kerjaan/KerjaanBoard.tsx` — `React.lazy` Excalidraw (JS **dan** CSS di dalam factory-nya) + debounce simpan. Remount-nya diatur `key` di **pemanggil** (`KerjaanView`), bukan di `<Excalidraw>`.

**Modify**
- `package.json` — `"@excalidraw/excalidraw": "^0.18.1"`.
- `vite.config.ts` — **tidak jadi disentuh.** Rencana awal menambah `define: { "process.env.IS_PREACT": … }` karena Excalidraw v0.18 disebut membaca `process.env.IS_PREACT` di entry-nya. Diverifikasi ke paket **terpasang** 0.18.1: `rg -c "process\.env" -g '*.js' node_modules/@excalidraw/excalidraw/` → **nol hit** di seluruh paket (satu-satunya `process.env` ada di `@excalidraw/random-username`, paket CJS yang nggak pernah diimpor `dist/prod/index.js`). Define-nya no-op, jadi dibuang — config mati yang komentarnya bohong lebih mahal daripada nggak ada. Kalau versi Excalidraw naik, cek ulang grep itu dulu.
- `public/excalidraw-assets/**` — copy font dari `node_modules/@excalidraw/excalidraw/dist/prod/fonts/`, **di-commit** ke repo. Layout persisnya (isi folder `fonts` langsung di akar asset path vs sub-folder `fonts/`) **diverifikasi ke paket terpasang** dulu, lihat catatan di bawah. Folder **jangan** dinamai `public/assets/` — bentrok sama output bundel Vite di `dist/assets/`.
- `src-tauri/src/lib.rs:1` — `pub mod boards;`; `:88` — 3 baris di `generate_handler![]`. Lupa yang kedua = nggak ada error compile, tapi runtime "command not found".
- `src/lib/tauri.ts` — section `// ---- Kerjaan boards ----`, 3 wrapper `invoke<T>("snake_case", { id, json })`. Nama argumen wajib camelCase & cocok nama parameter Rust.
- `src/stores/tasksStore.ts` — `selectedTaskId`, `lastBoardProjectId`.

`window.EXCALIDRAW_ASSET_PATH = "/excalidraw-assets/"` diset di **top-level module** `KerjaanBoard.tsx` (+ `declare global`). Karena Excalidraw masuk lewat `React.lazy(() => import(...))`, factory-nya baru jalan pas render pertama — jadi global-nya dijamin sudah keset. Nilainya wajib absolut berawalan `/` (dev `http://localhost:1420`, prod `http://tauri.localhost`, dua-duanya resolve ke root `dist/`).

> README resmi v0.18 bilang: "copy **the contents of** `node_modules/@excalidraw/excalidraw/dist/prod/fonts` into the path where your app serves static assets (e.g. `public/`)" lalu set `EXCALIDRAW_ASSET_PATH` ke path yang **sama** — artinya file font ada **langsung** di akar asset path, tanpa segmen `fonts/`. Untuk kita: isi `dist/prod/fonts/` → `public/excalidraw-assets/`, `ASSET_PATH = "/excalidraw-assets/"`. Bacaan itu tetap **wajib diverifikasi ke paket terpasang** (`rg -o "EXCALIDRAW_ASSET_PATH.{0,160}" node_modules/@excalidraw/excalidraw/dist/prod/index.js`) sebelum menyalin — salah satu level = Excalidraw diam-diam balik narik dari CDN esm.run. Kalau `React.lazy` ternyata nggak cukup, fallback: `<script>` inline **classic** (bukan `type=module`) di `<head>` `index.html` — CSP `null` (`tauri.conf.json:27`) jadi inline script diizinkan di produksi.

> `import "@excalidraw/excalidraw/index.css"` **wajib** — tanpa itu komponennya tetap mount tapi seluruh UI-nya (toolbar, island, panel properti, menu konteks) render tanpa style dan nggak kepakai. Import-nya ditaruh **di dalam factory `lazy()`**, bukan top-level: `KerjaanBoard.tsx` diimpor statis oleh `KerjaanView` yang diimpor statis oleh `App`, jadi CSS top-level bakal ikut bundel awal dan klaim "startup nggak kena" cuma berlaku buat JS-nya.

### Potong 3 — notifikasi pagi

**Create**
- `src/hooks/useKerjaanReminder.ts` — pola `usePlanUsageAlerts.ts:40`: gate izin (`granted = false` di `catch`, cek `if (!granted) return` **di luar** `try` — jangan tiru bug `App.tsx:274-281`), dedupe pakai `reminderSentOn`, kirim `sendNotification({ title: "wmux — Kerjaan", body: "3 task hari ini, 2 nunggak" })`. Tick nebeng interval 60 s yang sama. Kalau wmux baru nyala lewat jam target dan hari itu belum pernah kirim → kirim sekali pas start (langsung dari kondisi `nowHM >= target && reminderSentOn !== today`, nggak butuh cabang khusus).

**Modify**
- `src-tauri/src/persistence.rs` — struct `Settings` (`:62`), `fn default_kerjaan_reminder_enabled` + `fn default_kerjaan_reminder_time` (deket `:81`), `impl Default` (`:89`, `enabled: true`).
- `src/lib/tauri.ts:146` — `interface Settings` += 2 field.
- `src/stores/settingsStore.ts` — `DEFAULTS` (`:15`) **dan** objek `payload` di `update()` (`:44`). Payload disusun field-by-field, bukan spread — lupa di sini = nilainya kelihatan berubah di UI lalu hilang habis restart, senyap.
- `src/components/settings/SettingsDialog.tsx` — objek `setDraft` awal (`:53`) + dependency array `useEffect` (`:63`), lalu satu `<Field>` di section `behavior`: checkbox on/off + `<input type="time">`.

### Saat rilis (bukan bagian implementasi)

`README.md:15` (badge `installer-2.2 MB`), `:34`, `:50`, `:309` — angka installer perlu diperbarui.

## Keputusan penyimpanan

| Data | Tempat | Kenapa | Plafon & jalur naik |
|---|---|---|---|
| Task + project | localStorage `wmux-tasks` via `zustand/persist` | Beberapa ratus baris teks (<100 KB), ditulis tiap ketikan/centang. Sinkron, nol IPC, nol Rust, nol serialisasi manual. Preseden: `loungeStore.ts`. | Kuota localStorage ~5 MB per origin. `ponytail:` kalau task tembus ~10 rb baris **atau** butuh dibaca proses lain (laporan dari CLI, sinkron), pindah ke `%APPDATA%\wmux\tasks.json` lewat command Rust pola `persistence.rs:113-138`. Bentuk datanya nggak berubah — cuma ganti adapter `persist`. |
| Papan Excalidraw | File per project, `%APPDATA%\wmux\boards\<projectId>.json` | Satu papan bergambar gampang ratusan KB–MB (gambar disimpan base64 di `files`). Ditaruh di localStorage → nabrak kuota 5 MB, `setItem` throw `QuotaExceededError`, `zustand/persist` nelan error itu diam-diam, dan **seluruh** store task ikut gagal ditulis. Plus butuh tulis atomik biar nggak korup kalau app ditutup pas nyimpen. | Satu file per project, tanpa index. `ponytail:` kalau project > ~50 dan butuh daftar/ukuran sekaligus, tambah `list_boards()` pola `mailbox.rs:96`. |
| Jam + on/off notif | `config.toml` (Settings Rust) | Sejalan dengan setting lain; user boleh edit manual (dijanjikan di `SettingsDialog.tsx:439`). | — |
| Tanggal notif terakhir | localStorage (`tasksStore`) | Notifnya frontend; nulis ke `config.toml` tiap pagi = IPC + tulis file percuma dan bisa balapan sama `saveSettings` dari dialog. | — |

## Guard & jebakan yang wajib ditangani

1. **Webview anak melukis DI ATAS DOM** (`browser.rs:36`, `add_child` ke window `main`) — nggak ada z-index/portal yang bisa nutupin. `KerjaanView` **wajib** `useOverlay(true)`; kondisi di `BrowserPane.tsx:77` (`visible && overlayCount === 0`) yang bakal manggil `browserHide()`. Kegagalannya senyap — nggak ada error, canvas cuma ketimpa. Pakai `hide`, **bukan** `browserClose()` (itu ngancurin webview + state halaman).
2. **Handler keyboard global capture** (`App.tsx:432`) nelan `Ctrl+D`, `Ctrl+0/+/-`, `Ctrl+,`, `Ctrl+Tab` sebelum sampai ke canvas — Excalidraw kehilangan duplicate & zoom. Tepat setelah blok `Ctrl+Shift+T`, sisipkan:
   ```ts
   // Kerjaan nutupin area terminal: semua shortcut terminal jadi nggak relevan,
   // dan Ctrl+D / Ctrl+0/+/- milik canvas. Lepasin semua ke Excalidraw.
   if (useActivityBarStore.getState().kerjaanOpen) return;
   ```
   `ponytail:` blanket return, bukan daftar putih per-tombol. **Daftar lengkap yang ikut mati selama Kerjaan kebuka** (semua handler di bawah blok anti-reload): `Ctrl+Tab`/`Ctrl+Shift+Tab` (`:343`), `Ctrl+D`/`Ctrl+Shift+D` (`:357`), `Ctrl+Shift+M` mailbox (`:367`), `Ctrl+Shift+S` screenshot pane (`:375`), `Ctrl+,` settings (`:383`), `Ctrl+?`/`Ctrl+/` cheatsheet (`:392`), `Ctrl+=`/`Ctrl+-`/`Ctrl+0` (`:401-420`). `Ctrl+D` + trio zoom memang sengaja dilepas ke Excalidraw; sisanya mati karena kebetulan ada di bawah guard. Jalan keluarnya **`Ctrl+K`** — listener-nya terpisah (`CommandPalette.tsx:67`, `window` tanpa capture) dan palette punya item "Open Mailbox", "Open Settings", "Show keyboard shortcuts". Karena itu `Ctrl+K` di atas kanvas **wajib diuji** (smoke P2); kalau Excalidraw ternyata `stopPropagation`-in jalur bubble-nya, perbaikan termurah = `{ capture: true }` di `CommandPalette.tsx:67-68`. Plafon: kalau ada shortcut global yang beneran kepengen hidup di dalam Kerjaan, ganti guard jadi daftar putih.
   Zoom native WebView2 **bukan** risiko di sini: `zoomHotkeysEnabled` default `false` dan `tauri.conf.json` nggak menyalakannya → wry manggil `SetIsZoomControlEnabled(false)`, jadi `Ctrl+±`/`Ctrl+0` nggak nge-zoom halaman walau nggak ada yang `preventDefault`.
3. **`html { user-select: none }` global** (`styles.css:86`) + `select-none` per panel → tool teks Excalidraw nggak bisa nyeleksi. Bungkus pane papan dengan `<div className="h-full w-full" style={{ userSelect: "text" }}>` — **jangan** pakai class `.allow-select`: aturannya `.allow-select, .allow-select * { user-select: text; cursor: text }` (`styles.css:94-96`), selektor `*`-nya nempelin kursor I-beam ke SETIAP turunan (tombol tool, palet warna, panel properti) dan sebagian menang atas aturan kursor Excalidraw → kursor kacau di dalam papan.
4. **`contextmenu` di-preventDefault global** (`App.tsx:431`) — cuma matiin menu native; menu kanan Excalidraw itu React, tetap jalan.
5. **`Ctrl+R`/`F5` diblokir total** (`App.tsx:337`) — jangan andelin reload pas dev-testing.
6. **Klik pane** manggil `setActiveTab` lewat `onMouseDown` (`Terminal.tsx:444`). Overlay ini opaque + `pointer-events` normal, jadi klik nggak tembus. Jangan bikin dia transparan/`pointer-events-none`.
7. **Jangan** bungkus/kondisikan `<Panel id="terminal-area">` (`App.tsx:530`) atau ubah `tabGroups.map` (`:482`) jadi conditional — itu unmount Terminal → `killPty` → semua sesi Claude mati. **Juga jangan** mengkondisikan `<Panel id="browser-pane">` (`:536`) pada `kerjaanOpen` — lihat baris "Browser pane" di tabel Keputusan: BrowserPane unmount duluan, `browserHide()` nggak pernah jalan, webview native malah nutupin canvas.
8. **z-index** `z-30`: di atas pane (`absolute inset-0`, tombol screenshot `z-10`), di bawah semua modal (`fixed z-50`).

## Verifikasi

- `bunx tsc --noEmit` (~7 s, read-only) — satu-satunya gerbang otomatis untuk TS. Flag ketat yang rutin bikin gagal: `noUncheckedIndexedAccess` (indeks array → `T | undefined`), `exactOptionalPropertyTypes`, `noUnusedLocals/Parameters`.
- `bun test` — **file test wajib di `<root>/tests/`, JANGAN di `src/`.** `tsconfig.json:29` `include: ["src"]`, dan `@types/bun` nggak terpasang → `import ... from "bun:test"` di dalam `src/` bikin `tsc` gagal (`TS2307`) dan **seluruh `bun run build` mati**. Alias `@/` tetap resolve dari `tests/` (bun nelusur ke atas ke `tsconfig.json` root, `baseUrl: "."`). Konsekuensi sadar: isi `tests/` nggak ikut di-typecheck.
- `bun run build` (nulis `dist/`), `cargo test --no-run` dari `src-tauri/` (**~4,5 menit** walau inkremental — batch di akhir potong 2, jangan per-langkah). Jangan `cargo check`: Smart App Control blokir binary build-script baru (`os error 4551`). Jangan `cargo clean`.

Isi `tests/kerjaan.test.ts` — cuma logika murni:
- `splitSections`: tiap section, batas tengah malam (task `doneAt` jam 23:59 vs 00:01 → hari beda; `dayKey` lokal bukan UTC), task kelar kemarin nggak muncul di section mana pun.
- umur nunggak: 1 hari, 3 hari, lintas bulan, lintas tahun.
- `buildReport`: rentang hari ini & minggu ini, pengelompokan per project, project kosong nggak dicetak, keadaan kosong.

> **Pembalikan kebijakan yang eksplisit.** `docs/superpowers/plans/2026-06-29-terminal-screenshot.md:18` menyatakan "No test runner exists and none will be added." Ini dibalik untuk logika tanggal — bug tanggal itu senyap dan cuma ketahuan besoknya. Yang dipakai runner **built-in** Bun, jadi tetap **nol dependency baru**; kebijakan "nggak nambah paket test" utuh.

## Risiko & konsekuensi yang sudah diterima

| Risiko | Detail | Sikap |
|---|---|---|
| **Bundle bengkak** | `dist/assets/index-*.js` sekarang 857 KB → ±3–4 MB. Vite bakal ngeluh chunk size. | Diterima. Diredam sebagian: JS **dan** CSS Excalidraw masuk lewat `React.lazy` (CSS di-import di dalam factory-nya) jadi bukan bagian bundel awal — startup nggak kena, cuma buka Kerjaan pertama kali yang nunggu sebentar. |
| **Installer bengkak** | Aset font Excalidraw awalnya 14 MB (234 file), **13 MB di antaranya font CJK Xiaolai** (209 file subset). `frontendDist: "../dist"` menanam semuanya ke binary, dan woff2 sudah terkompresi jadi NSIS nyaris nggak menyusutkannya → installer bakal ±16 MB. | **Xiaolai dibuang** (keputusan pengguna 2026-07-29). Sisa aset **496 KB / 25 file**. Angka nyata dari `bun run tauri build` (2026-07-29): installer **4,82 MB** (5.055.271 byte, naik dari 2,23 MB), binary **8,65 MB** (naik dari ~5 MB). `README.md:15,34,50,309` sudah diperbarui ke 4.8 MB. Konsekuensi yang diterima: cuma glyph **CJK** yang 404 lalu jatuh ke CDN `esm.sh` (butuh internet); Latin/angka/tanda baca tetap 100% offline, dan pengguna nggak nulis aksara CJK. Jalur balik kalau suatu saat perlu: copy ulang `node_modules/@excalidraw/excalidraw/dist/prod/fonts/Xiaolai/` ke `public/excalidraw-assets/fonts/`. `README.md:15,34,50,309` diperbarui **saat rilis** dengan angka nyata dari `bun run tauri build`. |
| **Webview anak nutupin canvas** | Native webview melukis di atas DOM; nggak bisa di-CSS. | Ditangani `useOverlay(true)` → `browserHide()`. Yang hilang **cuma webview native**-nya; DOM browser pane tetap dirender tapi ketutup overlay (overlay-nya menutup seluruh area utama, bukan cuma Panel terminal). Keluar dari Kerjaan → webview muncul lagi dengan state halaman utuh (`hide`, bukan `close`). |
| **Salah centang lewat tengah malam nggak bisa dibatalkan** | Task dengan `doneAt` di hari lain nggak masuk lima bucket; nggak ada pencarian/arsip/filter selain chip project. Datanya tetap di localStorage, cuma nggak terjangkau UI. | Diterima. Harganya: daftar tetap pendek dan nol kode ekstra. Kalau ini kejadian berulang, jalur naik paling murah = toggle "kemarin" di section KELAR (yang sudah collapsible). |
| **Notifikasi cuma jalan pas app nyala** | Dikirim dari frontend (butuh data localStorage). Window "ditutup" cuma hide ke tray (`lib.rs:81`) jadi timer tetap hidup, tapi **Quit dari tray** = mati. Timer WebView2 di window tersembunyi bisa di-throttle → meleset beberapa menit. | Diterima. Pengingat pagi toleran meleset. `Schedule`/`ScheduleEvery.Day` dari plugin **nggak berfungsi di Windows** (desktop.rs cuma baca title/body/icon/sound) — makanya timer sendiri. |
| **Nggak ada sinkronisasi antar-perangkat** | Task di localStorage satu mesin, papan di `%APPDATA%` satu mesin. Ganti laptop = mulai dari nol. | Diterima. Jalur naik: pindahin task ke file (lihat tabel plafon) lalu simpan folder `%APPDATA%\wmux` di cloud drive. |
| **localStorage bisa keapus** | Clear site data / profil WebView2 di-reset = task ilang, papan selamat (dia di disk). | Diterima untuk v1. |
| **Excalidraw pegang skema `elements`** | Upgrade mayor bisa bikin file lama nggak kebaca. | Diterima. File disimpan format resmi `serializeAsJSON` — Excalidraw sendiri yang nanggung migrasi maju. |
| **Nggak ada undo hapus project** | Task + file papan hilang permanen. | Diterima, diredam dialog konfirmasi berangka. |

## Sengaja TIDAK dikerjakan (non-goals)

Subtask · catatan/deskripsi task · prioritas · tag/label · task berulang (recurring) · parser tanggal bahasa alami ("besok jam 3") · syntax `#tag` · dialog form buat nambah task · drag-reorder · tampilan kalender · lebih dari satu papan per project · papan global (lintas project) · kolaborasi/multi-user Excalidraw · sinkron antar-perangkat · arsip & undo hapus project · export papan ke PNG/PDF (fitur bawaan Excalidraw tetap ada, kita nggak nambah tombol) · integrasi Jira/Todoist/Google Tasks/Notion · bikin task dari terminal atau CLI · keterkaitan task ↔ workspace/tab/pane terminal · laporan rentang custom (cuma hari ini & minggu ini) · notifikasi selain pengingat pagi · widget task di sidebar tabs · pencarian/filter selain chip project.
