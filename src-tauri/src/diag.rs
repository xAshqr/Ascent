//! The freeze recorder. A background thread checks every second that the window's thread still
//! answers. If it's stuck for more than 2 seconds, freeze.log (in the data folder) gets a line
//! with how long and the last things Ascent was asked to do, and a toast says so. Pages report
//! their own long stalls too (diag_page_stall). This is how a freeze gets tracked down.

use super::*;
use std::collections::VecDeque;
use std::sync::mpsc;

static RECENT: Mutex<VecDeque<(u64, String)>> = Mutex::new(VecDeque::new());

/// Remember something Ascent was asked to do (every command goes through here).
pub(crate) fn note(what: &str) {
    let mut r = RECENT.lock().unwrap();
    r.push_back((now_ms(), what.to_string()));
    while r.len() > 30 {
        r.pop_front();
    }
}

fn recent(since: u64) -> String {
    RECENT
        .lock()
        .unwrap()
        .iter()
        .filter(|(t, _)| *t + 5_000 >= since)
        .map(|(t, w)| format!("{}ms {w}", *t as i64 - since as i64))
        .collect::<Vec<_>>()
        .join(", ")
}

fn log(app: &AppHandle, line: &str) {
    let Ok(dir) = app.path().app_data_dir() else {
        return;
    };
    let path = dir.join("freeze.log");
    // keep it small
    if fs::metadata(&path)
        .map(|m| m.len() > 200_000)
        .unwrap_or(false)
    {
        let _ = fs::rename(&path, dir.join("freeze.old.log"));
    }
    let stamp = chrono::Local::now().format("%Y-%m-%d %H:%M:%S");
    if let Ok(mut f) = fs::OpenOptions::new().create(true).append(true).open(&path) {
        use std::io::Write;
        let _ = writeln!(f, "{stamp} {line}");
    }
}

pub(crate) fn start(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_secs(1));
        let (tx, rx) = mpsc::channel::<()>();
        let sent = now_ms();
        if app
            .run_on_main_thread(move || {
                let _ = tx.send(());
            })
            .is_err()
        {
            return;
        }
        if rx.recv_timeout(Duration::from_secs(2)).is_ok() {
            continue;
        }
        let before = recent(sent);
        // stuck: wait for it to come back (or not), then write down what happened
        let back = rx.recv_timeout(Duration::from_secs(120)).is_ok();
        let secs = (now_ms() - sent) as f64 / 1000.0;
        log(
            &app,
            &format!(
                "window thread stuck {secs:.1}s{}. Just before: {before}",
                if back { "" } else { " (still stuck)" }
            ),
        );
        if back {
            let _ = app.emit_to(
                "ui",
                "toast",
                format!("Ascent froze for {secs:.0}s. Written down in freeze.log."),
            );
        }
    });
}

/// A page's own JavaScript was busy for a long time (seen by a PerformanceObserver).
#[tauri::command]
pub async fn diag_page_stall(app: AppHandle, page: String, ms: f64, what: String) {
    log(
        &app,
        &format!(
            "page {page} busy {:.1}s ({what}). Just before: {}",
            ms / 1000.0,
            recent(now_ms().saturating_sub(ms as u64))
        ),
    );
}
