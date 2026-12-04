//! The gate: games and other time sinks can't run until today's plan is done.
//!
//! A background loop closes blocked apps (and blocks their websites in every workspace) while
//! today's plan still has blocks left. Tightening the rules applies at once; loosening them
//! (fewer apps, more rest days, turning the gate off) waits 24 hours, so it can't be done in a
//! weak moment. The only way out early is a slow emergency unlock, and it's logged.
//!
//! On Windows the gate also starts Ascent when you log in, keeps the window from closing while
//! locked, and runs a small watchdog that reopens Ascent if it's killed in Task Manager.

use super::*;
use chrono::{Datelike, Local, Timelike};
use sysinfo::{ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

pub(crate) const UNLOCK_SENTENCE: &str =
    "I am choosing to play games instead of studying for my IB exams today.";
/// The emergency unlock: stay on the gate page this long without switching away.
pub(crate) const UNLOCK_WAIT_MS: u64 = 15 * 60_000;
/// Loosening the rules takes effect after this long.
pub(crate) const LOOSEN_DELAY_MS: u64 = 24 * 3_600_000;

pub(crate) struct Group {
    pub id: &'static str,
    pub name: &'static str,
    /// Process names (Windows .exe names and Mac app names), matched without case or ".exe"
    pub apps: &'static [&'static str],
    /// Java processes whose command line mentions one of these (Minecraft runs on Java)
    pub java: &'static [&'static str],
    /// Websites blocked in every workspace while locked
    pub sites: &'static [&'static str],
}

pub(crate) const GROUPS: &[Group] = &[
    Group {
        id: "riot",
        name: "Riot Games: League, Valorant, Runeterra (Vanguard keeps running)",
        apps: &[
            "RiotClientServices",
            "Riot Client",
            "RiotClientUx",
            "RiotClientUxRender",
            "LeagueClient",
            "LeagueClientUx",
            "LeagueClientUxRender",
            "League of Legends",
            "VALORANT",
            "VALORANT-Win64-Shipping",
            "LoR",
        ],
        java: &[],
        sites: &[],
    },
    Group {
        id: "minecraft",
        name: "Minecraft, Lunar Client and other Minecraft launchers",
        apps: &[
            "Lunar Client",
            "MinecraftLauncher",
            "Minecraft",
            "Minecraft.Windows",
            "PrismLauncher",
            "MultiMC",
            "TLauncher",
            "Badlion Client",
            "Feather Launcher",
        ],
        java: &["minecraft", "lunar"],
        sites: &[],
    },
    Group {
        id: "discord",
        name: "Discord (app and website)",
        apps: &["Discord", "DiscordPTB", "DiscordCanary"],
        java: &[],
        sites: &["discord.com", "discord.gg", "discordapp.com"],
    },
    Group {
        id: "roblox",
        name: "Roblox player and website (Studio isn't blocked)",
        apps: &[
            "RobloxPlayerBeta",
            "RobloxPlayerLauncher",
            "RobloxPlayer",
            "Roblox",
        ],
        java: &[],
        sites: &["roblox.com"],
    },
    Group {
        id: "browsers",
        name: "Other browsers: Edge, Chrome, Firefox, Opera, Brave, Vivaldi",
        apps: &[
            "msedge",
            "chrome",
            "Google Chrome",
            "firefox",
            "opera",
            "brave",
            "Brave Browser",
            "vivaldi",
        ],
        java: &[],
        sites: &[],
    },
];

/// What the gate blocks and when it rests.
#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
#[serde(default)]
pub(crate) struct Rules {
    pub enabled: bool,
    pub groups: Vec<String>,
    /// Extra process names typed in by you
    pub custom: Vec<String>,
    /// 0 = Monday ... 6 = Sunday
    pub rest_days: Vec<u8>,
    /// Minutes after midnight when the gate starts locking each day. Before then (school, or a
    /// game that runs past midnight) everything stays open.
    pub starts_at: u16,
    /// Bedtime, minutes after midnight (0 = off). On school nights (the next day isn't a free
    /// day) games close from this time until 05:00, even if today's plan is done.
    pub bedtime: u16,
}

impl Default for Rules {
    fn default() -> Self {
        Rules {
            // on by default on the PC; on the Mac it waits until you turn it on
            enabled: cfg!(windows),
            groups: GROUPS.iter().map(|g| g.id.to_string()).collect(),
            custom: Vec::new(),
            // Thursday (home early, back to school later) and the weekend
            rest_days: vec![3, 5, 6],
            // after school
            starts_at: 15 * 60,
            // off until you pick a time
            bedtime: 0,
        }
    }
}

#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
pub(crate) struct PlanItem {
    pub key: String,
    pub name: String,
}

/// A loosening of the rules waiting for its 24 hours.
#[derive(Clone, Serialize, Deserialize, PartialEq, Debug)]
pub(crate) struct Pending {
    pub at: u64,
    pub rules: Rules,
}

/// gate.json in the data folder.
#[derive(Clone, Serialize, Deserialize, Default, Debug)]
#[serde(default)]
pub(crate) struct GateFile {
    pub rules: Rules,
    pub pending: Option<Pending>,
    /// Today's plan as it was first shown, so it can't be changed after the fact
    pub plan_day: String,
    pub plan: Vec<PlanItem>,
    /// The day an emergency unlock was used
    pub unlocked_day: String,
    /// When emergency unlocks happened (ms)
    pub skips: Vec<u64>,
}

