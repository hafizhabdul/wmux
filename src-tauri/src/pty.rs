use anyhow::{Context, Result};
use conpty::Process;
use parking_lot::Mutex;
use std::io::{Read, Write};
use std::sync::Arc;
use tokio::sync::mpsc;
use tracing::debug;

/// One PTY session backed by a `conpty::Process`.
///
/// - The OS thread that reads from the PTY is spawned in `spawn` and forwards
///   chunks to a tokio mpsc channel returned in `PtySpawnResult`.
/// - `write` and `resize` are callable from anywhere via the inner mutex.
pub struct PtySession {
    proc: Arc<Mutex<Process>>,
    writer: Arc<Mutex<conpty::io::PipeWriter>>,
}

pub struct PtySpawnResult {
    pub session: PtySession,
    pub output_rx: mpsc::Receiver<Vec<u8>>,
}

impl PtySession {
    pub fn spawn(
        program: &str,
        args: &[String],
        cwd: Option<&str>,
        rows: u16,
        cols: u16,
    ) -> Result<PtySpawnResult> {
        let mut cmd = std::process::Command::new(program);
        for a in args {
            cmd.arg(a);
        }
        if let Some(c) = cwd {
            cmd.current_dir(c);
        }

        let mut proc = Process::spawn(cmd).context("conpty Process::spawn")?;
        // Best-effort initial resize; conpty uses (width=cols, height=rows) as i16
        let _ = proc.resize(cols as i16, rows as i16);

        let mut reader = proc.output().context("conpty Process::output")?;
        let writer = proc.input().context("conpty Process::input")?;

        let (tx, output_rx) = mpsc::channel::<Vec<u8>>(64);

        // 1 OS thread: blocking PTY read → mpsc forward
        std::thread::spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => {
                        debug!("pty reader EOF");
                        break;
                    }
                    Ok(n) => {
                        if tx.blocking_send(buf[..n].to_vec()).is_err() {
                            debug!("pty mpsc receiver dropped, ending reader thread");
                            break;
                        }
                    }
                    Err(e) => {
                        // conpty returns ERROR_BROKEN_PIPE (109 / 0x8007006D)
                        // as normal EOF when child process exits. Treat all
                        // read errors as informational since the reader only
                        // errors when the pty closes anyway.
                        debug!(?e, "pty reader stopped");
                        break;
                    }
                }
            }
        });

        Ok(PtySpawnResult {
            session: PtySession {
                proc: Arc::new(Mutex::new(proc)),
                writer: Arc::new(Mutex::new(writer)),
            },
            output_rx,
        })
    }

    pub fn write(&self, data: &[u8]) -> Result<()> {
        let mut w = self.writer.lock();
        w.write_all(data).context("pty write_all")?;
        w.flush().context("pty flush")?;
        Ok(())
    }

    pub fn resize(&self, rows: u16, cols: u16) -> Result<()> {
        let mut proc = self.proc.lock();
        proc.resize(cols as i16, rows as i16).context("pty resize")?;
        Ok(())
    }

    pub fn kill(&self) {
        let mut proc = self.proc.lock();
        let _ = proc.exit(0);
    }

    pub fn is_alive(&self) -> bool {
        self.proc.lock().is_alive()
    }
}
