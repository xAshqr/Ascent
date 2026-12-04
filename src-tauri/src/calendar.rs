//! Calendar feeds for the home page week view: fetching, caching, refreshing.

use super::*;

// ---------- calendar feeds (home page week view) ----------

pub(crate) const CAL_COLORS: &[&str] = &[
    "#2f6fd6", "#d52b1e", "#2c7a4b", "#7a4bd6", "#c7781a", "#0f8b8d", "#b8336a",
];

pub(crate) fn fetch_feed(url: &str, name: &str) -> Result<Vec<ics::Item>, String> {
    use std::io::Read;
    let url = url.trim();
    // a homework plan in a Google Sheet
    if url.contains("docs.google.com/spreadsheets/") {
        let export = sheet::export_url(url).ok_or("That doesn't look like a Google Sheets link")?;
        let resp = ureq::get(&export)
            .timeout(Duration::from_secs(20))
            .call()
            .map_err(|e| match e {
                ureq::Error::Status(code, _) => format!("Google answered {code}"),
                other => other.to_string(),
            })?;
        let mut buf = Vec::new();
        resp.into_reader()
            .take(5_000_000)
            .read_to_end(&mut buf)
            .map_err(|e| e.to_string())?;
        let text = String::from_utf8_lossy(&buf);
        if text.trim_start().starts_with('<') {
            return Err("the sheet isn't shared as \"Anyone with the link\"".into());
        }
        let today = ics::date_from_ms(now_ms() as i64);
        let t = (
            today[0..4].parse().unwrap_or(2026),
            today[5..7].parse().unwrap_or(1),
            today[8..10].parse().unwrap_or(1),
        );
        let subject = if name.trim().is_empty() {
            "Sheet"
        } else {
            name.trim()
        };
        return Ok(sheet::rows_to_items(&sheet::parse_csv(&text), subject, t)
            .into_iter()
            .map(|r| ics::Item {
                uid: format!("sheet:{}:{}", r.line, r.date),
                title: r.title,
                description: r.detail,
                url: url.to_string(),
                when: ics::When::Date(r.date),
                completed: false,
            })
            .collect());
    }
    let url = match url.strip_prefix("webcal://") {
        Some(rest) => format!("https://{rest}"),
        None => url.to_string(),
    };
    let resp = ureq::get(&url)
        .timeout(Duration::from_secs(20))
        .call()
        .map_err(|e| match e {
            ureq::Error::Status(code, _) => format!("the site answered {code}"),
            other => other.to_string(),
        })?;
    let mut buf = Vec::new();
    resp.into_reader()
        .take(8_000_000)
        .read_to_end(&mut buf)
        .map_err(|e| e.to_string())?;
    let text = String::from_utf8_lossy(&buf);
    if !text.contains("BEGIN:VCALENDAR") {
        // say what came back instead, so it's clear what to fix
        let t = text.trim();
        let lower = t.to_lowercase();
        return Err(if t.starts_with("Not allowed") {
            "the script said \"Not allowed\": the token at the end of the link doesn't match TOKEN in the script (or the deployed version still has CHANGE-ME; deploy a new version after saving)".into()
        } else if lower.contains("accounts.google.com") || lower.contains("sign in") {
            "Google asked for a sign-in: in the script, set Deploy > Manage deployments > Who has access to \"Anyone\"".into()
        } else if lower.contains("authorization is required")
            || lower.contains("authorisation is required")
        {
            "the script hasn't been authorised yet: run the test function once in the script editor and allow access".into()
        } else if lower.contains("script function not found") {
            "the script has no doGet: make sure the whole script was pasted and saved, then deploy a new version".into()
        } else {
            let snippet: String = t.chars().filter(|c| !c.is_control()).take(140).collect();
            format!("that link isn't a calendar feed. It returned: {snippet}")
        });
    }
    Ok(ics::parse(&text))
}

/// Downloads every feed and keeps items from 6 weeks ago to 6 months ahead.
pub(crate) fn refresh_calendars(app: &AppHandle) {
    let feeds = prefs(app).calendars;
    let now = now_ms() as i64;
    let from = ics::date_from_ms(now - 42 * 86_400_000);
    let to = ics::date_from_ms(now + 183 * 86_400_000);
    let mut events = Vec::new();
    let mut errors = HashMap::new();
    let old = app
        .state::<AppState>()
        .calendar
        .lock()
        .unwrap()
        .events
        .clone();
    for f in &feeds {
        match fetch_feed(&f.url, &f.name) {
            Ok(items) => {
                for it in items {
                    let Some(day) = it.when.day() else { continue };
                    if day < from || day > to {
                        continue;
                    }
                    let (utc_ms, local, date) = match it.when {
                        ics::When::UtcMs(ms) => (Some(ms), None, None),
                        ics::When::Local(l) => (None, Some(l), None),
                        ics::When::Date(d) => (None, None, Some(d)),
                        ics::When::None => continue,
                    };
                    events.push(CalEvent {
                        completed: it.completed,
                        feed: f.id.clone(),
                        uid: it.uid,
                        title: it.title,
                        description: it.description,
                        url: it.url,
                        utc_ms,
                        local,
                        date,
                    });
                }
            }
            Err(e) => {
                println!("[calendar] {}: {e}", f.name);
                // keep showing what we had from this feed
                events.extend(old.iter().filter(|e| e.feed == f.id).cloned());
                errors.insert(f.id.clone(), e);
            }
        }
    }
    let cache = CalCache {
        events,
        updated: now_ms(),
        errors,
    };
    let st = app.state::<AppState>();
    if let Ok(j) = serde_json::to_string(&cache) {
        let _ = fs::write(&st.calendar_path, j);
    }
    *st.calendar.lock().unwrap() = cache;
    let _ = app.emit("calendar", ());
}

