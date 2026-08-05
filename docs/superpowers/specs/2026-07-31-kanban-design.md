# wmux — Kanban (papan status di dalam Kerjaan) — Design

Status: approved 2026-07-31. Scope: v1, **satu potong**. Menumpuk di atas Kerjaan v0.5.0 (commit `3914111`).

## Tujuan

Daftar Kerjaan ber-section tanggal jawab pertanyaan "kapan", tapi nggak jawab "sampai mana". Task yang lagi setengah jalan kelihatan persis sama dengan task yang belum disentuh. **Kanban** = mode kedua di dalam view Kerjaan yang sudah ada — toggle `[List] [Kanban]` di header — dengan tiga kolom status klasik **BELUM | DIKERJAIN | KELAR**, seret kartu buat pindah kolom. Nol field enum: status **diturunkan** dari dua stempel waktu (`startedAt`, `doneAt`) lewat fungsi murni, jadi keadaan mustahil nggak bisa diketik dan data localStorage lama valid tanpa migrasi. Drag pakai HTML5 native (nol dependency baru) — yang **mengharuskan** satu flag di `tauri.conf.json`, kalau nggak drag-nya mati senyap di Windows. Tanggal dan status saling bebas: menyeret kartu nggak pernah mengubah `plannedFor`.

## Keputusan

| Aspek | Pilihan |
|---|---|
| Kolom | **BELUM / DIKERJAIN / KELAR** — status klasik, tiga kolom, tetap. Bukan per-tanggal (itu sudah kerjaan mode list), bukan per-project (chip project sudah ada). |
| Model status | **Nol field `status`.** Satu field baru saja: `startedAt: number \| null`. Status = fungsi murni `statusOf(t)` di `src/lib/kerjaan.ts`. Konsekuensi yang dibeli: kombinasi mustahil (`status: "done"` tapi `doneAt: null`) **nggak bisa diketik**, dan task lama di localStorage otomatis sah — field yang hilang dibaca sebagai belum-mulai. |
| Gerbang tulis | **Satu**: `setStatus(id, next)` di `src/stores/tasksStore.ts`. `toggleDone` (`:127-134`) diubah jadi pembungkus tipis di atasnya. Kotak centang di list, seret kartu, dan tombol maju/mundur **semua** lewat pintu yang sama — nggak ada jalur kedua yang bisa lepas sinkron. |
| Aritmetika transisi | Ditaruh di modul murni sebagai `statusFields(t, next, now)`; `setStatus` cuma `map` + panggil. Alasannya cuma satu: invarian transisi wajib diuji `bun test` (keputusan test di bawah) dan modul murni itu satu-satunya yang bisa diimpor tanpa DOM/localStorage. Gerbang tulisnya tetap `setStatus`. |
| Tempat | Toggle `[List] [Kanban]` di header view Kerjaan. Mode kanban ambil **seluruh lebar** — `<Group>`/`<Panel>` split-nya nggak dirender sama sekali, papan Excalidraw ikut hilang. Mode terakhir diingat di `tasksStore` (ikut persist). |
| Cakupan | Kanban pakai chip project yang **sama** (`filterProjectId`) — `<ProjectChips>` dirender apa adanya di kedua mode. Chip `semua` = semua project barengan. **Nggak ada filter kedua**, nggak ada dropdown, nggak ada swimlane. |
| Gestur | **HTML5 drag & drop native** (`draggable` + `onDragStart`/`onDragOver`/`onDrop`). Nol dependency. Butuh `"dragDropEnabled": false` di `tauri.conf.json` — lihat bagian Drag. |
| Aksesibilitas | Drag HTML5 **nggak punya jalur keyboard sama sekali**. Karena itu tiap kartu wajib punya tombol maju (dan mundur untuk kolom selain BELUM). Ini bukan fitur tambahan, ini satu-satunya cara kanban bisa dipakai tanpa mouse. |
| Status × tanggal | Saling bebas. Seret **nggak pernah** menyentuh `plannedFor`. Kompensasinya: baris di mode list yang statusnya `doing` dapat penanda `▶` kecil, di section mana pun dia duduk. |
| Kolom KELAR | 7 hari kalender terakhir termasuk hari ini. Sengaja **beda** dari section `KELAR HARI INI` di list (1 hari) — lihat catatan di bawah tabel kolom. |
| Test | `bun test`, file baru `tests/kanban.test.ts`. Fungsi murni baru, **bukan** memperlebar `splitSections` — `tests/kerjaan.test.ts:182-185` mengunci bentuk `Sections` dengan `toEqual` lima kunci. |

## Bentuk data

### `Task` sesudah tambahan — `src/lib/kerjaan.ts:13`

```ts
export interface Task {
  id: string;
  title: string;
  projectId: string;
  plannedFor: string | null; // 'YYYY-MM-DD' local; null = "someday"
  doneAt: number | null;     // epoch ms; null = not done yet
  startedAt: number | null;  // epoch ms; null = not started — SATU-SATUNYA field baru
}
```

Wajib **required**, bukan `startedAt?: number`. Alasan: `exactOptionalPropertyTypes` bikin field opsional rewel di tiap `{...t, startedAt: x}`, dan yang lebih penting — `tsc` jadi menolak `addTask` (`tasksStore.ts:92-104`) sampai field-nya diisi. Itu satu-satunya error compile yang menjamin kamu nggak lupa.

> Tipenya **berbohong sedikit di runtime** dan itu disengaja. `persist` di `tasksStore.ts:161` cuma `{ name: "wmux-tasks" }` — nol `version`, nol `migrate`, dan merge default zustand itu shallow (`{...currentState, ...persistedState}`). Array `tasks` dari localStorage menimpa **utuh**, jadi tiap objek task lama masuk dengan `startedAt === undefined` walau tipenya bilang `number | null`. Karena itu **semua** pembacaan `startedAt` wajib lewat cek truthy (`statusOf`, `statusFields`) — nol perbandingan `=== null` di jalur baca. `ponytail:` ini menghemat blok `version: 1` + `migrate` yang cuma menambal satu field. Plafon: begitu ada field ketiga yang butuh default non-null, baru pasang `version`/`migrate` beneran.
>
> Kebalikannya berlaku untuk field **top-level** store: kunci yang nggak ada di objek persist (`kerjaanMode`) nggak menimpa apa pun, jadi nilai initializer yang menang. Aman tanpa migrasi. Bedanya: `tasks` itu satu kunci yang **ada** dan isinya array — dia menimpa utuh sampai ke dalam.

