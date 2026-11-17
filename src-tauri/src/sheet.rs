//! Reads a homework plan kept in a Google Sheet (shared "anyone with the link") and turns its
//! rows into calendar items. Built for the Maths AI HL sheet:
//!   Unit | Week | Date | Textbook section | Topic | Questions Assigned
//! with dates like "22.09", "02.09 cont'd" or "23.09 Quiz" (no year).
//! Columns are found by their headings, so similar sheets work too. Pure (std only).

/// Splits CSV text into rows of cells (handles quotes, "" escapes and line breaks in cells).
pub fn parse_csv(text: &str) -> Vec<Vec<String>> {
    let mut rows = Vec::new();
    let mut row = Vec::new();
    let mut cell = String::new();
    let mut quoted = false;
    let mut chars = text.chars().peekable();
    while let Some(c) = chars.next() {
        if quoted {
            match c {
                '"' if chars.peek() == Some(&'"') => {
                    cell.push('"');
                    chars.next();
                }
                '"' => quoted = false,
                _ => cell.push(c),
            }
            continue;
        }
        match c {
            '"' => quoted = true,
            ',' => row.push(std::mem::take(&mut cell)),
            '\r' => {}
            '\n' => {
                row.push(std::mem::take(&mut cell));
                rows.push(std::mem::take(&mut row));
            }
            _ => cell.push(c),
        }
    }
    if !cell.is_empty() || !row.is_empty() {
        row.push(cell);
        rows.push(row);
    }
    rows
}

/// "https://docs.google.com/spreadsheets/d/ID/edit?usp=sharing#gid=123" -> CSV export link.
pub fn export_url(sheet_url: &str) -> Option<String> {
    let after = sheet_url.split("/spreadsheets/d/").nth(1)?;
    let id: String = after
        .chars()
        .take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_')
        .collect();
    if id.len() < 20 {
        return None;
    }
    let gid = sheet_url
        .split("gid=")
        .nth(1)
        .map(|g| {
            g.chars()
                .take_while(|c| c.is_ascii_digit())
                .collect::<String>()
        })
        .filter(|g| !g.is_empty());
    Some(match gid {
        Some(g) => format!("https://docs.google.com/spreadsheets/d/{id}/export?format=csv&gid={g}"),
        None => format!("https://docs.google.com/spreadsheets/d/{id}/export?format=csv"),
    })
}

#[derive(Debug, Clone, PartialEq)]
pub struct Row {
    /// "YYYY-MM-DD"
    pub date: String,
    pub title: String,
    pub detail: String,
    /// row number in the sheet (1-based), for a stable id
    pub line: usize,
}

/// "22.09", "2.9", "02.09 cont'd", "23/09/2026" -> (day, month, Some(year)?)
fn parse_dm(s: &str) -> Option<(u32, u32, Option<i32>)> {
    let s = s.trim();
    let mut parts = Vec::new();
    let mut cur = String::new();
    for c in s.chars() {
        if c.is_ascii_digit() {
            cur.push(c);
        } else if matches!(c, '.' | '/' | '-') && !cur.is_empty() && parts.len() < 2 {
            parts.push(std::mem::take(&mut cur));
        } else {
            break;
        }
    }
    if !cur.is_empty() {
        parts.push(cur);
    }
    if parts.len() < 2 {
        return None;
    }
    let d: u32 = parts[0].parse().ok()?;
    let m: u32 = parts[1].parse().ok()?;
    if !(1..=31).contains(&d) || !(1..=12).contains(&m) {
        return None;
    }
    let y =
        parts
            .get(2)
            .and_then(|y| y.parse::<i32>().ok())
            .map(|y| if y < 100 { 2000 + y } else { y });
    Some((d, m, y))
}

/// The year that puts day/month closest to today (sheets often leave the year out).
fn pick_year(d: u32, m: u32, today: (i32, u32, u32)) -> i32 {
    let (ty, tm, td) = today;
    let as_num = |y: i32| y as i64 * 372 + m as i64 * 31 + d as i64;
    let now = ty as i64 * 372 + tm as i64 * 31 + td as i64;
    [ty - 1, ty, ty + 1]
        .into_iter()
        .min_by_key(|y| (as_num(*y) - now).abs())
        .unwrap_or(ty)
}

fn find_col(header: &[String], words: &[&str]) -> Option<usize> {
    header.iter().position(|h| {
        let h = h.to_lowercase();
        words.iter().any(|w| h.contains(w))
    })
}

