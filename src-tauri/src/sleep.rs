//! Tab sleeping: a tab left in the background for a while is unloaded (its web view closed) to
//! free memory, like Safari, Chrome and Vivaldi do. Its address, title and place in the tab
//! strip stay; showing it again loads it back (tabs.rs, activate).
//!
//! Never put to sleep: the tab on screen (and its split partner), private tabs (they'd lose their
//! sign-ins), tabs still loading, Ascent's own pages, and sites that play audio or keep a live
//! connection you'd notice losing (music, video calls).

use super::*;

/// How long a tab stays loaded in the background.
pub(crate) const SLEEP_AFTER_MS: u64 = 30 * 60 * 1000;

/// Sites that keep running in the background on purpose.
const NEVER: &[&str] = &[
    "youtube.com",
    "music.youtube.com",
    "open.spotify.com",
    "soundcloud.com",
    "music.apple.com",
    "meet.google.com",
    "zoom.us",
    "teams.microsoft.com",
    "discord.com",
    "claude.ai",
];

fn never_sleeps(url: &str) -> bool {
    let Some(host) = Url::parse(url).ok().and_then(|u| {
        (u.scheme() == "http" || u.scheme() == "https")
            .then(|| u.host_str().map(|h| h.to_lowercase()))
            .flatten()
    }) else {
        return true; // anything that isn't a website
    };
    // Ascent's own pages (served from tauri.localhost on Windows)
    host == "tauri.localhost"
        || NEVER
            .iter()
            .any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

/// Which tabs should go to sleep now.
pub(crate) fn sleepy(tabs: &[Tab], shown: &[u32], now: u64) -> Vec<u32> {
    tabs.iter()
        .filter(|t| {
            !t.asleep
                && !t.private
                && !t.loading
                && !shown.contains(&t.id)
                && now.saturating_sub(t.seen) >= SLEEP_AFTER_MS
                && !never_sleeps(&t.url)
        })
        .map(|t| t.id)
        .collect()
}

/// Once a minute: put tabs that have been in the background too long to sleep.
pub(crate) fn sleep_loop(app: AppHandle) {
    loop {
        std::thread::sleep(Duration::from_secs(60));
        let ids = {
            let st = app.state::<AppState>();
            let mut b = st.browser.lock().unwrap();
            let shown: Vec<u32> = match b.showing_split() {
                Some((l, r)) => vec![l, r],
                None => b.active.into_iter().collect(),
            };
            let ids = sleepy(&b.tabs, &shown, now_ms());
            for t in b.tabs.iter_mut() {
                if ids.contains(&t.id) {
                    t.asleep = true;
                }
            }
            ids
        };
        if ids.is_empty() {
            continue;
        }
        let h = app.clone();
        let _ = app.run_on_main_thread(move || {
            for id in ids {
                // shown again in the meantime: it stays awake
                let still = h
                    .state::<AppState>()
                    .browser
                    .lock()
                    .unwrap()
                    .tabs
                    .iter()
                    .any(|t| t.id == id && t.asleep);
                if still {
                    if let Some(wv) = h.get_webview(&label(id)) {
                        let _ = wv.close();
                    }
                }
            }
            emit_state(&h);
        });
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn tab(id: u32, url: &str, seen: u64) -> Tab {
        Tab {
            id,
            url: url.into(),
            title: String::new(),
            loading: false,
            workspace: "study".into(),
            private: false,
            asleep: false,
            seen,
        }
    }

    #[test]
    fn only_old_background_websites_sleep() {
        let now = 10 * SLEEP_AFTER_MS;
        let old = now - SLEEP_AFTER_MS - 1;
        let mut private = tab(4, "https://example.com/", old);
        private.private = true;
        let mut loading = tab(5, "https://example.org/", old);
        loading.loading = true;
        let tabs = vec![
            tab(1, "https://en.wikipedia.org/wiki/Kinematics", old),
            tab(2, "https://classroom.google.com/", now - 60_000), // used a minute ago
            tab(3, "https://docs.google.com/document/d/x", old),   // on screen
            private,
            loading,
            tab(6, "https://www.youtube.com/watch?v=x", old), // might be playing
            tab(7, "http://tauri.localhost/start.html", old), // Ascent's own page
            tab(8, "tauri://localhost/study.html", old),
        ];
        assert_eq!(sleepy(&tabs, &[3], now), vec![1]);
    }

    #[test]
    fn already_sleeping_tabs_are_left_alone() {
        let mut t = tab(1, "https://example.com/", 0);
        t.asleep = true;
        assert!(sleepy(&[t], &[], 10 * SLEEP_AFTER_MS).is_empty());
    }
}