#[derive(Clone, Serialize, Default, PartialEq, Debug)]
pub(crate) struct GateStatus {
    pub locked: bool,
    pub why: String,
    /// Plan blocks still to do
    pub left: Vec<String>,
}

pub(crate) struct Gate {
    pub file: Mutex<GateFile>,
    pub path: PathBuf,
    pub status: Mutex<GateStatus>,
    /// When the current emergency-unlock wait started (not saved: restarting Ascent resets it)
    pub unlock_started: Mutex<Option<u64>>,
    /// study.json's modified time and today's ticks from it, so it's only re-read when it changes
    study_cache: Mutex<(Option<SystemTime>, bool, serde_json::Value)>,
}

impl Gate {
    pub fn load(dir: &std::path::Path) -> Gate {
        let path = dir.join("gate.json");
        let file = fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        Gate {
            file: Mutex::new(file),
            path,
            status: Mutex::new(GateStatus::default()),
            unlock_started: Mutex::new(None),
            study_cache: Mutex::new((None, false, serde_json::Value::Null)),
        }
    }
    fn save(&self) {
        let f = self.file.lock().unwrap().clone();
        if let Some(dir) = self.path.parent() {
            let _ = fs::create_dir_all(dir);
        }
        if let Ok(json) = serde_json::to_string_pretty(&f) {
            let tmp = self.path.with_extension("json.tmp");
            if fs::write(&tmp, json).is_ok() {
                let _ = fs::rename(&tmp, &self.path);
            }
        }
    }
}

// ---------- pure rules (tested below) ----------

/// "Discord.EXE " -> "discord"
pub(crate) fn norm(name: &str) -> String {
    let n = name.trim().to_lowercase();
    n.strip_suffix(".exe").unwrap_or(&n).to_string()
}

/// Is `new` at least as strict as `old`? Then it can apply right away.
pub(crate) fn stricter_or_same(old: &Rules, new: &Rules) -> bool {
    if !old.enabled {
        return true;
    }
    new.enabled
        && old.groups.iter().all(|g| new.groups.contains(g))
        && old
            .custom
            .iter()
            .all(|c| new.custom.iter().any(|n| norm(n) == norm(c)))
        && new.rest_days.iter().all(|d| old.rest_days.contains(d))
        && new.starts_at <= old.starts_at
        && bedtime_stricter_or_same(old.bedtime, new.bedtime)
}

/// When the bedtime window ends in the morning.
pub(crate) const BEDTIME_ENDS: u16 = 5 * 60;

/// A bedtime as minutes since the evening before, so 00:30 counts as later than 23:00.
fn bedtime_order(b: u16) -> u32 {
    if b < BEDTIME_ENDS {
        b as u32 + 24 * 60
    } else {
        b as u32
    }
}

/// Turning bedtime on or making it earlier applies now; later or off waits 24 hours.
pub(crate) fn bedtime_stricter_or_same(old: u16, new: u16) -> bool {
    old == 0 || (new != 0 && bedtime_order(new) <= bedtime_order(old))
}

/// Is it bedtime now? Evenings count when tomorrow is a school day; after midnight (until
/// 05:00) when today is.
pub(crate) fn is_bedtime(rules: &Rules, weekday: u8, minute: u16) -> bool {
    let b = rules.bedtime;
    if !rules.enabled || b == 0 {
        return false;
    }
    let school = |d: u8| !rules.rest_days.contains(&(d % 7));
    if minute < BEDTIME_ENDS {
        // after midnight: part of last night, which counts if today is a school day
        ((b < BEDTIME_ENDS && minute >= b) || b >= BEDTIME_ENDS) && school(weekday)
    } else {
        b >= BEDTIME_ENDS && minute >= b && school(weekday + 1)
    }
}

/// "15:00"
pub(crate) fn clock(minutes: u16) -> String {
    format!("{:02}:{:02}", minutes / 60, minutes % 60)
}

/// decide(), but nothing locks before the day's start time.
pub(crate) fn decide_at(
    f: &GateFile,
    today: &str,
    weekday: u8,
    minute: u16,
    studied: &serde_json::Value,
    has_profile: bool,
) -> GateStatus {
    if is_bedtime(&f.rules, weekday, minute) && f.unlocked_day != today {
        return GateStatus {
            locked: true,
            why: format!(
                "Bedtime: games stay closed until {} on school nights.",
                clock(BEDTIME_ENDS)
            ),
            left: Vec::new(),
        };
    }
    let status = decide(f, today, weekday, studied, has_profile);
    if status.locked && minute < f.rules.starts_at {
        return GateStatus {
            locked: false,
            why: format!(
                "The gate locks from {} today. Until then everything's open.",
                clock(f.rules.starts_at)
            ),
            left: status.left,
        };
    }
    status
}

/// Which blocked group (or "your list") a running process belongs to, if any.
pub(crate) fn matches(rules: &Rules, name: &str, cmd: &[String]) -> Option<&'static str> {
    let n = norm(name);
    if n.is_empty() {
        return None;
    }
    for g in GROUPS
        .iter()
        .filter(|g| rules.groups.iter().any(|x| x == g.id))
    {
        if g.apps.iter().any(|a| norm(a) == n) {
            return Some(g.name);
        }
        if !g.java.is_empty() && (n == "java" || n == "javaw") {
            let line = cmd.join(" ").to_lowercase();
            if g.java.iter().any(|k| line.contains(k)) {
                return Some(g.name);
            }
        }
    }
    rules
        .custom
        .iter()
        .any(|c| norm(c) == n)
        .then_some("your own list")
}