### Kontrak `statusOf`

```ts
export type TaskStatus = "todo" | "doing" | "done";

/** Truthy checks on purpose: localStorage tasks from v0.5.0 have startedAt === undefined. */
export function statusOf(t: Task): TaskStatus {
  return t.doneAt ? "done" : t.startedAt ? "doing" : "todo";
}
```

`doneAt` menang atas `startedAt` — task yang pernah dimulai lalu kelar tetap KELAR, `startedAt`-nya disimpan buat riwayat (dan buat kembali ke DIKERJAIN tanpa kehilangan umur). Epoch `0` kebaca falsy: itu 1 Jan 1970, nggak akan pernah muncul dari `Date.now()`.

### Semantik `setStatus(id, next)` — per transisi

`statusFields(t, next, now)` mengembalikan pasangan `{ startedAt, doneAt }`; `setStatus` cuma `map` id yang cocok. `now` dioper dari `Date.now()` di store supaya fungsinya bisa diuji.

| `next` | `startedAt` | `doneAt` | Kenapa |
|---|---|---|---|
| `"todo"` | `null` | `null` | Balik ke nol. Dua-duanya dikosongkan — kalau `startedAt` dibiarkan, kartu langsung ketarik balik ke DIKERJAIN pas render berikutnya. |
| `"doing"` | `t.startedAt \|\| now` | `null` | Mulai kalau belum pernah, **pertahankan** kalau sudah. Menarik kartu dari KELAR balik ke DIKERJAIN nggak me-reset umurnya. |
| `"done"` | `t.startedAt \|\| null` | `now` | "Kapan mulai" tetap kesimpan. Task yang langsung dicentang dari BELUM sah punya `startedAt: null` — `statusOf` tetap `"done"`. |

**`||`, bukan `??`, dan `now`, bukan `Date.now()`.** Dua-duanya wajib: `??` meloloskan `startedAt: 0`, dan `statusOf` membaca `0` sebagai **belum mulai** (truthy check, `:53`) — kartunya lompat balik ke BELUM di render berikutnya dan invarian di bawah bohong. `Date.now()` di dalam fungsi murni bikin test nggak deterministik; `now` dioper dari `setStatus`.

Invarian yang dijamin tabel ini (dan yang diuji): `next === "done"` ⇒ `doneAt !== null`; `next !== "done"` ⇒ `doneAt === null`; `next === "todo"` ⇒ `startedAt === null`; `next === "doing"` ⇒ `startedAt !== null`. Nggak ada satu pun keluaran yang `statusOf`-nya beda dari `next`.

```ts
toggleDone: (id) => {
  const t = get().tasks.find((x) => x.id === id);
  if (t) get().setStatus(id, t.doneAt ? "todo" : "done");
},
```

> **Konsekuensi yang diterima:** membatalkan centang lewat kotak centang di list membuang `startedAt` — task balik ke BELUM, bukan ke DIKERJAIN. Kotak centang punya dua keadaan, jadi tujuannya cuma bisa satu, dan `"todo"` itu satu-satunya yang jujur (kalau ke `"doing"`, task yang nggak pernah dimulai tiba-tiba punya `startedAt`). Mau lanjut ngerjain? Seret kartunya, atau pencet tombol maju.

### State mode — `src/stores/tasksStore.ts`

```ts
kerjaanMode: "list" | "kanban";      // default "list"; ikut persist tanpa migrasi
setKerjaanMode(m: "list" | "kanban"): void;
setStatus(id: string, next: TaskStatus): void;
```

`setKerjaanMode` **cuma** menyentuh satu field. Dilarang menyenggol `selectedTaskId` / `lastBoardProjectId` / `filterProjectId` — alasannya di bagian "Ganti mode & flush papan".

## Aturan kolom — `splitKanban(tasks, today)`

Fungsi **baru** di `src/lib/kerjaan.ts`, bukan pelebaran `splitSections` (`:129-152`). `tests/kerjaan.test.ts:182-185` membandingkan seluruh objek `Sections` dengan `toEqual` lima kunci — bucket keenam langsung memecahkannya. Sama seperti `splitSections`, fungsi ini **nggak** memfilter project (pemanggil yang memfilter, pola `TaskList.tsx:88-91`) dan **nggak** memutasi input.

```ts
export interface Columns { todo: Task[]; doing: Task[]; done: Task[] }
export function splitKanban(tasks: Task[], today: string): Columns;
```

| Kolom | Rumus | Urutan | Label di kartu |
|---|---|---|---|
| `BELUM` | `statusOf(t) === "todo"` | `plannedFor` **naik**, `null` di paling bawah | badge tanggal |
| `DIKERJAIN` | `statusOf(t) === "doing"` | `plannedFor` **naik**, `null` di paling bawah | badge tanggal + umur `sejak N` (peringatan kalau ≥ 3 hari) |
| `KELAR` | `statusOf(t) === "done" && dayKey(new Date(t.doneAt)) >= addDays(today, -6)` | `doneAt` **turun** (paling baru di atas) | badge tanggal (**sama** dengan kolom lain — nggak ada badge "jam selesai") |

Perbandingan jendela 7 hari itu **perbandingan string** `'YYYY-MM-DD'` — sah karena zero-padded, dan `addDays` (`kerjaan.ts:80`) memang menerima `n` negatif. `addDays(today, -6)` = hari tertua yang masih masuk; bersama hari ini pas tujuh tanggal.

**Comparator-nya baru, jangan pakai ulang `byPlanned`** (`kerjaan.ts:117-121`): dia memetakan `null` ke `""`, dan `""` lebih kecil dari tanggal mana pun → `null` naik ke **atas**. Kanban butuh sebaliknya:

