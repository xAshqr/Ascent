//! Edit → Paste and Match Style (⇧⌘V): the clipboard as plain text, typed into whichever web
//! view has the keyboard focus (ui/paste-plain.js). Not on Windows: WebView2 does Ctrl+Shift+V
//! by itself there.

use super::*;

const PASTE_JS: &str = include_str!("../../ui/paste-plain.js");

/// The clipboard as plain text (macOS).
fn clipboard_text() -> Option<String> {
    // pbpaste picks its text encoding from LANG, which apps opened from the Dock don't have:
    // without it, accents (é, à, ç) come out garbled
    let out = std::process::Command::new("pbpaste")
        .env("LANG", "en_US.UTF-8")
        .env("LC_ALL", "en_US.UTF-8")
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&out.stdout).into_owned();
    (!text.is_empty()).then_some(text)
}

/// The JavaScript that types `text` into the focused field of a page.
pub(crate) fn script(text: &str) -> String {
    let arg = serde_json::to_string(text).unwrap_or_else(|_| "\"\"".to_string());
    format!("({})({arg});", PASTE_JS.trim_end())
}

/// Pastes the clipboard as plain text. Every web view that's awake gets the script; only the one
/// with the keyboard focus (the toolbar, the side panel or a tab) types it.
pub(crate) fn paste_plain(app: &AppHandle) {
    let Some(text) = clipboard_text() else {
        return;
    };
    let js = script(&text);
    let mut labels = vec!["ui".to_string(), "panel".to_string()];
    labels.extend(
        app.state::<AppState>()
            .browser
            .lock()
            .unwrap()
            .tabs
            .iter()
            .filter(|t| !t.asleep)
            .map(|t| label(t.id)),
    );
    for l in labels {
        if let Some(wv) = app.get_webview(&l) {
            let _ = wv.eval(js.clone());
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn text_is_passed_safely() {
        let js = script("He said \"hi\"\n</script> \\ é");
        assert!(js.starts_with('('));
        assert!(js.ends_with(r#"("He said \"hi\"\n</script> \\ é");"#));
    }
}
