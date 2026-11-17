//! Address bar suggestions and top sites, ranked by how often and how recently you visit.
//! Pure functions (std only) so they can be unit-tested.

use std::collections::HashMap;

const DAY_MS: f64 = 86_400_000.0;
/// A visit counts half as much after this many days.
const HALF_LIFE_DAYS: f64 = 14.0;
const BOOKMARK_BONUS: f64 = 3.0;

#[derive(Debug, Clone, PartialEq)]
pub struct Suggestion {
    /// Full URL to open.
    pub url: String,
    /// What the address bar shows and completes against, e.g. "drive.google.com".
    pub display: String,
    /// True when `display` starts with what was typed, so it can be completed inline.
    pub inline: bool,
    pub score: f64,
}

struct Parsed {
    scheme: String,
    host: String,
    /// host + path without trailing slash, no query or fragment
    page: String,
}

fn parse(url: &str) -> Option<Parsed> {
    let (scheme, rest) = url.split_once("://")?;
    if scheme != "http" && scheme != "https" {
        return None;
    }
    let rest = rest.split(['?', '#']).next().unwrap_or("");
    let (host, path) = match rest.find('/') {
        Some(i) => (&rest[..i], &rest[i..]),
        None => (rest, ""),
    };
    let host = host.to_lowercase();
    let host = host.strip_prefix("www.").unwrap_or(&host).to_string();
    if host.is_empty() {
        return None;
    }
    let path = path.trim_end_matches('/');
    Some(Parsed {
        scheme: scheme.to_string(),
        page: format!("{host}{path}"),
        host,
    })
}

/// What was typed, in the same shape as `display`: lowercase, no scheme, no "www.".
pub fn normalize(input: &str) -> String {
    let t = input.trim().to_lowercase();
    let t = t
        .strip_prefix("https://")
        .or_else(|| t.strip_prefix("http://"))
        .unwrap_or(&t)
        .to_string();
    t.strip_prefix("www.").unwrap_or(&t).to_string()
}

fn weight(at: u64, now: u64) -> f64 {
    let age_days = now.saturating_sub(at) as f64 / DAY_MS;
    0.5f64.powf(age_days / HALF_LIFE_DAYS)
}

#[derive(Default)]
struct Agg {
    score: f64,
    last: u64,
    url: String,
}

fn add(map: &mut HashMap<String, Agg>, key: String, url: String, at: u64, w: f64) {
    let a = map.entry(key).or_default();
    a.score += w;
    if at >= a.last {
        a.last = at;
        a.url = url;
    }
}

/// Builds (sites, pages) scores from history and bookmarks.
fn aggregate(
    history: &[(&str, u64)],
    bookmarks: &[&str],
    now: u64,
) -> (HashMap<String, Agg>, HashMap<String, Agg>) {
    let mut sites = HashMap::new();
    let mut pages = HashMap::new();
    let mut visit = |url: &str, at: u64, w: f64| {
        if let Some(p) = parse(url) {
            let origin = format!("{}://{}/", p.scheme, p.host);
            add(&mut sites, p.host.clone(), origin, at, w);
            // search result pages and bare hosts are noise as page suggestions
            if p.page != p.host && !p.page.contains("/search") {
                add(&mut pages, p.page, url.to_string(), at, w);
            }
        }
    };
    for (url, at) in history {
        visit(url, *at, weight(*at, now));
    }
    for url in bookmarks {
        visit(url, 0, BOOKMARK_BONUS);
    }
    (sites, pages)
}