```ts
/** Ascending by plannedFor, nulls last. Array.sort is stable → equal keys keep creation order. */
const byPlannedNullLast = (a: Task, b: Task) => {
  if (a.plannedFor === b.plannedFor) return 0;
  if (a.plannedFor === null) return 1;
  if (b.plannedFor === null) return -1;
  return a.plannedFor < b.plannedFor ? -1 : 1;
};
```

> **Dua jendela KELAR yang berbeda di satu fitur, sengaja.** Section `KELAR HARI INI` di list tetap 1 hari (`splitSections` membuang task yang kelar di hari lain, `kerjaan.ts:136-140`) supaya daftarnya tetap pendek. Kolom KELAR di kanban 7 hari karena papan status tanpa kolom kelar yang berisi itu papan yang timpang. Efek sampingnya bagus: risiko "salah centang lewat tengah malam nggak bisa dibatalkan" dari spec v1 (`2026-07-29-kerjaan-design.md:313`) sekarang **punya jalan keluar** — buka kanban, seret kartunya keluar dari KELAR. Berlaku sampai 7 hari; lewat itu tetap nggak terjangkau UI.

### Label kartu — semuanya fungsi murni

```ts
/** "belum dijadwal" | "3 hari" | "hari ini" | "besok" | "Sel, 4 Agu" */
export function badgeLabel(plannedFor: string | null, today: string): string;

/** "baru mulai" | "sejak 12 menit" | "sejak 4 jam" | "sejak 8 hari" */
export function sinceLabel(startedAt: number, now: number): string;

/** Umur >= 72 jam. */
export function isStale(startedAt: number, now: number): boolean;
```

- `badgeLabel` menumpang `overdueLabel` (`:155`) dan `labelTerjadwal` (`:160`) yang sudah ada; yang baru cuma cabang `null` → `"belum dijadwal"` dan `=== today` → `"hari ini"`. Sengaja **beda** dari `extra` milik `TaskRow` (`TaskRow.tsx:47-54`) yang mengembalikan `null` untuk hari ini: baris di list mewarisi konteks dari judul section-nya, kartu kanban nggak punya itu. Kartu selalu menyebut tanggalnya.
- Warna destructive dihitung di komponen dengan rumus yang sama persis dengan `TaskRow.tsx:43` (`plannedFor !== null && plannedFor < today`). Dua baris, nggak perlu tuple balikan.
- **Nggak ada badge "jam selesai"** di kolom KELAR. Keputusan #12 mengunci isi kartu (judul + titik warna + badge tanggal + tombol) dan "kapan kelarnya" sudah kebaca dari urutan kolom (`doneAt` turun). Kartu KELAR pakai `badgeLabel(plannedFor)` yang sama persis dengan dua kolom lain — satu aturan badge untuk semua kartu, nol cabang, nol fungsi tambahan. Jam selesai tetap ada di mode list (`TaskRow.tsx:48`, `timeLabel`).
- `sinceLabel`/`isStale` menghitung **waktu berlalu**, bukan hari kalender: `sejak 8 hari` artinya 8×24 jam, dan ambang peringatan = 72 jam. Satu definisi "hari" per fungsi, konsisten antara label dan ambangnya. Ini rem, bukan akuntansi. `now` dioper dari luar supaya bisa diuji.

**Nggak ada batas WIP.** Kolom DIKERJAIN yang penuh cukup kelihatan penuh, dan tumpukan `sejak 8 hari` merah lebih jujur daripada angka larangan.

## Quick-add di kanban

Satu input, **cuma di kolom BELUM**, di **dasar** kolom.

| Aspek | Nilai |
|---|---|
| `plannedFor` | **`null`** ("Suatu hari"). Nggak mengarang "hari ini" — kanban itu papan status, dia nggak tahu apa-apa soal jadwal. |
| `projectId` | `filterProjectId ?? lastProjectId ?? projects[0]?.id ?? null`, persis aturan `TaskList.tsx:22-24`. Kalau `null` → input disabled, placeholder `Bikin project dulu`. |
| Enter | Tambah + kosongkan, fokus tetap. Escape: kosongkan + blur. |

Komponen `QuickAdd` **dipindah utuh** dari `TaskList.tsx:20-46` ke `src/components/kerjaan/QuickAdd.tsx` (nol perubahan perilaku), lalu diimpor dua-duanya. Alasan: aturan "project aktif" cuma boleh punya satu definisi di repo ini.

Kartu baru muncul di **paling bawah** kolom BELUM (`plannedFor === null` → null di akhir, keputusan urutan). Karena itu input-nya ditaruh di dasar kolom: kartunya nongol tepat di atas tempat kamu ngetik. Badge-nya `belum dijadwal` — kasih tanggal nanti dari mode list.

**`projects.length === 0` di kanban: tiga kolom kosong tetap dirender, nol pesan khusus.** Beda dari mode list yang mengganti seluruh isi dengan "Belum ada project. Bikin dulu di atas." (`TaskList.tsx:130-133`) — dan itu **disengaja**, bukan kelupaan. Di kanban, `<ProjectChips>` dengan tombol `+`-nya duduk tepat di atas kolom dan quick-add di BELUM sudah bilang `Bikin project dulu`, jadi jalan keluarnya sudah kelihatan dua kali. Menambah cabang `projects.length === 0` cuma menambah kode untuk mengulang informasi yang sudah ada di layar. Penting karena `kerjaanMode` ikut persist: user yang terakhir menutup app di mode kanban lalu localStorage-nya bersih mendarat langsung di layar ini — masuk daftar smoke.

## Drag & drop

### Flag Tauri yang wajib

```jsonc
// src-tauri/tauri.conf.json — di dalam app.windows[0] (:13-25), sebaris dengan properti window lain
"dragDropEnabled": false,
```

Bukan opsional, dan bukan tebakan — diverifikasi ke crate yang **terpasang**:

