// Study lobby rules that don't touch the page: ranks, the projected total, weekly progress,
// today's tasks. Loaded by study.html; tested by tests/study.test.js.
if (typeof module !== "undefined") { var { reviewQueue, dayStart } = require("./fsrs.js"); var { sortResource } = require("./syllabus.js"); }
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
  const feeds = Object.fromEntries((cal?.feeds || []).map(f => [f.id, f]));
  for (const e of soon.slice(0, 2)) tasks.push({ kind: "deadline", title: e.title, detail: whenText(dueOf(e)), href: eventLink(e, feeds[e.feed]) });
  for (const m of projectSteps(S, now, 7).slice(0, 3 - tasks.length))
    tasks.push({ kind: "milestone", title: `${m.project.title}: ${m.step.name}`, detail: m.days < 0 ? `${-m.days} day${m.days === -1 ? "" : "s"} late` : m.days === 0 ? "Due today" : m.days === 1 ? "Due tomorrow" : `Due in ${m.days} days`, go: "projects", subject: m.project.subject });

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

// ---------- today's plan ----------
// Picks what to study today, using what learning research supports:
//  - upcoming tests come first, more strongly the closer they are
//  - spacing: subjects you haven't touched for a while move up
//  - interleaving: a set number of different subjects a day, not the same pair two days running
//  - retrieval practice: each block suggests questions or a past paper, not re-reading
//  - a short flashcard warm-up with whatever spaced repetition says is due
const TEST_WORDS = /\b(test|quiz|exam|mock|assessment|unit test|ia deadline|summative|formative)\b/i;
// Summative counts towards your grade: studying is required. Formative is a practice check:
// recommended. Says so in the title or ManageBac's description; otherwise exams, mocks and unit
// tests count as summative and quizzes as formative.
// Is this calendar item a test? The title says so, or the description clearly announces one:
// "test on Friday", "there will be a quiz", "summative assessment: ...". A passing mention
// ("this helps for the test") doesn't count.
const ANNOUNCE = /\b(test|quiz|exam|assessment|mock)\s+(on|is|will be|next|this|in class|date|:)|\b(there will be|we will have|we'll have|you will have|you'll have|we have|upcoming|prepare for)\s+(a|an|the|our)?\s*(summative|formative|short|unit|end[- ]of[- ]unit|vocab(ulary)?)?\s*(test|quiz|exam|assessment)\b|\b(summative|formative)\s+(test|quiz|assessment|task)\b|\b(test|quiz|exam)\s+(next|this)\s+(week|monday|tuesday|wednesday|thursday|friday)\b/i;
// "y12_AIHL_Quiz_KN": underscores join words, so treat them as spaces
const titleOf = e => String(e.title || "").replace(/_/g, " ");
function isTestEvent(e) {
  if (TEST_WORDS.test(titleOf(e))) return true;
  return ANNOUNCE.test(String(e.description || ""));
}
// A date written in the description ("test on 25/11", "Test: 3 December", "quiz Nov 28"):
// the test's own day, which can differ from the homework's due date. Returns ms or null.
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
function testDateFrom(text, around) {
  const t = String(text || "").toLowerCase();
  const near = /(test|quiz|exam|assessment|mock)[^.\n]{0,40}?(\d{1,2})[./](\d{1,2})(?![./]?\d{3})|(test|quiz|exam|assessment|mock)[^.\n]{0,40}?(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*|(test|quiz|exam|assessment|mock)[^.\n]{0,40}?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})/;
  const m = t.match(near);
  if (!m) return null;
  let day, month;
  if (m[2]) { day = +m[2]; month = +m[3] - 1; }          // 25/11 (day first, as in Switzerland)
  else if (m[5]) { day = +m[5]; month = MONTHS.indexOf(m[6]); }
  else { day = +m[9]; month = MONTHS.indexOf(m[8]); }
  if (!(day >= 1 && day <= 31 && month >= 0 && month <= 11)) return null;
  const base = new Date(around), d = new Date(base.getFullYear(), month, day, 9);
  if (d.getTime() < around - 180 * DAY) d.setFullYear(d.getFullYear() + 1); // "3 Jan" written in December
  return d.getTime();
}