/// Turns the sheet into dated items. `today` = (year, month, day) for guessing missing years.
pub fn rows_to_items(rows: &[Vec<String>], subject: &str, today: (i32, u32, u32)) -> Vec<Row> {
    let Some(h) = rows
        .iter()
        .position(|r| r.iter().any(|c| c.trim().eq_ignore_ascii_case("date")))
    else {
        return Vec::new();
    };
    let header = &rows[h];
    let Some(date_col) = find_col(header, &["date"]) else {
        return Vec::new();
    };
    let topic_col = find_col(header, &["topic", "lesson", "title"]);
    let work_col = find_col(header, &["question", "homework", "assigned", "task"]);
    let book_col = find_col(header, &["textbook", "section", "book"]);
    let get = |r: &Vec<String>, c: Option<usize>| {
        c.and_then(|i| r.get(i))
            .map(|s| s.trim().replace('\n', " "))
            .unwrap_or_default()
    };

    let mut out = Vec::new();
    let mut last_topic = String::new();
    for (i, r) in rows.iter().enumerate().skip(h + 1) {
        let date_cell = r
            .get(date_col)
            .map(|s| s.trim().to_string())
            .unwrap_or_default();
        let topic = get(r, topic_col);
        let work = get(r, work_col);
        let book = get(r, book_col);
        let Some((d, m, y)) = parse_dm(&date_cell) else {
            // section headers and notes without a date: remember the topic only if it has work
            continue;
        };
        // text after the date, e.g. "23.09 Quiz" or "02.09 cont'd"
        let note = date_cell
            .trim_start_matches(|c: char| c.is_ascii_digit() || matches!(c, '.' | '/' | '-'))
            .trim()
            .to_string();
        let continued = note.to_lowercase().starts_with("cont");
        let mut topic = if topic.is_empty() && continued {
            format!("{last_topic} (cont'd)")
        } else {
            topic
        };
        if topic.is_empty() && !note.is_empty() && !continued {
            topic = note.clone();
        }
        if topic.is_empty() && work.is_empty() {
            continue;
        }
        if !topic.is_empty() && !continued {
            last_topic = topic.clone();
        }
        let lower = topic.to_lowercase();
        let is_assessment = ["quiz", "test", "exam", "assessment"]
            .iter()
            .any(|w| lower == *w || lower.starts_with(&format!("{w} ")));
        let title = if is_assessment {
            format!("{subject} {topic}")
        } else if work.is_empty() {
            format!("{subject}: {topic}")
        } else if topic.is_empty() {
            format!("{subject} practice: {work}")
        } else {
            format!("{subject} practice · {topic}: {work}")
        };
        let detail = [work.as_str(), book.as_str()]
            .iter()
            .filter(|s| !s.is_empty())
            .cloned()
            .collect::<Vec<_>>()
            .join(" · ");
        let year = y.unwrap_or_else(|| pick_year(d, m, today));
        out.push(Row {
            date: format!("{year:04}-{m:02}-{d:02}"),
            title,
            detail,
            line: i + 1,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const CSV: &str = "Unit,Week,Date,Textbook section,Topic,Questions Assigned\r
\"Sequences, Series, and Financial Applications\",,,,,\r
1,1,01.09,\"SL Book 2A, 2B\",Arithmetic and Geometric Sequences,Suggested practice\r
,,02.09 cont'd,SL Book 2A,,\"Choose 3 from each section: 1-15, 21-31\"\r
,,09.09,,Quiz,\r
,,11.09,SL Book 2C,Compound interest,\"SL 2C p. 41: #1-9 \"\"one of each\"\"\"\r
3,,,,Year 12 trip!,\r
,,23.09 Quiz,,,Finance practice set\r
,,15.01,SL Book 5A,Derivatives,p. 120: #1-10\r
";

    #[test]
    fn reads_csv_with_quotes() {
        let rows = parse_csv(CSV);
        assert_eq!(rows[0][5], "Questions Assigned");
        assert_eq!(rows[1][0], "Sequences, Series, and Financial Applications");
        assert_eq!(rows[5][5], "SL 2C p. 41: #1-9 \"one of each\"");
    }

    #[test]
    fn turns_rows_into_dated_homework() {
        let items = rows_to_items(&parse_csv(CSV), "Maths", (2026, 11, 17));
        let titles: Vec<&str> = items.iter().map(|i| i.title.as_str()).collect();
        assert_eq!(items[0].date, "2026-09-01");
        assert_eq!(
            titles[0],
            "Maths practice · Arithmetic and Geometric Sequences: Suggested practice"
        );
        assert!(titles[1].contains("Arithmetic and Geometric Sequences (cont'd)"));
        assert_eq!(titles[2], "Maths Quiz");
        assert!(items[3].detail.contains("SL Book 2C"));
        // undated rows (the trip) are skipped; "23.09 Quiz" uses the note as its topic
        assert_eq!(titles[4], "Maths Quiz");
        assert_eq!(items[4].detail, "Finance practice set");
        // January belongs to next year when it's November now
        assert_eq!(items[5].date, "2027-01-15");
    }

    #[test]
    fn builds_the_export_link() {
        assert_eq!(
            export_url("https://docs.google.com/spreadsheets/d/1djjrlNeN_RFThF5Nd80B5s8Dy0JZysN5_F4oO3u6bQE/edit?usp=sharing").as_deref(),
            Some("https://docs.google.com/spreadsheets/d/1djjrlNeN_RFThF5Nd80B5s8Dy0JZysN5_F4oO3u6bQE/export?format=csv")
        );
        assert!(export_url(
            "https://docs.google.com/spreadsheets/d/abcdefghijklmnopqrstuvwxyz/edit#gid=42"
        )
        .unwrap()
        .ends_with("&gid=42"));
        assert!(export_url("https://example.com").is_none());
    }
}