| Bukti | Isi |
|---|---|
| `tauri-utils-2.9.2/src/config.rs:1943-1947` | *"Whether the drag and drop is enabled or not on the webview. By default it is enabled. **Disabling it is required to use HTML5 drag and drop on the frontend on Windows.**"* |
| `tauri-runtime-wry-2.11.2/src/lib.rs:4861` | Handler drag-drop wry cuma dipasang `if webview_attributes.drag_drop_handler_enabled`. |
| `wry-0.55.1/src/webview2/mod.rs:150-158` | Begitu handler itu ada, wry memanggil `SetAllowExternalDrop(false)` lalu me-register `IDropTarget` miliknya sendiri di HWND anak WebView2. **Itu** yang merampas drop dari halaman. |
| `tauri-utils-2.9.2/src/config.rs:1916` | `WindowConfig` pakai `deny_unknown_fields` → salah ketik kunci = `tauri.conf.json` gagal parse waktu build, **bukan** diabaikan diam-diam. Nama wajib camelCase persis: `dragDropEnabled`. |

Yang hilang: event `tauri://drag-enter` / `drag-over` / `drag-drop` / `drag-leave` dan `WindowEvent::DragDrop` berhenti diemit untuk window `main` — itu satu-satunya jalur buat dapat **path absolut** file yang di-drop. **Nol pemakaian** hari ini: grep `onDragDropEvent|tauri://drag|dataTransfer|draggable|onDrop|onDragOver` di `src/` = 0 hit, `drag_drop|dragDrop|drag-drop` di `src-tauri/` = 0 hit. Nggak ada fitur yang regresi — tapi biayanya **bukan** nol, lihat bagian berikutnya.

### Penjaga drop global — WAJIB, satu paket dengan flag itu

Flag itu punya **arah kedua** yang gampang kelewat. Baca ulang `wry-0.55.1/src/webview2/mod.rs:150-158`: `SetAllowExternalDrop(false)` dipanggil **di dalam** `drop_handler.map(|handler| …)`. Nggak ada handler = panggilan itu nggak pernah jalan = `AllowExternalDrop` tetap di **default `true`** milik WebView2. Jadi mematikan flag bukan cuma menghidupkan HTML5 DnD kita; dia juga mengembalikan **perilaku drop default Chromium ke seluruh halaman**, dan default itu untuk file yang dijatuhkan = **navigasi ke `file:///…`**.

Grepnya sendiri yang jadi buktinya: 0 hit `draggable|onDrop|onDragOver|dataTransfer` di `src/` berarti area terminal, sidebar, tab bar, header — **semuanya** nol `preventDefault`. Jatuhkan satu file dari Explorer ke pane terminal → frame utama pindah halaman → seluruh pohon React hilang, termasuk tiap `<Terminal>` (= `killPty`, semua sesi mati), dan `Ctrl+R`/`F5` diblokir (`App.tsx:343`) jadi nggak ada jalan balik selain restart. Persis kelas kerusakan yang batasan keras larang, dibawa masuk oleh satu baris config. Gejala kecil dari akar yang sama: menjatuhkan kartu ke `<input>` rename project (`ProjectChips.tsx:63-74`) menyisipkan id task mentah ke dalam input.

Penawarnya dua baris, sekali, di `src/main.tsx` (**bukan** `App.tsx` — batasan "jangan sentuh App.tsx" tetap utuh):

```ts
// dragDropEnabled:false (tauri.conf.json) leaves WebView2's AllowExternalDrop at
// its default true, which hands the whole page back to Chromium's default drop
// behaviour: dropping a file NAVIGATES the frame and takes every PTY with it.
// The kanban columns and Excalidraw preventDefault in their own handlers first —
// these window listeners only neutralise everything nobody handles.
for (const type of ["dragover", "drop"] as const) {
  window.addEventListener(type, (e) => e.preventDefault());
}
```

Aman untuk kanban: `drop` menggelembung dari kolom ke `window`, jadi handler kolom (dan `setStatus`) sudah jalan duluan; aksi default dieksekusi **sesudah** dispatch selesai, jadi listener di fase bubble masih sempat membatalkannya. Aman untuk Excalidraw: bundle-nya `preventDefault` sendiri di handler-nya sebelum event nyampe `window`.

Cakupan flag-nya cuma webview window **main**. Webview anak browser (`src-tauri/src/browser.rs:35`, `WebviewBuilder::new`) tetap default `drag_drop_handler_enabled: true` — pane browser masih pegang `IDropTarget` wry. Nggak masalah (Kerjaan menyembunyikannya lewat `useOverlay`), tapi perilakunya memang beda antar-pane.

### Mekanik

- **Sumber**: seluruh kartu, `draggable` + `onDragStart` → `e.dataTransfer.setData("text/plain", task.id)` + `effectAllowed = "move"`.
- **Target**: seluruh kolom (termasuk area kosong di bawah kartu terakhir), bukan celah antar-kartu. `onDragOver` → `e.preventDefault()` **tanpa syarat** — tanpa ini `onDrop` nggak pernah jalan. Jangan coba membaca `dataTransfer` di `dragover`: payload-nya protected di situ, `getData` balikin string kosong.
- **Drop**: `const id = e.dataTransfer.getData("text/plain")` → `setStatus(id, kolom)`.
- **Guard drop sekolom** (satu baris, wajib): kalau `statusOf(task) === kolom`, **return**. Jatuhin kartu KELAR ke kolom KELAR akan me-restamp `doneAt = Date.now()` dan melompatkan kartunya ke puncak kolom — perubahan senyap yang bikin kamu nggak percaya lagi sama papan sendiri. Transisi ke `"todo"`/`"doing"` kebetulan idempoten, `"done"` tidak.
- **File asing di dalam kolom**: aman by construction — `getData("text/plain")` isinya bukan id task, `find` nggak menemukan apa pun, no-op. Nggak perlu validasi tambahan. Di **luar** kolom bukan urusan by-construction: itu tugas penjaga drop global di `main.tsx`.
- **Sorotan kolom**: `ring-1 ring-primary/40` di kolomnya sendiri, state `dragOverCol`. **Jangan** pakai overlay/indikator terpisah — kalau lupa `pointer-events-none`, overlay itu menelan `dragover`/`drop` target di bawahnya (`pointer-events: none` memblokir event drag juga). Ring di elemen kolom = nol overlay, nol jebakan.
- `dragleave` juga menyala saat kursor pindah ke elemen **anak**. Bersihkan sorotan cuma kalau `!e.currentTarget.contains(e.relatedTarget as Node | null)`, plus bersihkan di `onDrop` dan `onDragEnd`.
- **Escape** membatalkan drag secara native dan aman: `App.tsx` nggak pernah mencegat Escape (guard `kerjaanOpen` di `:374` itu blanket return), dan Escape milik `CommandPalette.tsx:58-70` di-guard `&& open`.
- **Jangan** taruh kanban di dalam subtree ber-`.allow-select`: aturannya `.allow-select, .allow-select *` memaksa `cursor: text` ke semua turunan (`styles.css:94-96`) dan mengalahkan `cursor-grab`. Kanban punya subtree sendiri, di luar pembungkus `userSelect: "text"` milik papan (`KerjaanView.tsx:58`).
- `html { user-select: none }` (`styles.css:86`) **nggak** memblokir `draggable="true"` — mekanisme terpisah di Chromium. Malah menguntungkan: nggak ada teks terseleksi yang bisa jadi drag source nggak sengaja.