// One exception: in Math, quizzes count (summative).
function testKind(e, subject) {
  const t = titleOf(e) + " " + (e.description || "");
  if (/\bformative\b/i.test(t)) return "formative";
  if (/\bsummative\b/i.test(t)) return "summative";
  if (subject === "math" && /\bquiz/i.test(t)) return "summative";
  if (/\b(exam|mock|unit test|end of unit|final test|ia deadline)\b/i.test(t)) return "summative";
  if (/\b(quiz|check|practice|kahoot|exit ticket|pop quiz)\b/i.test(t)) return "formative";
  return "summative"; // a plain "test": safer to treat it as one that counts
}

// Practice (questions, blurts, explanations) per topic, from the Study lobby's Practice section.
function slugTopic(t) { return String(t).toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }
function attemptSubject(S, a) {
  if (!a.q.startsWith("own:")) return a.q.split(":")[0];
  const o = (S.practice?.own || []).find(x => x.id === a.q); return o ? o.subject : null;
}
function attemptTopicSlug(S, a) {
  if (!a.q.startsWith("own:")) return a.q.split(":")[1];
  const o = (S.practice?.own || []).find(x => x.id === a.q); return o ? slugTopic(o.topic) : null;
}
// Topics that need work: a low practice score (2+ questions tried, under 50%) or rated Not yet / Shaky.
function weakTopics(S, sub) {
  const pr = S.practice || {}, out = [], latest = {};
  for (const a of pr.attempts || []) if (attemptSubject(S, a) === sub.id && (!latest[a.q] || a.at >= latest[a.q].at)) latest[a.q] = a;
  for (const t of sub.topics || []) {
    const slug = slugTopic(t), got = Object.values(latest).filter(a => attemptTopicSlug(S, a) === slug);
    const of = got.reduce((n, a) => n + a.of, 0), pct = of ? Math.round(100 * got.reduce((n, a) => n + a.got, 0) / of) : null;
    const conf = (pr.confidence || {})[sub.id + "|" + t] || 0;
    if (got.length >= 2 && pct < 50) out.push({ topic: t, why: `${pct}% on practice questions`, pct, conf });
    else if (conf && conf <= 2) out.push({ topic: t, why: `you rated it ${conf === 1 ? "Not yet" : "Shaky"}`, pct, conf });
  }
  return out.sort((a, b) => (a.pct ?? 101) - (b.pct ?? 101) || a.conf - b.conf);
}

// before (optional): ignore anything from then on, so today's work doesn't reshuffle today's plan
function lastStudied(S, sub, before = Infinity) {
  let last = 0;
  const upd = at => { if (at > last && at < before) last = at; };
  for (const a of S.practice?.attempts || []) if (attemptSubject(S, a) === sub.id) upd(a.at);
  for (const b of [...(S.practice?.blurts || []), ...(S.practice?.feynman || [])]) if (b.subject === sub.id) upd(b.at);
  for (const s of S.sessions) if (s.subject === sub.id) upd(s.at);
  for (const f of S.activity?.focus || []) if (f.subject === sub.id) upd(f.at);
  const cardSub = {}; for (const c of S.cards) cardSub[c.id] = c.subject;
  for (const l of S.revlog || []) if (cardSub[l.c] === sub.id) upd(l.at);
  for (const [day, subs] of Object.entries(S.activity.studied || {})) {
    if (subs[sub.id]) { const [y, m, d] = day.split("-").map(Number); upd(new Date(y, m - 1, d, 18).getTime()); }
  }
  return last;
}

// Which of your subjects a calendar item is about ("Physics HL: Unit test" -> physics)
function eventSubject(e, subjects) {
  if (typeof sortResource !== "function") return null;
  return sortResource({ title: titleOf(e), from: "", url: e.url || "" }, subjects, {}).subject;
}

