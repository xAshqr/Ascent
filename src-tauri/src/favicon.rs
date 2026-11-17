//! Finding a site's icon: what kind of image some bytes are, and which <link rel="icon"> a
//! page points to. Pure (std only) so it can be unit-tested; fetching happens in main.rs.

/// The image type of these bytes, if they're an image a webview can show.
pub fn sniff(bytes: &[u8]) -> Option<&'static str> {
    let b = bytes;
    if b.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if b.starts_with(&[0, 0, 1, 0]) {
        Some("image/x-icon")
    } else if b.starts_with(b"GIF8") {
        Some("image/gif")
    } else if b.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if b.len() > 12 && &b[0..4] == b"RIFF" && &b[8..12] == b"WEBP" {
        Some("image/webp")
    } else {
        let head = String::from_utf8_lossy(&b[..b.len().min(512)]).to_lowercase();
        let head = head.trim_start_matches('\u{feff}').trim_start();
        if head.starts_with("<svg") || (head.starts_with("<?xml") && head.contains("<svg")) {
            Some("image/svg+xml")
        } else {
            None
        }
    }
}

fn attr(tag: &str, name: &str) -> Option<String> {
    let lower = tag.to_ascii_lowercase();
    let mut from = 0;
    while let Some(i) = lower[from..].find(name) {
        let start = from + i;
        from = start + name.len();
        // must be a whole attribute name
        let before_ok = start == 0 || lower.as_bytes()[start - 1].is_ascii_whitespace();
        let rest = lower[from..].trim_start();
        if !before_ok || !rest.starts_with('=') {
            continue;
        }
        let offset = tag.len() - rest.len() + 1; // just past '='
        let value = tag[offset..].trim_start();
        let (quote, body) = match value.chars().next() {
            Some(q @ ('"' | '\'')) => (Some(q), &value[1..]),
            _ => (None, value),
        };
        let end = match quote {
            Some(q) => body.find(q),
            None => body.find(|c: char| c.is_whitespace() || c == '>'),
        }
        .unwrap_or(body.len());
        return Some(body[..end].trim().to_string());
    }
    None
}

/// The best icon link in a page's HTML: rel="icon" / "shortcut icon", then "apple-touch-icon".
/// Skips Safari's monochrome "mask-icon".
pub fn find_icon_href(html: &str) -> Option<String> {
    let lower = html.to_ascii_lowercase();
    let mut icon = None;
    let mut touch = None;
    let mut pos = 0;
    while let Some(i) = lower[pos..].find("<link") {
        let start = pos + i;
        let end = lower[start..]
            .find('>')
            .map(|e| start + e)
            .unwrap_or(lower.len());
        let tag = &html[start..end];
        pos = end;
        let Some(rel) = attr(tag, "rel").map(|r| r.to_lowercase()) else {
            continue;
        };
        let Some(href) = attr(tag, "href").filter(|h| !h.is_empty()) else {
            continue;
        };
        let words: Vec<&str> = rel.split_whitespace().collect();
        if words.contains(&"mask-icon") {
            continue;
        }
        if words.contains(&"icon") && icon.is_none() {
            icon = Some(href);
        } else if words.iter().any(|w| w.starts_with("apple-touch-icon")) && touch.is_none() {
            touch = Some(href);
        }
        if lower[..start].contains("</head>") {
            break;
        }
    }
    icon.or(touch)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognises_image_types() {
        assert_eq!(sniff(b"\x89PNG\r\n\x1a\nrest"), Some("image/png"));
        assert_eq!(sniff(&[0, 0, 1, 0, 1, 0]), Some("image/x-icon"));
        assert_eq!(
            sniff(b"<svg xmlns='http://www.w3.org/2000/svg'></svg>"),
            Some("image/svg+xml")
        );
        assert_eq!(sniff(b"<!doctype html><html>"), None);
    }

    #[test]
    fn finds_the_icon_link() {
        let html = r#"<html><head>
            <link rel="stylesheet" href="/a.css">
            <link rel="mask-icon" href="/mask.svg" color="red">
            <link rel="apple-touch-icon" sizes="180x180" href="/touch.png">
            <LINK REL="shortcut icon" HREF="https://s.pinimg.com/favicon.png">
            </head><body><link rel="icon" href="/late.png"></body></html>"#;
        assert_eq!(
            find_icon_href(html).as_deref(),
            Some("https://s.pinimg.com/favicon.png")
        );
    }

    #[test]
    fn falls_back_to_touch_icon_and_handles_unquoted() {
        assert_eq!(
            find_icon_href("<link rel=apple-touch-icon href=/t.png>").as_deref(),
            Some("/t.png")
        );
        assert_eq!(
            find_icon_href("<link href='/i.ico' rel='icon'>").as_deref(),
            Some("/i.ico")
        );
        assert_eq!(find_icon_href("<link data-rel=\"icon\" href=\"/x\">"), None);
    }
}