/// Is this website blocked while the gate is locked?
pub(crate) fn site_blocked(rules: &Rules, host: &str) -> bool {
    let host = host.trim_start_matches("www.");
    GROUPS
        .iter()
        .filter(|g| rules.groups.iter().any(|x| x == g.id))
        .flat_map(|g| g.sites.iter())
        .any(|d| host == *d || host.ends_with(&format!(".{d}")))
}

/// Locked or not, and why. `studied` is study.json's activity.studied[today].
pub(crate) fn decide(
    f: &GateFile,
    today: &str,
    weekday: u8,
    studied: &serde_json::Value,
    has_profile: bool,
) -> GateStatus {
    let open = |why: &str| GateStatus {
        locked: false,
        why: why.into(),
        left: Vec::new(),
    };
    let shut = |why: String, left: Vec<String>| GateStatus {
        locked: true,
        why,
        left,
    };
    if !f.rules.enabled {
        return open("The gate is off.");
    }
    if f.rules.rest_days.contains(&weekday) {
        return open("Free day: the gate is open. Today's plan is still there if you want it.");
    }
    if f.unlocked_day == today {
        return open("Unlocked for today with an emergency unlock.");
    }
    if f.plan_day != today {
        return shut(
            if has_profile {
                "Today's plan hasn't loaded yet. Open the home page to see it.".into()
            } else {
                "Set up the Study lobby first. The gate opens once today's plan is done.".into()
            },
            Vec::new(),
        );
    }
    if f.plan.is_empty() {
        return shut(
            "Today's plan is empty. Add your subjects in the Study lobby.".into(),
            Vec::new(),
        );
    }
    let ticked = |k: &str| studied.get(k).is_some_and(|v| !v.is_null());
    // Flashcards must be ticked if they were planned. For subjects, the number planned has to
    // be done: if you studied a different subject than planned, it still counts.
    let mut left = Vec::new();
    if f.plan.iter().any(|p| p.key == "cards") && !ticked("cards") {
        left.push("Flashcards".to_string());
    }
    let subjects: Vec<&PlanItem> = f.plan.iter().filter(|p| p.key != "cards").collect();
    let done = studied
        .as_object()
        .map(|o| {
            o.iter()
                .filter(|(k, v)| *k != "cards" && !v.is_null())
                .count()
        })
        .unwrap_or(0);
    let missing = subjects.len().saturating_sub(done);
    left.extend(
        subjects
            .iter()
            .filter(|p| !ticked(&p.key))
            .take(missing)
            .map(|p| p.name.clone()),
    );
    if left.is_empty() {
        return open("Today's plan is done. Everything's open. Enjoy!");
    }
    let n = left.len();
    shut(
        format!(
            "{n} block{} of today's plan left.",
            if n == 1 { "" } else { "s" }
        ),
        left,
    )
}

// ---------- running ----------

fn today() -> (String, u8) {
    let d = Local::now();
    (
        d.format("%Y-%m-%d").to_string(),
        d.weekday().num_days_from_monday() as u8,
    )
}

fn minute_now() -> u16 {
    let d = Local::now();
    (d.hour() * 60 + d.minute()) as u16
}

/// Today's ticks from study.json (re-read only when the file changed) and whether the Study
/// lobby has been set up.
fn study_today(app: &AppHandle, day: &str) -> (bool, serde_json::Value) {
    let path = app.state::<AppState>().study_path.clone();
    let gate = app.state::<Gate>();
    let mtime = fs::metadata(&path).and_then(|m| m.modified()).ok();
    let mut cache = gate.study_cache.lock().unwrap();
    if cache.0 != mtime || mtime.is_none() {
        let data = fs::read_to_string(&path)
            .ok()
            .and_then(|s| serde_json::from_str::<serde_json::Value>(&s).ok())
            .unwrap_or(serde_json::Value::Null);
        let has_profile = data.get("profile").is_some_and(|p| !p.is_null());
        let studied = data
            .pointer("/activity/studied")
            .cloned()
            .unwrap_or(serde_json::Value::Null);
        *cache = (mtime, has_profile, studied);
    }
    (
        cache.1,
        cache.2.get(day).cloned().unwrap_or(serde_json::Value::Null),
    )
}

/// Applies a due loosening, works out the status and tells the pages if it changed.
pub(crate) fn refresh_status(app: &AppHandle) -> GateStatus {
    let gate = app.state::<Gate>();
    let (day, weekday) = today();
    let due = {
        let mut f = gate.file.lock().unwrap();
        match f.pending.clone() {
            Some(p) if p.at <= now_ms() => {
                f.rules = p.rules;
                f.pending = None;
                true
            }
            _ => false,
        }
    };
    if due {
        gate.save();
        #[cfg(windows)]
        win::apply_autostart(&gate.file.lock().unwrap().rules);
    }
    let (has_profile, studied) = study_today(app, &day);
    let status = decide_at(
        &gate.file.lock().unwrap(),
        &day,
        weekday,
        minute_now(),
        &studied,
        has_profile,
    );
    let changed = {
        let mut s = gate.status.lock().unwrap();
        let changed = *s != status;
        *s = status.clone();
        changed
    };
    if changed || due {
        let _ = app.emit("gate", status.clone());
    }
    status
}