// ---------- test-week schedule ----------
// Plans backwards from every test in the next 15 days, so tests on the same or nearby days don't
// starve each other: a summative test gets 3 sessions spread over the 6 days before it, a
// formative one 2 over 4 days (spacing beats cramming the same time into the last days). Sessions
// already done in that window count. The day before a test always gets a session. Tests take at
// most all but one slot a day while they can; only when they can't fit do they fill every slot.
// Earlier tests place first, one session per round, so close tests share fairly.
// Returns { tests, byDay: { dayIndex: [{ test, n, of, first, last }] } }, day 0 = today.
const TEST_NEED = { summative: { sessions: 3, lead: 6 }, formative: { sessions: 2, lead: 4 } };
function testSchedule(S, tests, now, slots) {
  const day0 = dayStartLocal(now), dayKey = i => localDateKey(day0 + i * DAY + 12 * 3600e3);
  const n = Math.max(1, slots), soft = n >= 2 ? n - 1 : n;
  const byDay = {}, used = d => (byDay[d] || []).length, has = (d, sub) => (byDay[d] || []).some(x => x.test.subject === sub);
  // one test per subject per day (two Physics items on Monday are one test to prepare for)
  const seen = new Set(), list = [];
  for (const t of [...tests].sort((a, b) => a.at - b.at || (a.kind === "summative" ? -1 : 1))) {
    if (!t.subject) continue;
    const k = t.subject + "|" + t.days; if (seen.has(k)) continue; seen.add(k); list.push(t);
  }
  const plans = list.map(t => {
    const need = TEST_NEED[t.kind] || TEST_NEED.summative;
    const a = Math.max(0, t.days - need.lead), b = t.days === 0 ? 0 : t.days - 1;
    // days in the window before today when you already studied this subject
    let before = 0;
    for (let i = t.days - need.lead; i < 0; i++) if ((S.activity.studied?.[dayKey(i)] || {})[t.subject]) before++;
    const k = Math.max(1, Math.min(b - a + 1, need.sessions - before));
    // ideal days, evenly spread from a to b; placed in order: the day before, the first, then the middle
    const ideal = [...new Set(Array.from({ length: k }, (_, i) => k === 1 ? b : Math.round(b - (b - a) * (k - 1 - i) / (k - 1))))];
    const order = ideal.length > 1 ? [ideal[ideal.length - 1], ideal[0], ...ideal.slice(1, -1)] : ideal;
    return { t, a, b, order, before, got: [] };
  });
  const place = (pl, target, crunch) => {
    const days = []; for (let d = pl.a; d <= pl.b; d++) if (!has(d, pl.t.subject)) days.push(d);
    days.sort((x, y) => Math.abs(x - target) - Math.abs(y - target) || y - x);
    const pick = (crunch && days.includes(target) && used(target) < n) ? target
      : days.find(d => used(d) < soft) ?? days.find(d => used(d) < n);
    if (pick === undefined) return;
    (byDay[pick] = byDay[pick] || []).push({ test: pl.t, plan: pl }); pl.got.push(pick);
  };
  const rounds = Math.max(0, ...plans.map(p => p.order.length));
  for (let r = 0; r < rounds; r++) for (const pl of plans) if (r < pl.order.length) place(pl, pl.order[r], r === 0);
  for (const pl of plans) pl.got.sort((x, y) => x - y);
  for (const d of Object.keys(byDay)) byDay[d] = byDay[d].map(({ test, plan }) => {
    const i = plan.got.indexOf(+d);
    return { test, n: plan.before + i + 1, of: plan.before + plan.got.length, first: plan.before === 0 && i === 0, last: i === plan.got.length - 1 };
  });
  return { tests: list, byDay };
}

// A due time of 23:59 or midnight means "that day", not a real start time.
function isEndOfDay(d) { const h = d.getHours(), m = d.getMinutes(); return (h === 23 && m >= 59) || (h === 0 && m === 0); }
// When school ends today (Settings → Plan), default 15:30.
function schoolEnd(S, now) {
  const [h, m] = String(S.profile.plan?.schoolEnd || "15:30").split(":").map(Number), d = new Date(now);
  d.setHours(h >= 0 && h < 24 ? h : 15, m >= 0 && m < 60 ? m : 30, 0, 0); return d.getTime();
}