fn sorted(map: HashMap<String, Agg>) -> Vec<(String, Agg)> {
    let mut v: Vec<(String, Agg)> = map.into_iter().collect();
    v.sort_by(|a, b| {
        b.1.score
            .partial_cmp(&a.1.score)
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    v
}

/// Suggestions for what's typed. Inline-completable sites come first, then pages, then
/// anything that merely contains the text.
pub fn suggest(
    history: &[(&str, u64)],
    bookmarks: &[&str],
    input: &str,
    now: u64,
    limit: usize,
) -> Vec<Suggestion> {
    let q = normalize(input);
    if q.is_empty() || q.contains(' ') {
        return Vec::new();
    }
    let (sites, pages) = aggregate(history, bookmarks, now);
    let sites = sorted(sites);
    let pages = sorted(pages);

    let mut out: Vec<Suggestion> = Vec::new();
    let mut push = |display: &str, a: &Agg, inline: bool, out: &mut Vec<Suggestion>| {
        if !out.iter().any(|s| s.url == a.url || s.display == display) {
            out.push(Suggestion {
                url: a.url.clone(),
                display: display.to_string(),
                inline,
                score: a.score,
            });
        }
    };
    for (d, a) in &sites {
        if d.starts_with(&q) {
            push(d, a, true, &mut out);
        }
    }
    for (d, a) in &pages {
        if d.starts_with(&q) {
            push(d, a, true, &mut out);
        }
    }
    for (d, a) in sites.iter().chain(pages.iter()) {
        if !d.starts_with(&q) && d.contains(&q) {
            push(d, a, false, &mut out);
        }
    }
    out.truncate(limit);
    out
}

/// Most visited sites for the home page.
pub fn top_sites(
    history: &[(&str, u64)],
    bookmarks: &[&str],
    now: u64,
    limit: usize,
) -> Vec<Suggestion> {
    let (sites, _) = aggregate(history, bookmarks, now);
    sorted(sites)
        .into_iter()
        .filter(|(d, _)| !d.starts_with("accounts.") && d != "google.com")
        .take(limit)
        .map(|(d, a)| Suggestion {
            url: a.url,
            display: d,
            inline: false,
            score: a.score,
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    const NOW: u64 = 1_800_000_000_000;
    const D: u64 = 86_400_000;

    fn hist() -> Vec<(&'static str, u64)> {
        vec![
            ("https://drive.google.com/drive/my-drive", NOW - D),
            (
                "https://drive.google.com/drive/folders/abc?x=1",
                NOW - 2 * D,
            ),
            ("https://www.google.com/search?q=physics", NOW - D),
            ("https://docs.google.com/document/d/1", NOW - 3 * D),
            ("https://dropbox.com/home", NOW - 60 * D),
            ("https://www.youtube.com/watch?v=1", NOW),
            ("https://www.youtube.com/watch?v=2", NOW),
            ("https://ecolint.managebac.com/student", NOW - D),
        ]
    }

    #[test]
    fn typing_drive_completes_to_the_site() {
        let s = suggest(&hist(), &[], "drive", NOW, 8);
        assert_eq!(s[0].display, "drive.google.com");
        assert!(s[0].inline);
        assert_eq!(s[0].url, "https://drive.google.com/");
    }

    #[test]
    fn recent_beats_old() {
        let s = suggest(&hist(), &[], "d", NOW, 8);
        assert_eq!(s[0].display, "drive.google.com");
        assert!(s.iter().position(|x| x.display == "dropbox.com").unwrap() > 0);
    }

    #[test]
    fn www_and_scheme_are_ignored() {
        assert_eq!(
            suggest(&hist(), &[], "https://www.you", NOW, 8)[0].display,
            "youtube.com"
        );
    }

    #[test]
    fn contains_matches_are_not_inline() {
        let s = suggest(&hist(), &[], "managebac", NOW, 8);
        assert_eq!(s[0].display, "ecolint.managebac.com");
        assert!(!s[0].inline);
    }

    #[test]
    fn searches_and_spaces_give_nothing_odd() {
        assert!(suggest(&hist(), &[], "thermal physics", NOW, 8).is_empty());
        assert!(suggest(&hist(), &[], "google.com/search", NOW, 8)
            .iter()
            .all(|s| !s.display.contains("/search")));
    }

    #[test]
    fn bookmarks_count_without_history() {
        let s = suggest(&[], &["https://classroom.google.com/u/0/h"], "cla", NOW, 8);
        assert_eq!(s[0].display, "classroom.google.com");
    }

    #[test]
    fn top_sites_rank_by_frequency() {
        let t = top_sites(&hist(), &[], NOW, 3);
        // two visits today beat two visits 1-2 days ago
        assert_eq!(t[0].display, "youtube.com");
        assert_eq!(t[1].display, "drive.google.com");
        assert!(t.iter().all(|x| x.display != "google.com"));
    }
}