pub(crate) fn is_locked(app: &AppHandle) -> bool {
    app.state::<Gate>().status.lock().unwrap().locked
}

/// Used by guard.rs: block this site because the gate is locked?
pub(crate) fn blocks_site(app: &AppHandle, host: &str) -> bool {
    let gate = app.state::<Gate>();
    let locked = gate.status.lock().unwrap().locked;
    locked && site_blocked(&gate.file.lock().unwrap().rules, host)
}

/// A process started in the background rather than by you: a Chromium/Electron child process,
/// or Edge/Chrome kept running by Windows with no window.
pub(crate) fn in_background(cmd: &[String]) -> bool {
    cmd.iter().any(|a| {
        a.starts_with("--type=")
            || a == "--no-startup-window"
            || a == "--background"
            || a.starts_with("--embedding")
    })
}

/// Brings Ascent to the front on the gate page (when you try to quit while locked).
pub(crate) fn show_gate(app: &AppHandle, message: Option<String>) {
    let app2 = app.clone();
    later(app, move || {
        if let Some(win) = app2.get_window("main") {
            let _ = win.unminimize();
            let _ = win.show();
            let _ = win.set_focus();
        }
        open_app_page(&app2, "gate.html");
        if let Some(m) = message {
            let _ = app2.emit_to("ui", "toast", m);
        }
    });
}

/// Every 2 seconds: update the status, and while locked close anything blocked.
pub(crate) fn gate_loop(app: AppHandle) {
    let mut sys = System::new();
    let mut last_shown = 0u64;
    #[cfg_attr(not(windows), allow(unused_variables, unused_assignments))]
    let mut tick: u64 = 0;
    loop {
        let status = refresh_status(&app);
        if status.locked {
            sys.refresh_processes_specifics(
                ProcessesToUpdate::All,
                true,
                ProcessRefreshKind::nothing().with_cmd(UpdateKind::OnlyIfNotSet),
            );
            let rules = app.state::<Gate>().file.lock().unwrap().rules.clone();
            let mut closed: Vec<&'static str> = Vec::new();
            for p in sys.processes().values() {
                let name = p.name().to_string_lossy();
                let cmd: Vec<String> = p
                    .cmd()
                    .iter()
                    .map(|s| s.to_string_lossy().to_string())
                    .collect();
                if let Some(group) = matches(&rules, &name, &cmd) {
                    // Background helpers (Edge kept running by Windows, child processes) are
                    // closed quietly: only something you opened yourself is worth a message
                    if p.kill() && !in_background(&cmd) && !closed.contains(&group) {
                        closed.push(group);
                    }
                }
            }
            // Say so at most once a minute, and never pull you away from what you're doing
            if !closed.is_empty() && now_ms().saturating_sub(last_shown) > 60_000 {
                last_shown = now_ms();
                let what = closed[0].split(':').next().unwrap_or(closed[0]);
                let _ = app.emit_to("ui", "toast", format!("Closed {what}. {}", status.why));
            }
        }
        #[cfg(windows)]
        {
            if tick % 5 == 0 {
                win::keep_watchdog(&app, &mut sys);
            }
            if win::take_focus_request(&app) {
                show_gate_or_window(&app);
            }
        }
        tick += 1;
        std::thread::sleep(Duration::from_secs(2));
    }
}