function planDay(S, cal, now, opts = {}) {
  const minutes = opts.minutes ?? S.profile.plan?.minutes ?? 90, count = opts.subjects ?? S.profile.plan?.subjects ?? 2;
  const subjects = S.profile.subjects.filter(s => !s.core);
  const today = localDateKey(now), yesterday = localDateKey(now - DAY);
  const yest = S.activity.studied?.[yesterday] || {};
  const tests = (cal?.events || []).filter(e => isTestEvent(e))
    .map(e => {
      const d = dueOf(e), fromText = !TEST_WORDS.test(titleOf(e)) && testDateFrom(e.description, d.at.getTime());
      return { e, at: fromText || d.at.getTime(), timed: !fromText && !d.allDay && !isEndOfDay(d.at) };
    })
    .filter(x => x.at > now - 3600e3 && x.at - now < 15 * DAY)
    .map(x => ({ ...x, subject: eventSubject(x.e, subjects) }))
    .map(x => ({ ...x, kind: testKind(x.e, x.subject), days: Math.max(0, Math.round((dayStartLocal(x.at) - dayStartLocal(now)) / DAY)) }));
  // tests you added by hand in Study for a test count the same as calendar ones (a hand-added one
  // on the same day as a calendar test for that subject is treated as the same test)
  for (const c of S.practice?.customTests || []) {
    if (!c.subject || !(c.at > now - 3600e3 && c.at - now < 15 * DAY) || !subjects.some(x => x.id === c.subject)) continue;
    tests.push({ e: { uid: c.uid, title: c.title, description: c.description || "", own: true }, at: c.at, timed: false, subject: c.subject,
      kind: c.kind === "formative" ? "formative" : "summative", days: Math.max(0, Math.round((dayStartLocal(c.at) - dayStartLocal(now)) / DAY)) });
  }
  // On the day of a test, stop planning for it once it's (nearly) over: 2 hours before a test with
  // a time, or when school ends for one without (all-day items, hand-added tests, dates read from a
  // description). If you already studied that subject today, its block stays so the work counts.
  const studiedToday = S.activity.studied?.[today] || {};
  for (let i = tests.length - 1; i >= 0; i--) {
    const t = tests[i];
    if (t.days !== 0 || studiedToday[t.subject]) continue;
    if (now >= (t.timed ? t.at - 2 * 3600e3 : schoolEnd(S, now))) tests.splice(i, 1);
  }
  const due = dueCards(S.cards, now, null, S);

  const n = Math.max(1, count);
  const week = testSchedule(S, tests, now, n), todayTests = week.byDay[0] || [];
  const whenOf = t => t.days === 0 ? "today" : t.days === 1 ? "tomorrow" : `in ${t.days} days`;

  const scored = subjects.map(sub => {
    const reasons = [], r = subjectRank(sub, S.sessions, now), ts = topicStatus(sub, S.sessions, now);
    let score = 0;
    // a test session the week schedule put on today
    const slot = todayTests.find(x => x.test.subject === sub.id), test = slot ? slot.test : null;
    if (slot) { score += 1000 + (test.kind === "summative" ? 100 : 0) - test.days; reasons.push(`${test.kind} test ${whenOf(test)}`, `session ${slot.n} of ${slot.of}`); }
    // a long-project step for this subject due within 5 days (IA, EE)
    const ms = projectSteps(S, now, 5).find(m => m.project.subject === sub.id);
    if (ms) { score += 60 - Math.max(0, ms.days) * 8; reasons.push(`${ms.project.title}: ${ms.step.name} ${ms.days <= 0 ? "due now" : "in " + ms.days + (ms.days === 1 ? " day" : " days")}`); }
    const last = lastStudied(S, sub, dayStartLocal(now)), gap = last ? Math.floor((now - last) / DAY) : null;
    if (gap === null) { score += 35; reasons.push("not studied yet"); }
    else { score += Math.min(21, gap) * 4; if (gap >= 3) reasons.push(`not studied for ${gap} days`); } // keeps counting for 3 weeks
    if (r.placement) { score += 12; }
    else { score += (7 - r.grade) * 5; if (r.grade <= 4) reasons.push(`your lowest peaks (${r.grade})`); }
    const stale = Object.keys(ts).filter(k => ts[k].state === "stale");
    score += Math.min(3, stale.length) * 4;
    const weak = weakTopics(S, sub);
    score += Math.min(3, weak.length) * 4;
    if (weak.length && reasons.length < 2) reasons.push(weak.length === 1 ? `${weak[0].topic} needs work` : `${weak.length} weak topics`);
    const cards = due.filter(c => c.subject === sub.id).length;
    score += Math.min(10, cards / 3);
    if (yest[sub.id] && !test) score -= 15; // interleave: rotate subjects day to day
    return { sub, score, reasons, test, slot, stale, weak, rank: r, ts, ms };
  }).sort((a, b) => b.score - a.score);

  const cardMin = due.length ? Math.min(20, Math.max(10, Math.ceil(due.length * 0.5 / 5) * 5)) : 0;
  // today's test sessions come from the week schedule (it already left a free slot when it could);
  // the rest go to whichever subjects need it most
  // a subject whose test sessions are already planned for the coming days doesn't also take the
  // free slot: that goes to something else, unless there's nothing else to study
  const later = new Set(Object.entries(week.byDay).filter(([d]) => +d > 0).flatMap(([, xs]) => xs.map(x => x.test.subject)));
  const picks = [...scored.filter(p => p.test || !later.has(p.sub.id)), ...scored.filter(p => !p.test && later.has(p.sub.id))].slice(0, n);
  // a heavy test day (2+ test sessions, one of them for a test tomorrow or today) can take 30 more
  // minutes, if you choose to; the extra goes to the test blocks
  const testPicks = picks.filter(p => p.test).length;
  const boostOffer = testPicks >= 2 && picks.some(p => p.test && p.test.days <= 1);
  const boostOn = boostOffer && (opts.boost ?? !!S.activity.boost?.[today]);
  const each = Math.max(15, Math.round((minutes - cardMin) / picks.length / 5) * 5);
  const extra = boostOn ? Math.round(30 / testPicks / 5) * 5 : 0;
  const blocks = picks.map(p => {
    const paper = S.resources.find(x => x.subject === p.sub.id && x.kind === "paper" && !(x.attempts || []).length);
    const fresh = Object.keys(p.ts).find(k => p.ts[k].state === "new");
    // what to do, and where in the Study lobby to do it (retrieval practice, never re-reading)
    let focus, action = { mode: "home" };
    if (p.test) {
      // the same stages as Study for a test: find the gaps, then recall after a gap, then a mock
      // calendar titles start with the subject ("Physics HL: Unit test"); your own are kept as typed
      const title = p.test.e.own ? p.test.e.title : p.test.e.title.replace(/^[^:]{2,40}:\s*/, "");
      const name = p.test.e.own || TEST_WORDS.test(titleOf(p.test.e)) ? `"${title}"` : `the ${p.test.kind} test in "${title}"`;
      const s = p.slot;
      if (s.last && s.of > 1 && p.test.days <= 1) focus = `Timed mock for ${name}${paper ? ` (or ${paper.title})` : ""}, then go over what you dropped marks on`;
      else if (s.first) focus = `Find the gaps for ${name}: questions on its topics, and explain anything shaky in simple words first`;
      else focus = `Recall for ${name}: blurt its topics from memory, then questions on what you missed`;
      action = { mode: "prep", topic: p.test.e.uid };
    }
    else if (p.ms) { focus = `Work on ${p.ms.project.title}: ${p.ms.step.name}`; action = { mode: "home" }; }
    else if (mistakesDue(S, p.sub.id, now) >= 3) { const m = mistakesDue(S, p.sub.id, now); focus = `Redo the ${m} questions you lost marks on, then ${p.weak.length ? `questions on ${p.weak[0].topic}` : "new questions"}`; action = { mode: "mistakes" }; }
    else if (p.weak.length) { focus = `Questions on ${p.weak[0].topic} (${p.weak[0].why}), then blurt it`; action = { mode: "questions", topic: p.weak[0].topic }; }
    else if (p.stale.length) { focus = `Re-check ${p.stale[0]} with practice questions`; action = { mode: "questions", topic: p.stale[0] }; }
    else if (p.rank.placement) { focus = paper ? `Ranked session: ${paper.title}` : "A ranked mock to set your peak"; action = paper ? { mode: "home" } : { mode: "mock" }; }
    else if (fresh) { focus = `Practice questions on ${fresh}`; action = { mode: "questions", topic: fresh }; }
    else { focus = paper ? `Past paper: ${paper.title}` : "Mixed practice questions, then check against the mark scheme"; action = { mode: "questions", topic: "" }; }
    const need = p.test && p.test.kind === "summative" ? "required" : p.test ? "recommended" : "";
    return { subject: p.sub.id, name: p.sub.name, minutes: each + (p.test ? extra : 0), focus, need, reasons: p.reasons.slice(0, 2), resource: paper || null, action, done: !!(S.activity.studied?.[today] || {})[p.sub.id] };
  });
  const week7 = Array.from({ length: 7 }, (_, d) => (week.byDay[d] || []).map(x => ({ subject: x.test.subject, n: x.n, of: x.of, days: x.test.days - d })));
  return { minutes: cardMin + blocks.reduce((t, b) => t + b.minutes, 0), boost: boostOffer ? { minutes: 30, on: boostOn } : null, week: week7, cards: { due: due.length, minutes: cardMin, done: !!(S.activity.studied?.[today] || {}).cards }, blocks };
}
function dayStartLocal(ms) { const d = new Date(ms); d.setHours(0, 0, 0, 0); return d.getTime(); }
// Practice questions in a subject whose latest try lost marks and is a day old: due for a redo
// (the Mistakes log in Practice). Bank ids start with the subject; your own questions say theirs.
function mistakesDue(S, subject, now) {
  const p = S.practice || {}, off = new Set(p.flagged || []), own = Object.fromEntries((p.own || []).map(q => [q.id, q.subject])), last = {};
  for (const a of p.attempts || []) if (!last[a.q] || a.at >= last[a.q].at) last[a.q] = a;
  return Object.values(last).filter(a => !off.has(a.q) && a.got < a.of && a.at + 20 * 3600e3 <= now && (own[a.q] || String(a.q).split(":")[0]) === subject).length;
}

