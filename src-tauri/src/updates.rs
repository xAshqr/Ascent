//! Updates: Ascent is built from the code in ~/Projects/ascent, so it checks GitHub for newer
//! commits than the one it was built from. If there are, the toolbar shows an Update button;
//! clicking it runs `git pull && npm run install-app` in the background, then offers a restart.

use super::*;
use std::process::Command;

/// The commit this build came from (set by build.rs) and where the code lives on this Mac.
const BUILT_FROM: &str = env!("ASCENT_COMMIT");
const REPO: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/..");

#[derive(Clone, Serialize, Default)]
pub(crate) struct UpdateState {
    /// "none", "available", "installing", "ready", "failed"
    pub(crate) state: String,
    pub(crate) count: usize,
    /// Commit titles, newest first
    pub(crate) changes: Vec<String>,
    pub(crate) message: String,
}

fn git(args: &[&str]) -> Result<String, String> {
    let out = Command::new("git")
        .arg("-C")
        .arg(REPO)
        .args(args)
        .env("GIT_TERMINAL_PROMPT", "0") // never wait for a password prompt nobody can see
        .output()
        .map_err(|e| e.to_string())?;
    if !out.status.success() {
        return Err(String::from_utf8_lossy(&out.stderr).trim().to_string());
    }
    Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

/// Commit titles in `log` output, one per line, skipping empty lines.
pub(crate) fn change_titles(log: &str) -> Vec<String> {
    log.lines()
        .map(|l| l.trim().to_string())
        .filter(|l| !l.is_empty())
        .collect()
}

fn emit(app: &AppHandle, s: &UpdateState) {
    *app.state::<AppState>().update.lock().unwrap() = s.clone();
    let _ = app.emit_to("ui", "update", s.clone());
}

/// Asks GitHub for new commits. Quietly does nothing in development builds or without git.
pub(crate) fn check(app: &AppHandle) {
    // On Windows Ascent is installed from GitHub Actions, not built from a local copy of the code
    if BUILT_FROM.is_empty() || cfg!(debug_assertions) || cfg!(windows) {
        return;
    }
    if git(&["fetch", "--quiet", "origin", "main"]).is_err() {
        return;
    }
    let range = format!("{BUILT_FROM}..origin/main");
    let Ok(log) = git(&["log", "--format=%s", &range]) else {
        return;
    };
    let changes = change_titles(&log);
    if changes.is_empty() {
        return;
    }
    let first = changes[0].clone();
    emit(
        app,
        &UpdateState {
            state: "available".into(),
            count: changes.len(),
            changes,
            message: format!("Update ready: {first}"),
        },
    );
}

/// Pulls and rebuilds in the background. The shell is a login shell so it finds npm and cargo
/// the same way Terminal does.
pub(crate) fn install(app: &AppHandle) {
    let mut s = app.state::<AppState>().update.lock().unwrap().clone();
    if s.state == "installing" {
        return;
    }
    s.state = "installing".into();
    s.message = "Updating Ascent. This takes a few minutes; keep browsing.".into();
    emit(app, &s);
    let app = app.clone();
    std::thread::spawn(move || {
        let log_path = app
            .path()
            .app_data_dir()
            .map(|d| d.join("update.log"))
            .unwrap_or_else(|_| PathBuf::from("/tmp/ascent-update.log"));
        let script = format!(
            "cd '{REPO}' && git pull --ff-only && npm install --silent && npm run install-app"
        );
        let out = Command::new("/bin/zsh")
            .args(["-l", "-i", "-c", &script])
            .env("GIT_TERMINAL_PROMPT", "0")
            .output();
        let mut s = app.state::<AppState>().update.lock().unwrap().clone();
        match out {
            Ok(o) => {
                let mut text = String::from_utf8_lossy(&o.stdout).to_string();
                text.push_str(&String::from_utf8_lossy(&o.stderr));
                let _ = fs::write(&log_path, &text);
                if o.status.success() {
                    s.state = "ready".into();
                    s.message = "Update installed. Restart Ascent to use it.".into();
                } else {
                    s.state = "failed".into();
                    let last = text
                        .lines()
                        .rev()
                        .find(|l| l.contains("error"))
                        .unwrap_or("see update.log");
                    s.message = format!("Update failed: {}", last.trim());
                }
            }
            Err(e) => {
                s.state = "failed".into();
                s.message = format!("Update failed: {e}");
            }
        }
        emit(&app, &s);
    });
}

/// Toolbar button: "install" or "restart"; "state" re-sends the current state.
#[tauri::command]
pub fn update_action(app: AppHandle, action: String) {
    match action.as_str() {
        "install" => install(&app),
        "restart" => app.restart(),
        _ => {
            let s = app.state::<AppState>().update.lock().unwrap().clone();
            let _ = app.emit_to("ui", "update", s);
        }
    }
}

/// Checks a few seconds after start, then every 6 hours while Ascent stays open.
pub(crate) fn update_loop(app: AppHandle) {
    std::thread::sleep(Duration::from_secs(8));
    loop {
        let busy = matches!(
            app.state::<AppState>()
                .update
                .lock()
                .unwrap()
                .state
                .as_str(),
            "installing" | "ready"
        );
        if !busy {
            check(&app);
        }
        std::thread::sleep(Duration::from_secs(6 * 3600));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn commit_titles_skip_blank_lines() {
        assert_eq!(
            change_titles("Find in page\n\n  Private tabs \n"),
            vec!["Find in page".to_string(), "Private tabs".to_string()]
        );
        assert!(change_titles("").is_empty());
    }
}
