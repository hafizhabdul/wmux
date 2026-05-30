// Hide the extra Windows console window. Normally gated to release builds, but
// because Smart App Control blocks release `tauri build` on this machine we ship
// a `--debug` bundle — so suppress the console unconditionally. Logs still appear
// when launched from a terminal (e.g. `tauri dev`): the inherited stdout handle
// is unaffected; only the auto-allocated console for a double-clicked .exe is
// removed. DO NOT REMOVE!!
#![windows_subsystem = "windows"]

fn main() {
    wmux_lib::run()
}
