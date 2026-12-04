// Deadlines on your other devices. The iPhone web app can't download ManageBac or Classroom
// calendars itself, so Ascent on the Mac (or PC) copies what's coming up into the study data,
// which sync carries to the phone:
//
//   calendar: {
//     feeds:   { <feed id>: { id, name, color, url } }   url is only "https://host/", never the private link
//     events:  [ { uid, feed, title, description, url, utc_ms | local | date, completed } ]
//     updated: when the computer last downloaded the feeds
//     done:    { <uid>: true | false }                  ticks, from any device
//   }
//
// Ticks made on the phone are copied back into the Mac's own list (toggle_done).
//
// The subscriptions themselves (with their full links) are shared between computers too, as
//   calendarFeeds: [ { id, name, url, color } ]
// so a calendar added, renamed or removed on the Mac is the same on the PC (reconcileFeeds).
// The links stay in your own Supabase project, readable only when signed in to your account.
// When both computers share deadlines, the one that downloaded the feeds most recently wins.
//
// Pure functions, tested in tests/calendar-share.test.js.
const CAL_SHARE = { back: 3 * 86400000, ahead: 35 * 86400000 };

function calEventTime(e) {
  if (e.utc_ms != null) return e.utc_ms;
  if (e.local) { const [d, t] = e.local.split("T"), [y, m, dd] = d.split("-").map(Number), [h, mi] = (t || "0:0").split(":").map(Number); return new Date(y, m - 1, dd, h, mi).getTime(); }
  if (e.date) { const [y, m, dd] = e.date.split("-").map(Number); return new Date(y, m - 1, dd, 23, 59).getTime(); }
  return NaN;
}

/** What to share from calendar_data: feeds without their private links, events near now. */
function calendarSnapshot(cal, now) {
  const feeds = {};
  for (const f of (cal && cal.feeds) || []) {
    let url = "";
    try { url = "https://" + new URL(String(f.url || "").replace(/^webcal:/i, "https:")).hostname + "/"; } catch {}
    feeds[f.id] = { id: f.id, name: f.name || "", color: f.color || "", url };
  }
  const events = ((cal && cal.events) || [])
    .filter(e => e && e.uid && feeds[e.feed])
    .map(e => ({ e, t: calEventTime(e) }))
    .filter(x => x.t >= now - CAL_SHARE.back && x.t <= now + CAL_SHARE.ahead)
    .sort((a, b) => a.t - b.t || (a.e.uid < b.e.uid ? -1 : 1))
    .map(({ e }) => {
      const o = { uid: e.uid, feed: e.feed, title: e.title || "", description: String(e.description || "").slice(0, 600), url: e.url || "", completed: !!e.completed };
      if (e.utc_ms != null) o.utc_ms = e.utc_ms; else if (e.local) o.local = e.local; else o.date = e.date;
      return o;
    });
  return { feeds, events, updated: (cal && cal.updated) || 0 };
}

/**
 * The study document with this computer's calendar copied in, or null if nothing changed.
 * `macDone` is the computer's own list of ticked uids. Ticks for events no longer shared are dropped.
 */
function withCalendar(doc, snap, macDone) {
  const old = (doc && doc.calendar) || {};
  // another computer downloaded the feeds more recently: keep its deadlines, only add our ticks
  if ((old.updated || 0) > (snap.updated || 0)) snap = { feeds: old.feeds || {}, events: old.events || [], updated: old.updated };
  const done = Object.assign({}, old.done || {});
  const uids = new Set(snap.events.map(e => e.uid));
  for (const u of macDone || []) if (uids.has(u) && !(u in done)) done[u] = true;
  for (const u of Object.keys(done)) if (!uids.has(u)) delete done[u];
  const cal = { feeds: snap.feeds, events: snap.events, updated: snap.updated, done };
  const same = typeof AscentSync !== "undefined" ? AscentSync.stable(cal) === AscentSync.stable(old) : JSON.stringify(cal) === JSON.stringify(old);
  if (same) return null;
  return Object.assign({}, doc, { calendar: cal });
}

/** Ticks another device changed that this computer's own list doesn't have yet: uids to toggle. */
function doneToApply(doc, macDone) {
  const have = new Set(macDone || []), out = [];
  const done = (doc && doc.calendar && doc.calendar.done) || {};
  for (const u of Object.keys(done)) if (!!done[u] !== have.has(u)) out.push(u);
  return out;
}

/**
 * Makes this computer's calendar subscriptions and the shared list the same. `base` is the list
 * as this computer last agreed it, so a change on either side wins over an unchanged one, and a
 * removal is told apart from an addition. The same link added on two computers is kept once.
 * Answers { merged (the list for both), removeLocal: [ids], putLocal: [feeds to add or update here] }.
 */
function reconcileFeeds(local, shared, base) {
  const norm = f => ({ id: String(f.id), name: String(f.name || ""), url: String(f.url || "").trim(), color: String(f.color || "") });
  const map = a => new Map((Array.isArray(a) ? a : []).filter(f => f && f.id && f.url).map(f => [String(f.id), norm(f)]));
  const L = map(local), S = map(shared), B = map(base);
  const same = (a, b) => !a === !b && (!a || (a.name === b.name && a.url === b.url && a.color === b.color));
  const merged = [];
  for (const id of new Set([...L.keys(), ...S.keys(), ...B.keys()])) {
    const l = L.get(id), pick = !same(l, B.get(id)) ? l : S.get(id);
    if (pick) merged.push(pick);
  }
  merged.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const byLink = new Map();
  for (const f of merged) {
    const k = f.url.replace(/^webcal:/i, "https:").replace(/\/+$/, "").toLowerCase();
    if (!byLink.has(k)) byLink.set(k, f);
  }
  const out = [...byLink.values()];
  const keep = new Set(out.map(f => f.id));
  return { merged: out, removeLocal: [...L.keys()].filter(id => !keep.has(id)), putLocal: out.filter(f => !same(L.get(f.id), f)) };
}

/** The shared calendar in the shape the home page logic expects (feeds list, events, done list). */
function calendarFromDoc(doc) {
  const c = (doc && doc.calendar) || {};
  const done = c.done || {};
  return { feeds: Object.values(c.feeds || {}), events: c.events || [], updated: c.updated || 0, errors: {}, done: Object.keys(done).filter(u => done[u]) };
}

if (typeof module !== "undefined") module.exports = { calendarSnapshot, withCalendar, reconcileFeeds, doneToApply, calendarFromDoc, calEventTime, CAL_SHARE };