// Tests coming up in the next `days` days, soonest first: { uid, title, at, subject, kind, days, description, url }
function upcomingTests(cal, subjects, now, days = 30) {
  const feeds = Object.fromEntries((cal?.feeds || []).map(f => [f.id, f]));
  return (cal?.events || []).filter(e => isTestEvent(e) && !e.uid.startsWith("sheet:"))
    .map(e => {
      const d = dueOf(e), due = d.at.getTime(), fromText = !TEST_WORDS.test(titleOf(e)) && testDateFrom(e.description, due), at = fromText || due;
      const subject = eventSubject(e, subjects);
      return { uid: e.uid, title: e.title, at, allDay: d.allDay || !!fromText, subject, kind: testKind(e, subject), description: e.description || "", url: eventLink(e, feeds[e.feed]),
        days: Math.max(0, Math.round((dayStartLocal(at) - dayStartLocal(now)) / DAY)) };
    })
    .filter(t => t.at > now - 3600e3 && t.at - now < days * DAY)
    .sort((a, b) => a.at - b.at);
}

// What the gate (gate.rs) needs from today's plan: one item per block, flashcards as "cards"
function gatePlanItems(p) {
  return [...(p.cards.minutes ? [{ key: "cards", name: "Flashcards" }] : []), ...p.blocks.map(b => ({ key: b.subject, name: b.name }))];
}