### Jalur keyboard (wajib, bukan pelengkap)

HTML5 drag nggak bisa dipakai tanpa mouse. Titik. Karena itu tiap kartu punya `<button>` beneran (tab-reachable, Enter/Space jalan, `e.stopPropagation()` di `onClick`):

| Kolom kartu | Tombol |
|---|---|
| BELUM | `→` maju ke DIKERJAIN |
| DIKERJAIN | `←` mundur ke BELUM · `→` maju ke KELAR |
| KELAR | `←` mundur ke DIKERJAIN |

Tombol = **satu kolom** per pencetan. Lompat dua kolom (KELAR → BELUM = membatalkan centang, keputusan #6) dilakukan dengan menyeret. `aria-label` eksplisit per tombol (`Mulai kerjain: <judul>`, `Tandai kelar: <judul>`, dst.), pola `TaskRow.tsx:71`.

**Restorasi fokus wajib, satu paket dengan tombolnya.** Tiap kolom adalah `<ul>` terpisah di instance `Column` yang berbeda, jadi sesudah `setStatus` React **nggak bisa** memindahkan node antar-parent: dia meng-unmount `<li>` dari kolom asal dan mount `<li>` baru di kolom tujuan. Tombol yang lagi fokus ikut terhapus dan `document.activeElement` jatuh ke `<body>`. Tanpa penanganan, tombol ini cuma bisa dipakai **sekali per sesi Tab** — untuk kartu kedua kamu harus Tab dari awal dokumen lagi, lewat sidebar, tab bar, chip, dan semua kartu sebelumnya. Itu bukan "jalur keyboard", itu demo.

Penangannya: `Kanban` menyimpan `focus: { id, dir } | null`; tombol memanggil `setStatus` lalu mencatat id + arahnya; `KanbanCard` yang id-nya cocok memfokuskan tombol ber-`data-dir` yang sama sesudah mount. Kalau arah itu **nggak ada** di kolom tujuan (KELAR cuma punya tombol mundur, BELUM cuma punya maju), fokus jatuh ke `<li>` kartunya (`tabIndex={-1}`) — **bukan** ke tombol pertama yang tersedia. Revisi pertama dokumen ini menulis "tombol pertama" dan itu salah: di kolom ujung, tombol pertama = tombol arah **sebaliknya**, jadi menahan Enter (keydown auto-repeat) bikin kartu bolak-balik antar dua kolom dan tiap lompatan nge-restamp `startedAt`/`doneAt` — kerusakan data senyap dari satu tombol yang ketahan. Fokus di `<li>` bikin Tab tetap lanjut dari kartu itu, dan Enter di `<li>` nggak mengaktifkan apa-apa. Efeknya jalan **di mount**, jadi dep-nya nggak perlu berubah untuk pencetan kedua ke arah yang sama. ~10 baris, nol API baru, nol dependency. Kriteria lulusnya bukan "tombolnya ada" tapi **Enter dua kali berturut-turut tanpa menyentuh mouse memindahkan kartu dua kolom**.

Konsekuensi kecil yang diterima: tombol-tombol itu ada **di dalam** kartu yang `draggable`, jadi klik-dengan-getar bisa memulai drag alih-alih meng-klik. Kalau lepasnya di kolom yang sama, guard drop-sekolom bikin itu no-op.

## Status × tanggal

Saling bebas, dan itu inti desainnya. Menyeret kartu **nggak pernah** mengubah `plannedFor`; mengubah tanggal di mode list nggak pernah mengubah status.

Akibatnya satu task bisa nongol sebagai "nunggak 3 hari" di section KELEWAT **dan** duduk di kolom DIKERJAIN — itu bukan kontradiksi, itu memang keadaannya: sudah dimulai, tetap lewat tanggal.

Supaya mode list nggak buta soal status, `TaskRow` dapat penanda kecil `▶` (lucide `Play`, `size-2.5`, `text-primary/70`, `role="img"` + `aria-label="lagi dikerjain"`) waktu `statusOf(task) === "doing"`, ditaruh setelah titik warna project. Muncul di section mana pun task itu duduk — KELEWAT, HARI INI, TERJADWAL, SUATU HARI. Nggak ada perubahan lain di `TaskRow`: kotak centangnya tetap memanggil `toggleDone` (`TaskRow.tsx:74-77`), yang sekarang jalan di atas `setStatus`.

## Ganti mode & flush papan

Ini bagian paling gampang bikin kehilangan data, jadi eksplisit.

Mode kanban **meng-unmount** `<KerjaanBoard key={boardProject.id} projectId={boardProject.id} />` (`KerjaanView.tsx:63`) karena seluruh cabang `<Group>` berhenti dirender. Yang menyelamatkan coretan terakhir adalah cleanup `useEffect(() => () => flush(projectId), [projectId])` (`KerjaanBoard.tsx:121-123`) — dia menutup `projectId` yang **terakhir dirender** dan menulis `pending.current` lewat `saveBoard` (`:87-95`).

Syarat supaya itu tetap benar:

1. Cabang mode ditaruh **di dalam** `KerjaanView`, membungkus `<Group>` seutuhnya. `key={boardProject.id}` tetap di `<KerjaanBoard>`, **nggak** pindah ke `<Excalidraw>` — komentar `KerjaanView.tsx:60-62` masih berlaku kata per kata.
2. `setKerjaanMode` cuma menulis satu field. Kalau dia ikut mengosongkan `selectedTaskId` atau `lastBoardProjectId`, `boardProject` berubah **di commit yang sama** dengan unmount, dan cleanup-nya bisa nutup `projectId` yang salah → gambar project A ditulis ke file project B. Satu field, satu baris.
3. Menyembunyikan papan pakai CSS (`hidden`) **bukan** alternatif yang setara: unmount = tulis sekarang, hidden = nunggu timer 800 ms atau `blur`. Kita mau tulis sekarang.
4. `deadBoards` (`KerjaanBoard.tsx:70`) nggak disentuh — urutan `deadBoards.add()` → `removeProject()` → `deleteBoard()` di `HapusProjectDialog.tsx:102-111` tetap apa adanya.

Akibat **kedua** dari unmount itu, yang bukan soal data tapi harus disebut: `<Group>` (`KerjaanView.tsx:31`) nggak punya `autoSaveId`, jadi lebar split-nya nggak disimpan di mana pun. Tiap perjalanan list → kanban → list mengembalikan `<Panel id="kerjaan-list">` ke `defaultSize={38}`, membuang lebar yang baru saja kamu tarik lewat `<Separator>`. **Diterima, dan sengaja nggak diperbaiki di potong ini**: reset itu sudah terjadi hari ini setiap kali Kerjaan ditutup (`App.tsx:604` `{kerjaanOpen && <KerjaanView />}` meng-unmount `<Group>` yang sama), jadi kanban cuma menambah satu pemicu ke perilaku yang sudah ada — bukan kelas kerugian baru. `ponytail:` plafonnya satu atribut, `autoSaveId="kerjaan"` di `<Group>`, yang menyimpan ukuran ke localStorage sendiri. Begitu lebar panel kerasa sering hilang, pasang itu — di potong terpisah, karena itu fitur baru untuk mode list, bukan bagian kanban.

Balik ke mode list: `KerjaanBoard` mount lagi dan memuat ulang dari disk (`loadBoard`, `:103`). Karena klik kartu memanggil `selectTask(id)` (yang juga memindahkan `lastBoardProjectId`, `tasksStore.ts:152-157`), papan yang mount itu papan project dari kartu terakhir yang kamu klik. Persis perilaku klik baris di list.

`HapusProjectDialog` dirender sebagai saudara terakhir di root `KerjaanView` (`:73`), **di luar** cabang mode → dialog hapus project jalan di kedua mode tanpa diduplikasi.

## Interaksi kartu

| Aksi | Efek |
|---|---|
| Klik kartu | `selectTask(id)` — papan ngikut waktu balik ke mode list |
| Klik tombol maju/mundur | `setStatus` saja, `e.stopPropagation()` — **nggak** ikut memilih |
| Mulai seret | `e.stopPropagation()` di `onDragStart` — seret bukan pilih |
| Kartu terpilih | `bg-primary/10`, pola `TaskRow.tsx:64` |

Isi kartu, dari kiri: titik warna project (`size-2 shrink-0 rounded-full` + inline style, pola `TaskRow.tsx:92-95` — **read-only**, nggak ada pemilih project di kanban) · judul (truncate) · badge tanggal · tombol status. Umur `sejak N` cuma di kolom DIKERJAIN. Gaya teks kecil ikut sekitarnya: `font-mono text-[10px]` untuk badge, `text-xs` untuk judul, chip/pill pakai pola `ProjectChips.tsx:7-9`.

## File yang ditambah / disunting

**Create**

- `src/components/kerjaan/Kanban.tsx` — root mode kanban: header (ikon + "Kerjaan" + `<ModeToggle>`), `<ProjectChips onAskDelete={...} />`, lalu tiga kolom `flex-1` masing-masing `overflow-y-auto`. Dinamai `Kanban`, **bukan** `KanbanBoard` — di folder ini "Board" sudah berarti papan coret Excalidraw (`KerjaanBoard.tsx`) dan dua arti untuk satu kata di satu folder itu jebakan.
- `src/components/kerjaan/KanbanCard.tsx` — kartu + `draggable` + tombol maju/mundur.
- `src/components/kerjaan/ModeToggle.tsx` — dua tombol `[List] [Kanban]`, baca/tulis `kerjaanMode`. Dipakai dua header, jadi satu file.
- `src/components/kerjaan/QuickAdd.tsx` — **pindahan** dari `TaskList.tsx:20-46`, nol perubahan perilaku.
- `tests/kanban.test.ts` — wajib di `<root>/tests/`, lihat Verifikasi.

**Modify**

- `src/lib/kerjaan.ts` — `Task.startedAt` (`:13`); `TaskStatus`, `statusOf`, `statusFields`, `Columns`, `splitKanban`, `byPlannedNullLast`, `badgeLabel`, `sinceLabel`, `isStale`. **Tetap nol import** — header `:1-5` masih mengikat.
- `src/stores/tasksStore.ts` — `kerjaanMode` + `setKerjaanMode` + `setStatus` di interface (`:10-35`); `startedAt: null` di `addTask` (`:96-102`); `toggleDone` (`:127-134`) jadi pembungkus. `persist` (`:161`) **nggak** disentuh.
- `src/components/kerjaan/KerjaanView.tsx` — cabang mode membungkus `<Group>` (`:29-72`).
- `src/components/kerjaan/TaskList.tsx` — `QuickAdd` diimpor (hapus definisi lokal `:20-46`), `<ModeToggle />` di header (`:111`, sebelum dua tombol laporan).
- `src/components/kerjaan/TaskRow.tsx` — penanda `▶` untuk `statusOf(task) === "doing"`, setelah blok titik warna (`:83-116`).
- `src-tauri/tauri.conf.json` — `"dragDropEnabled": false` di `app.windows[0]` (`:13-25`).
- `src/main.tsx` — penjaga drop global (dua listener `window`, satu paket dengan flag di atas). Satu-satunya file di luar `kerjaan/` yang disentuh, dan **bukan** `App.tsx`.
- `tests/kerjaan.test.ts` — pabrik `task()` (`:23-31`) += `startedAt: null`. Isi `tests/` nggak ikut typecheck, jadi nggak ada gerbang yang menangkap ini — dikerjakan karena benar, bukan karena dipaksa compiler.

Tombol laporan tetap **cuma di mode list**. `buildReport` nggak tahu apa-apa soal status dan nggak perlu tahu.

## Verifikasi

- `bunx tsc --noEmit` (~7 s) — satu-satunya gerbang otomatis untuk TS. Yang bakal menggigit di sini: `Task.startedAt` required bikin `addTask` gagal sampai diisi (itu memang gunanya), `noUncheckedIndexedAccess` di hasil sort/indeks, `noUnusedParameters` di handler drag yang nggak memakai `e`.
- `bun test` — **file test wajib di `<root>/tests/`, JANGAN di `src/`.** `tsconfig.json:29` `include: ["src"]` dan `@types/bun` nggak terpasang → `import ... from "bun:test"` di dalam `src/` bikin `tsc` gagal (`TS2307`) dan **seluruh `bun run build` mati**. Alias `@/` tetap resolve dari `tests/`.
- `bun run build`, lalu `cargo test --no-run` dari `src-tauri/` (~4,5 menit). **`cargo test --no-run` itu satu-satunya gerbang otomatis yang mem-parse `tauri.conf.json`** — kalau `dragDropEnabled` salah ketik, di situlah ketahuan (`deny_unknown_fields`). Jangan `cargo check` (Smart App Control blokir binary build-script baru, `os error 4551`). Jangan `cargo clean`.

Isi `tests/kanban.test.ts` — pabrik `task()` disalin dari `tests/kerjaan.test.ts:23-31` (9 baris; lebih murah daripada modul helper bersama), `TODAY = "2026-07-31"`, setiap `Date` dibangun dengan konstruktor **lokal**:

| Yang diuji | Kasus |
|---|---|
| `statusOf` | keempat kombinasi (`null/null`, `start/null`, `null/done`, `start/done`) + **legacy** `startedAt: undefined` → `"todo"` |
| `statusFields` | tiap transisi × tiap status asal; assert invarian pasangan field, termasuk `done → todo` mengosongkan **dua-duanya**; `doing → doing` mempertahankan `startedAt` lama; asal ber-`startedAt: 0` → `"doing"` menghasilkan `now` (jebakan `??`) |
| `splitKanban` — batas | `doneAt` tepat di `addDays(today, -6)` jam 00:00 **masuk**; `addDays(today, -7)` jam 23:59 **keluar dari semua kolom**; batas tengah malam 23:59 vs 00:01 (regresi anti-`toISOString`) |
| `splitKanban` — urutan | BELUM/DIKERJAIN naik dengan `null` **di akhir**; kunci sama = urutan input; KELAR turun by `doneAt` |
| `splitKanban` — kontrak | nggak memfilter project; nggak memutasi input (`structuredClone`, pola `tests/kerjaan.test.ts`) |
| `sinceLabel` / `isStale` | `< 1 menit` → `"baru mulai"`; menit; jam; hari; ambang tepat 72 jam masuk, 71:59 nggak |
| `badgeLabel` | tiap cabang, termasuk `null` → `"belum dijadwal"` |

**Smoke manual (wajib, dan ini yang pertama kali):** buka app → toggle ke Kanban → seret kartu ke tiga arah → Tab ke tombol panah dan pencet **Enter dua kali berturut-turut** (kartu harus maju dua kolom; sekali saja nggak membuktikan apa-apa) → quick-add di BELUM → chip project ganti → hapus semua project sambil di mode kanban (layar tetap masuk akal, masih bisa bikin project baru) → balik ke List, pastikan penanda `▶` muncul dan coretan Excalidraw yang dibuat sebelum ganti mode **masih ada**. Lalu penjaga drop global: jatuhkan file Explorer ke pane **terminal**, **sidebar**, **tab bar**, dan **kolom kanban** — app **nggak boleh** pindah halaman di satu pun; jatuhkan kartu ke input rename project → nggak ada teks tersisip. Terakhir: `Ctrl+K` di atas kanban (satu-satunya jalan keluar shortcut selama Kerjaan kebuka, `App.tsx:374`).

## Risiko & konsekuensi yang sudah diterima

| Risiko | Detail | Sikap |
|---|---|---|
| **Flag config nggak nyampe ke app terinstal** | `tauri.conf.json` dipanggang ke binary waktu build. App v0.5.0 yang sudah terinstal **nggak akan** dapat `dragDropEnabled: false` — drag-nya mati **senyap**, tanpa error, tanpa log. | Diterima, dengan syarat keras: rilis kanban **wajib** membangun ulang installer. Nggak ada jalur hotfix frontend-only untuk fitur ini. |
| **Kerjaan v0.5.0 belum pernah dijalankan sebagai app** | Commit `3914111` lolos semua gerbang statis (`tsc`, `bun test`, `bun run build`, `cargo test --no-run`) tapi **belum pernah dibuka oleh siapa pun**. Excalidraw, flush papan, `useOverlay`, notifikasi pagi — semuanya masih teori. | Diterima, tapi disebut terang-terangan: smoke pertama menguji **dua** fitur sekaligus, dan bug yang muncul belum tentu milik kanban. Kalau ada yang aneh, curigai lapisan v0.5.0 dulu. |
| **HTML5 DnD itu primitif** | Nol animasi, nol transisi, drag image bawaan browser (screenshot kasar elemen), nol jalur keyboard, nol dukungan sentuh. | Diterima — harganya nol dependency. Jalur keyboard ditambal tombol maju/mundur (bukan opsional). Animasi: nggak ada dan nggak akan ada di v1. |
| **Path file drop Tauri hilang** | `tauri://drag-*` + `WindowEvent::DragDrop` berhenti untuk window main → nggak ada lagi cara dapat path absolut file yang di-drop. | Diterima. Nol pemakaian hari ini (grep = 0 hit di `src/` dan `src-tauri/`). Kalau suatu saat butuh, jalur baliknya bukan flag ini — pakai dialog file picker. |
| **Drop default Chromium hidup lagi di SELURUH halaman** | Arah kedua flag itu: `SetAllowExternalDrop(false)` nggak pernah dipanggil, jadi drop yang nggak di-`preventDefault` balik ke default — file yang dijatuhkan **menavigasi frame** dan membunuh semua PTY. Nol handler drop di `src/` = tiap piksel di luar kolom kanban dan kanvas Excalidraw telanjang. | **Bukan** risiko yang diterima — ditutup penjaga drop global dua baris di `src/main.tsx` (lihat bagian Drag). Verifikasinya bukan grep, tapi menjatuhkan file beneran ke tiap pane di smoke. |
| **Excalidraw jadi menerima drop file** | External drop hidup lagi, dan bundle Excalidraw memang punya handler `drop` — menjatuhkan gambar/`.excalidraw` ke papan sekarang mengimpornya. Sebelumnya ditelan handler wry. | Diterima. **Perubahan perilaku, bukan bug** — masuk daftar smoke. |
| **Lebar split list/papan ke-reset tiap ganti mode** | `<Group>` (`KerjaanView.tsx:31`) nggak punya `autoSaveId`, jadi list → kanban → list mengembalikan panel ke `defaultSize={38}`. | Diterima. Bukan kelas kerugian baru — `App.tsx:604` sudah meng-unmount `<Group>` yang sama tiap Kerjaan ditutup. `ponytail:` plafon = `autoSaveId="kerjaan"`, satu atribut, tapi itu fitur untuk mode list dan masuk potong lain. |
| **Label `sejak N` bisa basi** | Dihitung dari `Date.now()` saat render. `useTodayKey` cuma `setState` kalau kunci **hari** berubah, jadi kartu yang didiamkan berjam-jam bisa tetap nulis `sejak 2 jam`. | Diterima untuk v1. `ponytail:` plafon = begitu ini kerasa bohong, tambah `useState` + `setInterval(60_000)` lokal di `Kanban.tsx` yang cuma menaikkan counter. ~6 baris, nol API baru. |
| **Batal centang membuang `startedAt`** | Kotak centang di list punya dua keadaan; `setStatus(id, "todo")` mengosongkan dua-duanya. Task yang tadinya DIKERJAIN balik ke BELUM. | Diterima, lihat catatan di bagian `toggleDone`. Jalan keluarnya sudah ada: seret / tombol maju. |
| **Kolom KELAR bisa panjang** | 7 hari × minggu sibuk = puluhan kartu. Nol paging, nol lipat. | Diterima — kolomnya `overflow-y-auto`, dan itu memang gambaran jujur mingguannya. |
| **Task lama = `startedAt: undefined`** | Tipe bilang `number \| null`, runtime bisa `undefined`, dan `undefined !== null` itu **true** — satu `!==` di jalur baca sudah cukup jadi bug senyap. | Diterima, ditambal cek truthy di **semua** jalur baca: `statusOf`/`statusFields` di modul murni, dan satu binding `const started = task.startedAt \|\| null` di `KanbanCard` (yang sekaligus menyempitkan tipe untuk `tsc`). Bukti: grep `startedAt ===` / `startedAt !==` di `src/` = 0 hit. |
| **Dua jendela KELAR (1 hari vs 7 hari)** | Satu fitur, dua definisi "baru kelar". Bisa bikin bingung: task hilang dari list tapi masih ada di kanban. | Diterima dan disengaja — dan itu justru fitur (satu-satunya cara membatalkan centang kemarin). |
| **Klik tombol di kartu bisa jadi drag** | Tombol maju/mundur ada di dalam elemen `draggable`; getaran kecil waktu klik memulai drag. | Diterima. Lepas di kolom yang sama = no-op berkat guard drop-sekolom. |
| **Autoscroll saat drag belum terverifikasi** | `body { overflow: hidden }` (`styles.css:89-91`) — nggak ada scroll halaman. Autoscroll cuma mungkin di dalam kolom yang `overflow-y-auto`, dan itu perilaku Chromium yang belum pernah dicek di WebView2 ini. | Masuk daftar smoke. Kalau nggak jalan: diterima untuk v1 (kolom pendek), bukan blocker. |

## Sengaja TIDAK dikerjakan (non-goals)

Batas WIP (angka maupun peringatan keras) · kolom kustom / rename kolom / tambah kolom keempat · swimlane (per project maupun per tanggal) · drag mengubah **urutan di dalam** kolom (nggak ada field `order`, dan nggak akan ditambah) · drag antar project (ganti project tetap lewat pemilih di baris list) · drag antar tanggal / drag yang mengubah `plannedFor` · multi-select drag · undo setelah drag · animasi drag, drag ghost custom, `setDragImage` · dukungan sentuh / kanban di halaman mobile atau remote · filter kedua di kanban (cuma chip project) · kolom arsip atau KELAR lebih dari 7 hari · lipat/collapse kolom · lebar kolom yang bisa ditarik · kartu bergambar, lampiran, deskripsi, checklist · estimasi, waktu tersimpan, timer · burndown / statistik / grafik · shortcut keyboard global buat ganti status · ganti status dari command palette · penanda status di laporan `buildReport` · notifikasi "sudah 3 hari dikerjain" · sinkron status ke tool lain.
