//! Reads calendar feeds (iCal / .ics), e.g. ManageBac and Google Calendar's private addresses.
//! Pure (std only) so it can be unit-tested; fetching happens in main.rs.
//!
//! Times come out in one of three shapes so the page can show them in your own time zone:
//! - `utc_ms`: an exact moment (the feed gave a UTC time ending in Z)
//! - `local`: a wall-clock time "YYYY-MM-DDTHH:MM" (the feed gave a TZID or no zone; we assume
//!   it's the same zone as you, which is true for a school calendar in Geneva)
//! - `date`: an all-day item "YYYY-MM-DD"

#[derive(Debug, Clone, PartialEq, Default)]
pub struct Item {
    pub uid: String,
    pub title: String,
    pub description: String,
    pub url: String,
    pub when: When,
    /// STATUS:COMPLETED (e.g. turned in on Classroom)
    pub completed: bool,
}

#[derive(Debug, Clone, PartialEq, Default)]
pub enum When {
    #[default]
    None,
    UtcMs(i64),
    Local(String),
    Date(String),
}

/// Joins folded lines (a line starting with a space or tab continues the previous one).
fn unfold(text: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for raw in text.split('\n') {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if (line.starts_with(' ') || line.starts_with('\t')) && !out.is_empty() {
            out.last_mut().unwrap().push_str(&line[1..]);
        } else {
            out.push(line.to_string());
        }
    }
    out
}

fn unescape(v: &str) -> String {
    let mut out = String::new();
    let mut chars = v.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') | Some('N') => out.push('\n'),
                Some(other) => out.push(other),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out
}

/// Days since 1970-01-01 for a calendar date (proleptic Gregorian).
fn days_from_civil(y: i64, m: i64, d: i64) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let mp = (m + 9) % 12;
    let doy = (153 * mp + 2) / 5 + d - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

fn digits(s: &str, from: usize, len: usize) -> Option<i64> {
    s.get(from..from + len)?.parse().ok()
}

/// Parses a DTSTART/DUE value with its parameters.
fn parse_when(params: &str, value: &str) -> When {
    let v = value.trim();
    let is_date = params.to_ascii_uppercase().contains("VALUE=DATE")
        && !params.to_ascii_uppercase().contains("VALUE=DATE-TIME")
        || (v.len() == 8 && v.chars().all(|c| c.is_ascii_digit()));
    let (Some(y), Some(mo), Some(d)) = (digits(v, 0, 4), digits(v, 4, 2), digits(v, 6, 2)) else {
        return When::None;
    };
    if is_date {
        return When::Date(format!("{y:04}-{mo:02}-{d:02}"));
    }
    if v.as_bytes().get(8) != Some(&b'T') {
        return When::None;
    }
    let (Some(h), Some(mi)) = (digits(v, 9, 2), digits(v, 11, 2)) else {
        return When::None;
    };
    let s = digits(v, 13, 2).unwrap_or(0);
    if v.ends_with('Z') {
        let ms = ((days_from_civil(y, mo, d) * 86400) + h * 3600 + mi * 60 + s) * 1000;
        When::UtcMs(ms)
    } else {
        When::Local(format!("{y:04}-{mo:02}-{d:02}T{h:02}:{mi:02}"))
    }
}

/// "YYYY-MM-DD" (UTC) for a moment in ms since 1970.
pub fn date_from_ms(ms: i64) -> String {
    let z = ms.div_euclid(86_400_000) + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + if m <= 2 { 1 } else { 0 };
    format!("{y:04}-{m:02}-{d:02}")
}

impl When {
    /// The calendar date this falls on (UTC for exact times; close enough for filtering).
    pub fn day(&self) -> Option<String> {
        match self {
            When::UtcMs(ms) => Some(date_from_ms(*ms)),
            When::Local(s) => Some(s[..10].to_string()),
            When::Date(s) => Some(s.clone()),
            When::None => None,
        }
    }
}