// The Study lobby page that starts a plan block: study.html#practice/<subject>/<mode>/<topic>
function planLink(b) {
  const a = b.action || { mode: "home" };
  return "study.html#practice/" + encodeURIComponent(b.subject) + (a.mode && a.mode !== "home" ? "/" + a.mode + (a.topic ? "/" + encodeURIComponent(a.topic) : "") : "");
}
if (typeof module !== "undefined") Object.assign(module.exports, { mistakesDue, upcomingTests, planDay, testSchedule, gatePlanItems, lastStudied, testKind, isTestEvent, testDateFrom, weakTopics, planLink });

// Where a calendar item should open: its own link (ManageBac task, Classroom assignment), else
// the first link in its description, else that site's task list.
function eventLink(e, feed) {
  if (e.url && /^https?:\/\//i.test(e.url)) return e.url;
  const inText = String(e.description || "").match(/https?:\/\/[^\s<>"')]+/);
  if (inText) return inText[0];
  const src = (feed && feed.url || "").replace(/^webcal:/i, "https:");
  try {
    const host = new URL(src).hostname;
    if (host.includes("managebac")) return "https://" + host + "/student";
    if (host.includes("script.google") || host.includes("google.com")) return "https://classroom.google.com/a/not-turned-in/all";
  } catch {}
  return "";
}
if (typeof module !== "undefined") Object.assign(module.exports, { eventLink });

// ---------- proof: a plan block ticks itself off once the work is there ----------
// Ticking "Done" by hand was a five-second way past the gate. Now each block counts real work
// done today, and ticks itself once there's at least two thirds of its minutes:
//   - Focus timer minutes for that subject (activity.focus)
//   - logged sessions and mock exams: their minutes (30 if none were given)
//   - practice questions: 4 minutes each (mock questions are already in the mock's session)
//   - blurts and Feynman explanations: 10 minutes each; teaching the AI: 2 per explanation (max 25)
//   - flashcard reviews of that subject's cards: 25 seconds each
// Flashcards tick once 20 cards were reviewed today, or nothing is left to review.
const PROOF = { share: 2 / 3, question: 4, blurt: 10, review: 25 / 60, session: 30, cards: 20 };
function proofNeed(minutes) { return Math.max(5, Math.ceil(minutes * PROOF.share)); }
function workToday(S, now) { const from = dayStartLocal(now); return workBetween(S, from, dayStartLocal(from + DAY + 3600e3)); }
/** Minutes of work per subject between two times, and how many flashcard reviews. */
function workBetween(S, from, to) {
  const isToday = at => at >= from && at < to;
  const mins = {}, add = (sub, m) => { if (sub) mins[sub] = (mins[sub] || 0) + m; };
  for (const f of S.activity?.focus || []) if (isToday(f.at)) add(f.subject, Number(f.minutes) || 0);
  for (const s of S.sessions || []) if (isToday(s.at)) add(s.subject, Number(s.minutes) || PROOF.session);
  // a long answer (8+ marks, marked with markbands) takes about three short questions' time
  for (const a of S.practice?.attempts || []) if (!a.mock && isToday(a.at)) add(attemptSubject(S, a), a.of >= 8 ? 3 * PROOF.question : PROOF.question);
  for (const b of [...(S.practice?.blurts || []), ...(S.practice?.feynman || [])]) if (isToday(b.at)) add(b.subject, PROOF.blurt);
  // teaching the AI: 2 minutes per explanation you gave, at most 25
  for (const t of S.practice?.teach || []) if (isToday(t.at)) add(t.subject, Math.min(25, 2 * (t.turns || 5)));
  const cardSub = {}; for (const c of S.cards || []) cardSub[c.id] = c.subject;
  let reviews = 0;
  for (const l of S.revlog || []) if (isToday(l.at)) { reviews++; add(cardSub[l.c], PROOF.review); }
  for (const k of Object.keys(mins)) mins[k] = Math.round(mins[k]);
  return { mins, reviews };
}
/** Keys of today's plan (and any other subject with a block's worth of work) that have earned
 *  their tick and don't have it yet. plan: planDay's result. */
function earnedTicks(S, plan, now) {
  const done = S.activity?.studied?.[localDateKey(now)] || {}, w = workToday(S, now), out = [];
  const cardsPlanned = plan.cards.minutes > 0 || w.reviews > 0;
  if (!done.cards && cardsPlanned && (w.reviews >= PROOF.cards || (w.reviews > 0 && plan.cards.due === 0))) out.push({ key: "cards", minutes: plan.cards.minutes || 10 });
  const each = plan.blocks.length ? Math.min(...plan.blocks.map(b => b.minutes)) : 30;
  const goal = Object.fromEntries(plan.blocks.map(b => [b.subject, b.minutes]));
  for (const [sub, m] of Object.entries(w.mins)) {
    if (done[sub]) continue;
    if (m >= proofNeed(goal[sub] ?? each)) out.push({ key: sub, minutes: m });
  }
  return out;
}
/** Progress for drawing a block: { got, need } in minutes; for "cards", reviews out of 20. */
function blockProgress(S, plan, key, now) {
  const w = workToday(S, now);
  if (key === "cards") return { got: w.reviews, need: plan.cards.due === 0 && w.reviews > 0 ? w.reviews : PROOF.cards, unit: "cards" };
  const b = plan.blocks.find(x => x.subject === key);
  return { got: w.mins[key] || 0, need: proofNeed(b ? b.minutes : 30), unit: "min" };
}
/** Writes earned ticks into the study data (doc.activity.studied[today]); true if any were added. */
function applyEarnedTicks(doc, plan, now) {
  const add = earnedTicks(doc, plan, now);
  if (!add.length) return false;
  doc.activity = doc.activity || { reviews: {} };
  doc.activity.studied = doc.activity.studied || {};
  const t = doc.activity.studied[localDateKey(now)] = doc.activity.studied[localDateKey(now)] || {};
  for (const a of add) t[a.key] = a.minutes;
  return true;
}
if (typeof module !== "undefined") Object.assign(module.exports, { workToday, workBetween, earnedTicks, blockProgress, applyEarnedTicks, proofNeed, PROOF });

// ---------- long projects: IA, EE and TOK milestones ----------
// The deadlines Classroom only shows once they're close. Each project gets its steps spread
// evenly between today and its final deadline (editable), and a step due within a week shows up
// in Due soon; within five days it also pulls its subject into today's plan.
const PROJECT_KINDS = {
  ia: { name: "Internal assessment", steps: ["Topic and research question", "Background research and method", "Investigation or data done", "First draft to your teacher", "Final version"] },
  ee: { name: "Extended essay", steps: ["Subject and topic chosen", "Research question agreed", "Research and sources", "First reflection (RPPF)", "First draft", "Interim reflection (RPPF)", "Final essay", "Final reflection and viva"] },
  tokEssay: { name: "TOK essay", steps: ["Prescribed title chosen", "Plan, claims and examples", "First draft", "Final essay"] },
  tokExhibition: { name: "TOK exhibition", steps: ["Prompt chosen", "Three objects chosen", "Commentary drafted", "Final exhibition"] },
};
function newProject(kind, subject, title, finalDue, now) {
  const k = PROJECT_KINDS[kind] || PROJECT_KINDS.ia, n = k.steps.length;
  const start = dayStartLocal(now), end = dayStartLocal(finalDue);
  return {
    id: "p" + now.toString(36) + Math.random().toString(36).slice(2, 6), kind, subject: subject || "", title: title || k.name, created: now,
    steps: k.steps.map((name, i) => ({ name, due: i === n - 1 ? end : dayStartLocal(start + Math.round(((end - start) * (i + 1)) / n)), done: 0 })),
  };
}
/** Steps not done, due within `days` (or late), soonest first: { project, step, days } */
function projectSteps(S, now, days = 7) {
  const today = dayStartLocal(now), out = [];
  for (const p of S.projects || []) {
    if (p.archived) continue;
    const step = (p.steps || []).find(x => !x.done);
    if (!step) continue;
    const d = Math.round((dayStartLocal(step.due) - today) / DAY);
    if (d <= days) out.push({ project: p, step, days: d });
  }
  return out.sort((a, b) => a.days - b.days);
}
if (typeof module !== "undefined") Object.assign(module.exports, { PROJECT_KINDS, newProject, projectSteps });

// ---------- the weekly check-in ----------
/** This week (Monday on) day by day, per subject, and last week's total, all in minutes of work. */
function weekSummary(S, now) {
  const goal = S.profile?.plan?.minutes ?? 90, mon = weekStart(now), days = [];
  const bySubject = {};
  for (let i = 0; i < 7; i++) {
    const from = dayStartLocal(mon + i * DAY + 3600e3), to = dayStartLocal(from + DAY + 3600e3);
    const w = from > now ? { mins: {} } : workBetween(S, from, to);
    const total = Object.values(w.mins).reduce((n, m) => n + m, 0);
    for (const [k, m] of Object.entries(w.mins)) bySubject[k] = (bySubject[k] || 0) + m;
    days.push({ key: localDateKey(from), total, future: from > now, today: localDateKey(from) === localDateKey(now) });
  }
  const last = workBetween(S, dayStartLocal(mon - 7 * DAY + 3600e3), mon);
  const lastTotal = Object.values(last.mins).reduce((n, m) => n + m, 0);
  const past = days.filter(d => !d.future);
  const graded = (S.profile?.subjects || []).filter(x => !x.core);
  return {
    goal, days, total: past.reduce((n, d) => n + d.total, 0), lastTotal,
    atGoal: past.filter(d => d.total >= goal).length, daysSoFar: past.length,
    bySubject: graded.map(x => ({ id: x.id, name: x.name, minutes: bySubject[x.id] || 0 })).sort((a, b) => b.minutes - a.minutes),
  };
}
function fmtMinutes(m) { return m >= 60 ? `${Math.floor(m / 60)}h${m % 60 ? " " + (m % 60) + "m" : ""}` : `${m}m`; }
if (typeof module !== "undefined") Object.assign(module.exports, { weekSummary, fmtMinutes });