/// Someone opened Ascent again while it was running: show the window (the gate page if locked).
#[cfg(windows)]
fn show_gate_or_window(app: &AppHandle) {
    if is_locked(app) {
        show_gate(app, None);
    } else if let Some(win) = app.get_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

/// Quitting for real (menu or closing the window while unlocked): tell the watchdog it's fine.
pub(crate) fn mark_clean_exit(app: &AppHandle) {
    if let Ok(dir) = app.path().app_data_dir() {
        let _ = fs::write(dir.join("clean-exit"), now_ms().to_string());
    }
}

/// The window's close button / Alt+F4 / Cmd+Q. Returns true if quitting is allowed.
pub(crate) fn may_quit(app: &AppHandle) -> bool {
    if is_locked(app) {
        let why = app.state::<Gate>().status.lock().unwrap().why.clone();
        show_gate(
            app,
            Some(format!(
                "Ascent stays open until today's plan is done. {why}"
            )),
        );
        false
    } else {
        mark_clean_exit(app);
        true
    }
}

/// Called once at startup.
pub(crate) fn start(app: &AppHandle) {
    refresh_status(app);
    #[cfg(windows)]
    {
        let rules = app.state::<Gate>().file.lock().unwrap().rules.clone();
        win::apply_autostart(&rules);
        if let Ok(dir) = app.path().app_data_dir() {
            let _ = fs::remove_file(dir.join("clean-exit"));
        }
    }
    let handle = app.clone();
    std::thread::spawn(move || gate_loop(handle));
}

// ---------- commands for gate.html and the home page ----------

fn state_json(app: &AppHandle) -> serde_json::Value {
    let status = refresh_status(app);
    let gate = app.state::<Gate>();
    let f = gate.file.lock().unwrap().clone();
    let started = *gate.unlock_started.lock().unwrap();
    let week_ago = now_ms().saturating_sub(7 * 24 * 3_600_000);
    serde_json::json!({
        "status": status,
        "rules": f.rules,
        "pending": f.pending,
        "plan": f.plan,
        "planDay": f.plan_day,
        "today": today().0,
        "groups": GROUPS.iter().map(|g| serde_json::json!({ "id": g.id, "name": g.name })).collect::<Vec<_>>(),
        "unlock": {
            "started": started,
            "waitMs": UNLOCK_WAIT_MS,
            "sentence": UNLOCK_SENTENCE,
            "now": now_ms(),
        },
        "skipsThisWeek": f.skips.iter().filter(|t| **t >= week_ago).count(),
        "platform": if cfg!(windows) { "windows" } else if cfg!(target_os = "macos") { "mac" } else { "linux" },
    })
}

#[tauri::command]
pub async fn gate_state(app: AppHandle) -> serde_json::Value {
    state_json(&app)
}

/// The home page or Study lobby drew today's plan. The first plan of the day is the one that
/// counts (an empty one can still be replaced).
#[tauri::command]
pub async fn gate_plan(app: AppHandle, day: String, items: Vec<PlanItem>) -> serde_json::Value {
    let gate = app.state::<Gate>();
    let changed = {
        let mut f = gate.file.lock().unwrap();
        if day == today().0 && (f.plan_day != day || (f.plan.is_empty() && !items.is_empty())) {
            f.plan_day = day;
            f.plan = items;
            true
        } else {
            false
        }
    };
    if changed {
        gate.save();
    }
    state_json(&app)
}

/// Saves new rules: stricter ones apply now, looser ones in 24 hours.
#[tauri::command]
pub async fn gate_rules(app: AppHandle, rules: Rules) -> Result<serde_json::Value, String> {
    let mut rules = rules;
    rules.groups.retain(|g| GROUPS.iter().any(|x| x.id == g));
    rules.groups.dedup();
    rules.custom = rules
        .custom
        .iter()
        .map(|c| c.trim().to_string())
        .filter(|c| !c.is_empty() && norm(c) != "ascent" && norm(c) != "msedgewebview2")
        .collect();
    rules.rest_days.retain(|d| *d < 7);
    if rules.starts_at >= 24 * 60 || rules.bedtime >= 24 * 60 {
        return Err("Pick a time between 00:00 and 23:59.".into());
    }
    rules.rest_days.sort_unstable();
    rules.rest_days.dedup();
    if rules.rest_days.len() > 3 {
        return Err("Three free days a week at most.".into());
    }
    let gate = app.state::<Gate>();
    let now_applies = {
        let mut f = gate.file.lock().unwrap();
        if stricter_or_same(&f.rules, &rules) {
            f.rules = rules;
            f.pending = None;
            true
        } else {
            f.pending = Some(Pending {
                at: now_ms() + LOOSEN_DELAY_MS,
                rules,
            });
            false
        }
    };
    gate.save();
    #[cfg(windows)]
    if now_applies {
        win::apply_autostart(&gate.file.lock().unwrap().rules);
    }
    let _ = now_applies;
    Ok(state_json(&app))
}

#[tauri::command]
pub async fn gate_cancel_pending(app: AppHandle) -> serde_json::Value {
    let gate = app.state::<Gate>();
    gate.file.lock().unwrap().pending = None;
    gate.save();
    state_json(&app)
}

/// The emergency unlock: "start" the wait, "reset" it (you switched away), or "finish" by
/// typing the sentence once the wait is over.
#[tauri::command]
pub fn gate_unlock(
    app: AppHandle,
    step: String,
    text: Option<String>,
) -> Result<serde_json::Value, String> {
    let gate = app.state::<Gate>();
    match step.as_str() {
        "start" => {
            if !is_locked(&app) {
                return Err("The gate isn't locked right now.".into());
            }
            *gate.unlock_started.lock().unwrap() = Some(now_ms());
        }
        "reset" | "cancel" => *gate.unlock_started.lock().unwrap() = None,
        "finish" => {
            let started = gate
                .unlock_started
                .lock()
                .unwrap()
                .ok_or("Start the wait first.")?;
            if now_ms().saturating_sub(started) < UNLOCK_WAIT_MS {
                return Err("The wait isn't over yet.".into());
            }
            let typed = text.unwrap_or_default();
            let clean = |s: &str| s.split_whitespace().collect::<Vec<_>>().join(" ");
            if clean(&typed) != UNLOCK_SENTENCE {
                return Err("That's not exactly the sentence. Type it again.".into());
            }
            *gate.unlock_started.lock().unwrap() = None;
            {
                let mut f = gate.file.lock().unwrap();
                f.unlocked_day = today().0;
                f.skips.push(now_ms());
                let extra = f.skips.len().saturating_sub(200);
                f.skips.drain(0..extra);
            }
            gate.save();
        }
        _ => return Err("Unknown step".into()),
    }
    Ok(state_json(&app))
}

// ---------- Windows: start at login, watchdog, one copy at a time ----------

/// Runs before Tauri starts. Returns true if this process was only a helper and should exit.
pub(crate) fn early_start() -> bool {
    let args: Vec<String> = std::env::args().collect();
    #[cfg(windows)]
    {
        if args.get(1).map(String::as_str) == Some("--gate-watchdog") {
            win::watchdog(&args[2..]);
            return true;
        }
        if win::another_copy_running() {
            win::request_focus();
            return true;
        }
    }
    let _ = args;
    false
}

pub(crate) fn launched_at_login() -> bool {
    std::env::args().any(|a| a == "--autostart")
}

#[cfg(windows)]
mod win {
    use super::*;
    use std::os::windows::process::CommandExt;
    use std::process::Command;
    use sysinfo::Pid;

    const NO_WINDOW: u32 = 0x0800_0000;
    const DETACHED: u32 = 0x0000_0008;
    const RUN_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
    const IDENTIFIER: &str = "com.adibnaufal.ascent";

    /// %APPDATA%\com.adibnaufal.ascent, the same folder Tauri uses, known before Tauri starts.
    fn data_dir() -> Option<PathBuf> {
        std::env::var_os("APPDATA").map(|a| PathBuf::from(a).join(IDENTIFIER))
    }

    /// Start Ascent at login while the gate is on.
    pub(super) fn apply_autostart(rules: &Rules) {
        let Ok(exe) = std::env::current_exe() else {
            return;
        };
        let _ = if rules.enabled {
            Command::new("reg")
                .args([
                    "add",
                    RUN_KEY,
                    "/v",
                    "Ascent",
                    "/t",
                    "REG_SZ",
                    "/d",
                    &format!("\"{}\" --autostart", exe.display()),
                    "/f",
                ])
                .creation_flags(NO_WINDOW)
                .status()
        } else {
            Command::new("reg")
                .args(["delete", RUN_KEY, "/v", "Ascent", "/f"])
                .creation_flags(NO_WINDOW)
                .status()
        };
    }

    fn is_watchdog(p: &sysinfo::Process) -> bool {
        p.cmd().iter().any(|a| a == "--gate-watchdog")
    }

    fn same_exe(p: &sysinfo::Process, exe: &std::path::Path) -> bool {
        p.exe().is_some_and(|e| e == exe)
    }

    /// Makes sure a watchdog is watching this copy of Ascent while the gate is on.
    pub(super) fn keep_watchdog(app: &AppHandle, sys: &mut System) {
        if !app.state::<Gate>().file.lock().unwrap().rules.enabled || cfg!(debug_assertions) {
            return;
        }
        let Ok(exe) = std::env::current_exe() else {
            return;
        };
        sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing()
                .with_cmd(UpdateKind::OnlyIfNotSet)
                .with_exe(UpdateKind::OnlyIfNotSet),
        );
        let me = std::process::id().to_string();
        let watched = sys
            .processes()
            .values()
            .any(|p| same_exe(p, &exe) && is_watchdog(p) && p.cmd().iter().any(|a| *a == *me));
        if watched {
            return;
        }
        let Some(dir) = data_dir() else {
            return;
        };
        let _ = Command::new(&exe)
            .arg("--gate-watchdog")
            .arg(&me)
            .arg(&dir)
            .creation_flags(NO_WINDOW | DETACHED)
            .spawn();
    }

    /// The watchdog: waits for Ascent to end. If it ended without quitting properly (killed in
    /// Task Manager) and the gate is on, it opens Ascent again.
    pub(super) fn watchdog(args: &[String]) {
        let (Some(pid), Some(dir)) = (
            args.first().and_then(|p| p.parse::<u32>().ok()),
            args.get(1).map(PathBuf::from),
        ) else {
            return;
        };
        let pid = Pid::from_u32(pid);
        let mut sys = System::new();
        loop {
            std::thread::sleep(Duration::from_secs(2));
            sys.refresh_processes(ProcessesToUpdate::Some(&[pid]), true);
            if sys.process(pid).is_some() {
                continue;
            }
            let clean = fs::read_to_string(dir.join("clean-exit"))
                .ok()
                .and_then(|s| s.trim().parse::<u64>().ok())
                .is_some_and(|at| now_ms().saturating_sub(at) < 120_000);
            let enabled = fs::read_to_string(dir.join("gate.json"))
                .ok()
                .and_then(|s| serde_json::from_str::<GateFile>(&s).ok())
                .map(|f| f.rules.enabled)
                .unwrap_or(true);
            if !clean && enabled {
                if let Ok(exe) = std::env::current_exe() {
                    let _ = Command::new(exe).arg("--autostart").spawn();
                }
            }
            return;
        }
    }

    /// Is another (non-watchdog) copy of Ascent already running?
    pub(super) fn another_copy_running() -> bool {
        if cfg!(debug_assertions) {
            return false;
        }
        let Ok(exe) = std::env::current_exe() else {
            return false;
        };
        let mut sys = System::new();
        sys.refresh_processes_specifics(
            ProcessesToUpdate::All,
            true,
            ProcessRefreshKind::nothing()
                .with_cmd(UpdateKind::OnlyIfNotSet)
                .with_exe(UpdateKind::OnlyIfNotSet),
        );
        let me = Pid::from_u32(std::process::id());
        sys.processes()
            .values()
            .any(|p| p.pid() != me && same_exe(p, &exe) && !is_watchdog(p))
    }

    /// Ask the running copy to come to the front.
    pub(super) fn request_focus() {
        if let Some(dir) = data_dir() {
            let _ = fs::create_dir_all(&dir);
            let _ = fs::write(dir.join("focus-request"), now_ms().to_string());
        }
    }

    pub(super) fn take_focus_request(app: &AppHandle) -> bool {
        let Ok(dir) = app.path().app_data_dir() else {
            return false;
        };
        fs::remove_file(dir.join("focus-request")).is_ok()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn rules() -> Rules {
        Rules {
            enabled: true,
            groups: GROUPS.iter().map(|g| g.id.to_string()).collect(),
            custom: vec![],
            rest_days: vec![],
            starts_at: 0,
            bedtime: 0,
        }
    }

    fn file(plan: &[(&str, &str)]) -> GateFile {
        GateFile {
            rules: rules(),
            plan_day: "2026-12-03".into(),
            plan: plan
                .iter()
                .map(|(k, n)| PlanItem {
                    key: k.to_string(),
                    name: n.to_string(),
                })
                .collect(),
            ..Default::default()
        }
    }

    #[test]
    fn blocks_games_but_not_vanguard_steam_or_ascent() {
        let r = rules();
        let none: Vec<String> = vec![];
        for name in [
            "VALORANT-Win64-Shipping.exe",
            "RiotClientServices.exe",
            "LeagueClient.exe",
            "Discord.exe",
            "RobloxPlayerBeta.exe",
            "Lunar Client.exe",
            "msedge.exe",
        ] {
            assert!(
                matches(&r, name, &none).is_some(),
                "{name} should be blocked"
            );
        }
        for name in [
            "vgc.exe",
            "vgtray.exe",
            "steam.exe",
            "wallpaper64.exe",
            "msedgewebview2.exe",
            "Ascent.exe",
            "RobloxStudioBeta.exe",
            "Spotifast.exe",
        ] {
            assert!(matches(&r, name, &none).is_none(), "{name} should run");
        }
    }

    #[test]
    fn minecraft_on_java_is_caught_other_java_is_not() {
        let r = rules();
        let mc = vec![
            "javaw.exe".to_string(),
            "-cp".into(),
            r"C:\Users\x\.lunarclient\offline\multiver\lunar.jar".into(),
        ];
        assert!(matches(&r, "javaw.exe", &mc).is_some());
        let other = vec![
            "java".to_string(),
            "-jar".into(),
            "school-project.jar".into(),
        ];
        assert!(matches(&r, "java.exe", &other).is_none());
    }

    #[test]
    fn unticked_groups_and_custom_names() {
        let mut r = rules();
        r.groups.retain(|g| g != "discord");
        r.custom = vec!["Fortnite.exe".into()];
        assert!(matches(&r, "Discord.exe", &[]).is_none());
        assert_eq!(matches(&r, "fortnite", &[]), Some("your own list"));
        assert!(!site_blocked(&r, "discord.com"));
        assert!(site_blocked(&r, "www.roblox.com"));
        assert!(site_blocked(&r, "web.roblox.com"));
        assert!(!site_blocked(&r, "notroblox.com"));
    }

    #[test]
    fn rest_days_start_as_thursday_and_the_weekend() {
        assert_eq!(Rules::default().rest_days, vec![3, 5, 6]);
        let mut f = file(&[("bio", "Biology")]);
        f.rules = Rules {
            enabled: true,
            ..Rules::default()
        };
        // Thu 3 Dec 2026, Sat, Sun: open; Mon: locked
        assert!(!decide(&f, "2026-12-03", 3, &json!({}), true).locked);
        assert!(!decide(&f, "2026-12-05", 5, &json!({}), true).locked);
        assert!(!decide(&f, "2026-12-06", 6, &json!({}), true).locked);
        f.plan_day = "2026-12-07".into();
        assert!(decide(&f, "2026-12-07", 0, &json!({}), true).locked);
    }

    #[test]
    fn background_helpers_are_closed_quietly() {
        let s = |v: &[&str]| v.iter().map(|x| x.to_string()).collect::<Vec<_>>();
        assert!(in_background(&s(&[
            "msedge.exe",
            "--no-startup-window",
            "--win-session-start"
        ])));
        assert!(in_background(&s(&["Discord.exe", "--type=renderer"])));
        assert!(!in_background(&s(&["msedge.exe"])));
        assert!(!in_background(&s(&["Discord.exe", "--processStart"])));
    }

    #[test]
    fn nothing_locks_before_the_start_time() {
        let mut f = file(&[("bio", "Biology")]);
        f.plan_day = "2026-12-04".into();
        f.rules.starts_at = 15 * 60;
        // Friday 00:30, still playing from Thursday night: open
        let s = decide_at(&f, "2026-12-04", 4, 30, &json!({}), true);
        assert!(!s.locked);
        assert!(s.why.contains("15:00"));
        // 15:00 on: locked until the plan's done
        assert!(decide_at(&f, "2026-12-04", 4, 15 * 60, &json!({}), true).locked);
        assert!(!decide_at(&f, "2026-12-04", 4, 15 * 60, &json!({ "bio": 30 }), true).locked);
        // later start = looser (waits a day), earlier = stricter (applies now)
        let mut later = f.rules.clone();
        later.starts_at = 18 * 60;
        assert!(!stricter_or_same(&f.rules, &later));
        assert!(stricter_or_same(&later, &f.rules));
        assert_eq!(Rules::default().starts_at, 900);
    }

    #[test]
    fn bedtime_closes_games_on_school_nights() {
        let mut f = file(&[("bio", "Biology")]);
        f.rules.rest_days = vec![3, 5, 6]; // Thursday and the weekend
        f.rules.starts_at = 15 * 60;
        f.plan_day = "2026-12-07".into();
        let done = json!({ "bio": 30 });
        // off by default
        assert!(!decide_at(&f, "2026-12-07", 0, 23 * 60 + 30, &done, true).locked);
        f.rules.bedtime = 23 * 60;
        // Monday 23:30, plan done, Tuesday is a school day: closed
        let s = decide_at(&f, "2026-12-07", 0, 23 * 60 + 30, &done, true);
        assert!(s.locked);
        assert!(s.why.contains("Bedtime"));
        // Monday 22:59: open
        assert!(!decide_at(&f, "2026-12-07", 0, 22 * 60 + 59, &done, true).locked);
        // Tuesday 01:00 (still Monday night): closed; Tuesday 05:00: the night is over
        assert!(decide_at(&f, "2026-12-08", 1, 60, &done, true).locked);
        assert!(!decide_at(&f, "2026-12-08", 1, 5 * 60, &json!({}), true).locked);
        // Friday 23:30: Saturday is free, so no bedtime; Saturday 01:00 neither
        assert!(!is_bedtime(&f.rules, 4, 23 * 60 + 30));
        assert!(!is_bedtime(&f.rules, 5, 60));
        // Sunday 23:30: Monday is school, so bedtime
        assert!(is_bedtime(&f.rules, 6, 23 * 60 + 30));
        // a bedtime after midnight (00:30) only starts then
        f.rules.bedtime = 30;
        assert!(!is_bedtime(&f.rules, 0, 23 * 60 + 30));
        assert!(!is_bedtime(&f.rules, 1, 20));
        assert!(is_bedtime(&f.rules, 1, 40));
        // an emergency unlock opens it for that day
        f.rules.bedtime = 23 * 60;
        f.unlocked_day = "2026-12-07".into();
        assert!(!decide_at(&f, "2026-12-07", 0, 23 * 60 + 30, &done, true).locked);
        // turning it off isn't
        f.rules.enabled = false;
        assert!(!is_bedtime(&f.rules, 0, 23 * 60 + 30));
    }

    #[test]
    fn bedtime_earlier_applies_now_later_waits() {
        assert!(bedtime_stricter_or_same(0, 23 * 60)); // turning it on
        assert!(bedtime_stricter_or_same(23 * 60, 22 * 60)); // earlier
        assert!(!bedtime_stricter_or_same(23 * 60, 30)); // 00:30 is later than 23:00
        assert!(bedtime_stricter_or_same(30, 23 * 60));
        assert!(!bedtime_stricter_or_same(23 * 60, 0)); // turning it off
        let mut old = rules();
        old.bedtime = 23 * 60;
        let mut later = old.clone();
        later.bedtime = 23 * 60 + 30;
        assert!(!stricter_or_same(&old, &later));
        assert!(stricter_or_same(&later, &old));
    }

    #[test]
    fn loosening_waits_tightening_doesnt() {
        let old = rules();
        let mut fewer = old.clone();
        fewer.groups.pop();
        assert!(!stricter_or_same(&old, &fewer));
        let mut rest = old.clone();
        rest.rest_days = vec![5];
        assert!(!stricter_or_same(&old, &rest));
        let mut off = old.clone();
        off.enabled = false;
        assert!(!stricter_or_same(&old, &off));
        let mut more = old.clone();
        more.custom = vec!["Fortnite.exe".into()];
        assert!(stricter_or_same(&old, &more));
        assert!(stricter_or_same(&old, &old));
        // removing a rest day is stricter
        assert!(stricter_or_same(&rest, &old));
        // anything goes while the gate is off
        assert!(stricter_or_same(&off, &fewer));
    }

    #[test]
    fn locked_until_the_plan_is_done() {
        let f = file(&[
            ("cards", "Flashcards"),
            ("bio", "Biology"),
            ("chem", "Chemistry"),
        ]);
        let s = decide(&f, "2026-12-03", 3, &json!({}), true);
        assert!(s.locked);
        assert_eq!(s.left, vec!["Flashcards", "Biology", "Chemistry"]);

        let s = decide(
            &f,
            "2026-12-03",
            3,
            &json!({ "cards": 15, "bio": 40 }),
            true,
        );
        assert!(s.locked);
        assert_eq!(s.left, vec!["Chemistry"]);

        // studying a different subject than planned still counts
        let s = decide(
            &f,
            "2026-12-03",
            3,
            &json!({ "cards": 15, "bio": 40, "math": 40 }),
            true,
        );
        assert!(!s.locked, "{s:?}");

        // but flashcards can't be swapped for a subject
        let s = decide(
            &f,
            "2026-12-03",
            3,
            &json!({ "bio": 40, "math": 40, "chem": 40 }),
            true,
        );
        assert!(s.locked);
        assert_eq!(s.left, vec!["Flashcards"]);
    }

    #[test]
    fn rest_days_unlocks_and_missing_plans() {
        let mut f = file(&[("bio", "Biology")]);
        // yesterday's plan doesn't count today
        assert!(decide(&f, "2026-12-04", 4, &json!({}), true).locked);
        assert!(decide(&f, "2026-12-04", 4, &json!({}), false)
            .why
            .contains("Set up"));
        f.rules.rest_days = vec![3];
        assert!(!decide(&f, "2026-12-03", 3, &json!({}), true).locked);
        f.rules.rest_days = vec![];
        f.unlocked_day = "2026-12-03".into();
        assert!(!decide(&f, "2026-12-03", 3, &json!({}), true).locked);
        assert!(decide(&f, "2026-12-04", 4, &json!({}), true).locked);
        f.rules.enabled = false;
        assert!(!decide(&f, "2026-12-04", 4, &json!({}), true).locked);
    }
}