/// All events and to-dos in a feed. To-dos use their DUE date; events their start.
pub fn parse(text: &str) -> Vec<Item> {
    let mut items = Vec::new();
    let mut cur: Option<Item> = None;
    let mut start = When::None;
    let mut due = When::None;
    for line in unfold(text) {
        let upper = line.to_ascii_uppercase();
        if upper == "BEGIN:VEVENT" || upper == "BEGIN:VTODO" {
            cur = Some(Item::default());
            start = When::None;
            due = When::None;
            continue;
        }
        if upper == "END:VEVENT" || upper == "END:VTODO" {
            if let Some(mut it) = cur.take() {
                it.when = if due != When::None {
                    due.clone()
                } else {
                    start.clone()
                };
                if it.when != When::None && !it.title.is_empty() {
                    if it.uid.is_empty() {
                        it.uid = format!("{}|{:?}", it.title, it.when);
                    }
                    items.push(it);
                }
            }
            continue;
        }
        let Some(it) = cur.as_mut() else {
            continue;
        };
        let Some((key, value)) = line.split_once(':') else {
            continue;
        };
        let (name, params) = key.split_once(';').unwrap_or((key, ""));
        match name.to_ascii_uppercase().as_str() {
            "UID" => it.uid = value.trim().to_string(),
            "SUMMARY" => it.title = unescape(value).trim().to_string(),
            "DESCRIPTION" => it.description = unescape(value).trim().chars().take(400).collect(),
            "URL" => it.url = value.trim().to_string(),
            "STATUS" => it.completed = value.trim().eq_ignore_ascii_case("COMPLETED"),
            "DTSTART" => start = parse_when(params, value),
            "DUE" => due = parse_when(params, value),
            _ => {}
        }
    }
    items
}

#[cfg(test)]
mod tests {
    use super::*;

    const FEED: &str = "BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:mb-1\r\nSUMMARY:Physics IA draft\\, part 1\r\nDTSTART;TZID=Europe/Zurich:20261120T080000\r\nURL:https://ecolint.managebac.com/student/tasks/1\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:gc-2\r\nSUMMARY:French vocab q\r\n uiz\r\nDTSTART;VALUE=DATE:20261119\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nSUMMARY:Lang Lit essay\r\nDTSTART:20261121T225900Z\r\nDESCRIPTION:Line one\\nLine two\r\nEND:VEVENT\r\nBEGIN:VTODO\r\nUID:t-1\r\nSUMMARY:Kognity task\r\nSTATUS:COMPLETED\r\nDTSTART:20261101T090000Z\r\nDUE:20261123T170000Z\r\nEND:VTODO\r\nBEGIN:VEVENT\r\nUID:x\r\nSUMMARY:No date\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n";

    #[test]
    fn reads_events_todos_and_folding() {
        let items = parse(FEED);
        assert_eq!(items.len(), 4);
        assert_eq!(items[0].title, "Physics IA draft, part 1");
        assert_eq!(items[0].when, When::Local("2026-11-20T08:00".into()));
        assert_eq!(items[1].title, "French vocab quiz");
        assert_eq!(items[1].when, When::Date("2026-11-19".into()));
        assert_eq!(items[2].description, "Line one\nLine two");
        assert!(!items[2].uid.is_empty());
        // to-dos use their due date, not their start
        assert_eq!(items[3].when, parse_when("", "20261123T170000Z"));
        assert!(items[3].completed && !items[0].completed);
    }

    #[test]
    fn dates_round_trip() {
        assert_eq!(date_from_ms(1795301940000), "2026-11-21");
        assert_eq!(date_from_ms(0), "1970-01-01");
        assert_eq!(
            When::Local("2026-11-20T08:00".into()).day().as_deref(),
            Some("2026-11-20")
        );
    }

    #[test]
    fn utc_times_are_exact() {
        // 2026-11-21 22:59:00 UTC
        assert_eq!(
            parse_when("", "20261121T225900Z"),
            When::UtcMs(1795301940000)
        );
        assert_eq!(parse_when("", "19700101T000000Z"), When::UtcMs(0));
    }
}