pub(crate) fn refresh_calendars_soon(app: &AppHandle) {
    let app = app.clone();
    std::thread::spawn(move || refresh_calendars(&app));
}

/// Refreshes the feeds every 30 minutes.
pub(crate) fn calendar_loop(app: AppHandle) {
    loop {
        if !prefs(&app).calendars.is_empty() {
            refresh_calendars(&app);
        }
        std::thread::sleep(Duration::from_secs(30 * 60));
    }
}

#[tauri::command]
pub fn calendar_data(app: AppHandle) -> serde_json::Value {
    let st = app.state::<AppState>();
    let cache = st.calendar.lock().unwrap().clone();
    let s = st.store.lock().unwrap();
    serde_json::json!({
        "feeds": s.prefs.calendars,
        "events": cache.events,
        "updated": cache.updated,
        "errors": cache.errors,
        "done": s.done_items,
    })
}

/// Add, remove, rename or recolour a calendar feed; "refresh" re-downloads them all.
#[tauri::command]
pub fn calendar_feed(
    app: AppHandle,
    action: String,
    id: Option<String>,
    name: Option<String>,
    url: Option<String>,
    color: Option<String>,
) -> Result<(), String> {
    match action.as_str() {
        "add" => {
            let url = url.unwrap_or_default().trim().to_string();
            if !(url.starts_with("https://")
                || url.starts_with("http://")
                || url.starts_with("webcal://"))
            {
                return Err("Paste the full link (it starts with https:// or webcal://)".into());
            }
            let name = name
                .map(|n| n.trim().to_string())
                .filter(|n| !n.is_empty())
                .unwrap_or_else(|| short_title(&url.replace("webcal://", "https://")));
            // check it works before saving it
            fetch_feed(&url, &name)?;
            update_prefs(&app, |p| {
                let color = CAL_COLORS[p.calendars.len() % CAL_COLORS.len()].to_string();
                let id = format!("cal{}", now_ms());
                p.calendars.push(CalFeed {
                    id,
                    name,
                    url,
                    color,
                });
            });
        }
        // a subscription from another computer (sync): add or update it as it is, without checking
        "put" => {
            let id = id.filter(|i| !i.is_empty()).ok_or("missing id")?;
            let url = url.unwrap_or_default().trim().to_string();
            if !(url.starts_with("https://")
                || url.starts_with("http://")
                || url.starts_with("webcal://"))
            {
                return Err("not a calendar link".into());
            }
            update_prefs(&app, |p| {
                let n = p.calendars.len();
                let color = color
                    .filter(|c| c.starts_with('#') && c.len() == 7)
                    .unwrap_or_else(|| CAL_COLORS[n % CAL_COLORS.len()].to_string());
                let name = name
                    .map(|n| n.trim().chars().take(30).collect::<String>())
                    .filter(|n| !n.is_empty())
                    .unwrap_or_else(|| short_title(&url.replace("webcal://", "https://")));
                match p.calendars.iter_mut().find(|c| c.id == id) {
                    Some(c) => {
                        c.name = name;
                        c.url = url;
                        c.color = color;
                    }
                    None => p.calendars.push(CalFeed {
                        id,
                        name,
                        url,
                        color,
                    }),
                }
            });
        }
        "remove" => {
            let id = id.unwrap_or_default();
            update_prefs(&app, |p| p.calendars.retain(|c| c.id != id));
            app.state::<AppState>()
                .calendar
                .lock()
                .unwrap()
                .events
                .retain(|e| e.feed != id);
        }
        "edit" => {
            let id = id.unwrap_or_default();
            update_prefs(&app, |p| {
                if let Some(c) = p.calendars.iter_mut().find(|c| c.id == id) {
                    if let Some(n) = name.filter(|n| !n.trim().is_empty()) {
                        c.name = n.trim().chars().take(30).collect();
                    }
                    if let Some(col) = color.filter(|c| c.starts_with('#') && c.len() == 7) {
                        c.color = col;
                    }
                }
            });
        }
        "refresh" => {}
        _ => return Ok(()),
    }
    refresh_calendars_soon(&app);
    let _ = app.emit("calendar", ());
    Ok(())
}

#[tauri::command]
pub fn toggle_done(app: AppHandle, uid: String) -> bool {
    let st = app.state::<AppState>();
    let now_done = {
        let mut s = st.store.lock().unwrap();
        if let Some(i) = s.done_items.iter().position(|d| *d == uid) {
            s.done_items.remove(i);
            false
        } else {
            s.done_items.push(uid);
            let extra = s.done_items.len().saturating_sub(2000);
            s.done_items.drain(0..extra);
            true
        }
    };
    save_store(&st);
    now_done
}

/// The Google Apps Script that turns Classroom into a calendar feed (for the Copy button).
#[tauri::command]
pub fn classroom_script() -> &'static str {
    include_str!("../../tools/classroom-feed.gs")
}
