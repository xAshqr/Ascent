// Study lobby rules that don't touch the page: ranks, the projected total, weekly progress,
// today's tasks. Loaded by study.html; tested by tests/study.test.js.
if (typeof module !== "undefined") { var { reviewQueue, dayStart } = require("./fsrs.js"); }
// ---- Pure logic (same rules as v0): ranks, scheduling, weekly target ----
const DAY = 86400000;
function localDateKey(ms) { const d = new Date(ms); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); }
function weekStart(ms) { const d = new Date(ms); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d.getTime(); }
function pct(s) { return s.max > 0 ? (100 * s.score) / s.max : 0; }
function gradeFromPct(p, b) { let g = 1; for (let i = 0; i < 6; i++) if (p >= b[i]) g = i + 2; return g; }
function eligible(sub, s) { return s.kind === "ranked" && s.subject === sub.id && (!sub.requireTeacher || s.markedBy === "teacher"); }
function subjectRank(sub, sessions, now) {
  const recent = sessions.filter(s => eligible(sub, s) && now - s.at <= 56 * DAY && s.at <= now + DAY);
  if (recent.length < 2) return { placement: true, count: recent.length };
  let num = 0, den = 0;
  for (const s of recent) { const w = Math.pow(0.5, Math.max(0, now - s.at) / (28 * DAY)); num += w * pct(s); den += w; }
  const rating = num / den;
  return { placement: false, count: recent.length, rating, grade: gradeFromPct(rating, sub.boundaries) };
}
function topicStatus(sub, sessions, now) {
  const out = {};
  for (const t of sub.topics) out[t] = { state: "new", last: null };
  for (const s of sessions) {
    if (!eligible(sub, s) || pct(s) < 70) continue;
    for (const t of s.topics || []) if (out[t] && (out[t].last === null || s.at > out[t].last)) out[t].last = s.at;
  }
  for (const t in out) if (out[t].last !== null) out[t].state = now - out[t].last <= 42 * DAY ? "verified" : "stale";
  return out;
}
const CORE = { AA: 3, AB: 3, AC: 2, AD: 2, BB: 2, BC: 1, BD: 1, CC: 1, CD: 0, DD: 0 };
function corePoints(tok, ee) {
  if (!tok || !ee) return null;
  if (tok === "E" || ee === "E") return { points: 0, failing: true };
  return { points: CORE[[tok, ee].sort().join("")] ?? 0, failing: false };
}
function projectedTotal(profile, sessions, now) {
  let sum = 0, ranked = 0, placement = 0;
  for (const sub of profile.subjects.filter(x => !x.core)) { const r = subjectRank(sub, sessions, now); if (r.placement) placement++; else { sum += r.grade; ranked++; } }
  const core = corePoints(profile.core?.tok, profile.core?.ee);
  if (core) sum += core.points;
  return { total: sum, ranked, placement, core, subjects: profile.subjects.filter(x => !x.core).length };
}
// how many new cards you can still start today (Setup: new cards per day)
function newLeft(S, now) {
  const lim = S.profile.srs?.newPerDay ?? 20;
  return lim - ((S.activity.newDays || {})[localDateKey(dayStart(now))] || 0);
}
function dueCards(cards, now, subject, S) { return reviewQueue(cards, now, subject, S ? newLeft(S, now) : Infinity); }
function weekProgress(profile, sessions, activity, now) {
  const ws = weekStart(now), wsKey = localDateKey(ws), t = profile.target || { ranked: 3, reviewDays: 5 };
  const rankedDone = sessions.filter(s => s.kind === "ranked" && s.at >= ws).length;
  const days = Object.keys(activity?.reviews || {}).filter(k => k >= wsKey).length;
  return { rankedDone, rankedTarget: t.ranked, reviewDays: days, reviewTarget: t.reviewDays, complete: rankedDone >= t.ranked && days >= t.reviewDays };
}
// the moment a calendar item is due, in your time zone
function dueOf(e) {
  if (e.utc_ms != null) return { at: new Date(e.utc_ms), allDay: false };
  if (e.local) { const [d, t] = e.local.split("T"), [y, m, dd] = d.split("-").map(Number), [h, mi] = t.split(":").map(Number); return { at: new Date(y, m - 1, dd, h, mi), allDay: false }; }
  const [y, m, dd] = e.date.split("-").map(Number); return { at: new Date(y, m - 1, dd, 23, 59), allDay: true };
}
// At most 3 tasks: deadlines in the next 48 hours first, then the study plan
function lobbyTasks(S, cal, now) {
  const tasks = [], profile = S.profile, done = new Set(cal?.done || []);
  const soon = (cal?.events || []).filter(e => { const d = dueOf(e).at.getTime(); return d >= now - 6 * 3600e3 && d - now <= 48 * 3600e3 && !done.has(e.uid) && !e.completed && !e.uid.startsWith("sheet:"); })
    .sort((a, b) => dueOf(a).at - dueOf(b).at);
  for (const e of soon.slice(0, 2)) tasks.push({ kind: "deadline", title: e.title, detail: whenText(dueOf(e)), href: e.url || "" });

  const due = dueCards(S.cards, now, null, S).length;
  if (due > 0) tasks.push({ kind: "review", title: "Review " + due + (due === 1 ? " card" : " cards"), detail: "Spaced repetition, all subjects", go: "review" });
  const wk = weekProgress(profile, S.sessions, S.activity, now);
  const ranks = profile.subjects.filter(x => !x.core).map(sub => ({ sub, r: subjectRank(sub, S.sessions, now), t: topicStatus(sub, S.sessions, now) }));
  if (wk.rankedDone < wk.rankedTarget) {
    const pick = ranks.find(x => x.r.placement) || ranks.slice().sort((a, b) => a.r.grade - b.r.grade)[0];
    if (pick) {
      const paper = S.resources.find(r => r.subject === pick.sub.id && r.kind === "paper" && !(r.attempts || []).length);
      const stale = Object.keys(pick.t).find(k => pick.t[k].state === "stale");
      const why = pick.r.placement ? `placement, ${pick.r.count} of 2 done` : "your lowest peak";
      const what = paper ? "Try " + paper.title : stale ? "Re-check " + stale : "Any past paper";
      tasks.push({ kind: "ranked", title: "Ranked session: " + pick.sub.name, detail: what + " (" + why + ")", go: "log", subject: pick.sub.id, res: paper?.id });
    }
  }
  for (const x of ranks) {
    if (tasks.length >= 3) break;
    const stale = Object.keys(x.t).find(k => x.t[k].state === "stale");
    if (stale && !tasks.some(t => t.subject === x.sub.id)) tasks.push({ kind: "stale", title: "Re-check " + stale, detail: x.sub.name + ", no strong result in 6 weeks", go: "log", subject: x.sub.id });
  }
  return tasks.slice(0, 3);
}
function whenText(d) {
  const today = localDateKey(Date.now()), k = localDateKey(d.at.getTime());
  const day = k === today ? "Today" : k === localDateKey(Date.now() + DAY) ? "Tomorrow" : k < today ? "Overdue" : d.at.toLocaleDateString(undefined, { weekday: "long" });
  return d.allDay ? day : day + ", " + d.at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

if (typeof module !== "undefined") module.exports = { DAY, localDateKey, weekStart, pct, gradeFromPct, subjectRank, topicStatus, corePoints, projectedTotal, weekProgress, dueOf, lobbyTasks, whenText, newLeft, dueCards };
