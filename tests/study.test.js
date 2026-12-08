// Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const L = require("../ui/study-logic.js");
const DAY = 86400000, NOW = Date.parse("2026-11-18T12:00:00");
const B = [20, 32, 44, 56, 68, 80];
const sub = (id, extra = {}) => ({ id, name: id, level: "HL", requireTeacher: false, boundaries: B, topics: [], ...extra });
const ses = (subject, score, daysAgo, extra = {}) => ({ subject, kind: "ranked", score, max: 100, markedBy: "self", at: NOW - daysAgo * DAY, topics: [], ...extra });

test("a subject needs two ranked sessions before it gets a grade", () => {
  assert.ok(L.subjectRank(sub("math"), [ses("math", 90, 1)], NOW).placement);
  const r = L.subjectRank(sub("math"), [ses("math", 90, 1), ses("math", 70, 3)], NOW);
  assert.ok(!r.placement); assert.strictEqual(r.grade, 7);
});

test("grade boundaries are respected", () => {
  assert.strictEqual(L.gradeFromPct(55, B), 4);
  assert.strictEqual(L.gradeFromPct(56, B), 5);
  assert.strictEqual(L.gradeFromPct(10, B), 1);
});

test("recent sessions count more than old ones", () => {
  const r = L.subjectRank(sub("p"), [ses("p", 90, 1), ses("p", 40, 50)], NOW);
  assert.ok(r.rating > 65, "rating " + r.rating);
});

test("sessions older than 8 weeks and unrated ones don't count", () => {
  assert.ok(L.subjectRank(sub("p"), [ses("p", 90, 60), ses("p", 90, 70)], NOW).placement);
  assert.ok(L.subjectRank(sub("p"), [ses("p", 90, 1, { kind: "unrated" }), ses("p", 90, 2, { kind: "unrated" })], NOW).placement);
});

test("teacher-only subjects ignore self-marked work", () => {
  const eng = sub("eng", { requireTeacher: true });
  assert.ok(L.subjectRank(eng, [ses("eng", 90, 1), ses("eng", 90, 2)], NOW).placement);
  assert.ok(!L.subjectRank(eng, [ses("eng", 90, 1, { markedBy: "teacher" }), ses("eng", 90, 2, { markedBy: "teacher" })], NOW).placement);
});

test("core points: TOK and EE grades", () => {
  assert.strictEqual(L.corePoints("A", "A").points, 3);
  assert.strictEqual(L.corePoints("B", "C").points, 1);
  assert.ok(L.corePoints("E", "A").failing);
  assert.strictEqual(L.corePoints("", "A"), null);
});

test("TOK, EE and CAS sections don't count as subjects in the projected total", () => {
  const profile = { subjects: [sub("math"), sub("tok", { core: true }), sub("cas", { core: true })], core: { tok: "A", ee: "B" } };
  const p = L.projectedTotal(profile, [ses("math", 90, 1), ses("math", 90, 2)], NOW);
  assert.strictEqual(p.subjects, 1);
  assert.strictEqual(p.total, 7 + 3);
});

test("today's tasks: a deadline in the next 48 hours comes first, at most 3 tasks", () => {
  const S = { profile: { subjects: [sub("math"), sub("physics")], target: { ranked: 3, reviewDays: 5 } }, sessions: [], cards: [{ id: "c", state: "new", subject: "math" }],
    activity: { reviews: {} }, resources: [] };
  const cal = { events: [{ uid: "a", title: "Lab report", utc_ms: Date.now() + 20 * 3600e3, url: "https://x" }], done: [] };
  const t = L.lobbyTasks(S, cal, Date.now());
  assert.strictEqual(t[0].kind, "deadline");
  assert.ok(t.length <= 3);
  assert.ok(t.some(x => x.kind === "review"));
});

test("weekly progress counts ranked sessions since Monday", () => {
  const monday = L.weekStart(NOW);
  const w = L.weekProgress({ target: { ranked: 2, reviewDays: 1 } }, [ses("m", 50, 0), { ...ses("m", 50, 0), at: monday - DAY }], { reviews: { [L.localDateKey(NOW)]: 1 } }, NOW);
  assert.strictEqual(w.rankedDone, 1);
  assert.strictEqual(w.reviewDays, 1);
});

// ---------- today's plan ----------
const { sortResource } = require("../ui/syllabus.js");
const planState = (extra = {}) => ({
  profile: { subjects: [sub("math", { name: "Math AI" }), sub("physics", { name: "Physics" }), sub("french", { name: "French ab initio" }), sub("tok", { name: "TOK", core: true })], target: { ranked: 3, reviewDays: 5 } },
  sessions: [], cards: [], activity: { reviews: {}, studied: {} }, resources: [], revlog: [], ...extra
});

test("plan: 90 minutes, two subjects, flashcards first when cards are due", () => {
  const S = planState({ cards: Array.from({ length: 30 }, (_, i) => ({ id: "c" + i, subject: "french", state: "new", created: i })) });
  const p = L.planDay(S, { events: [] }, NOW);
  assert.strictEqual(p.blocks.length, 2);
  assert.ok(p.cards.minutes >= 10 && p.cards.minutes <= 20);
  assert.ok(Math.abs(p.minutes - 90) <= 10, "total " + p.minutes);
  assert.ok(!p.blocks.some(b => b.subject === "tok"), "core sections aren't planned");
});

test("plan: a test in two days puts that subject first", () => {
  const S = planState();
  const cal = { events: [{ uid: "t", title: "Physics HL: Unit test kinematics", utc_ms: NOW + 2 * DAY }] };
  const p = L.planDay(S, cal, NOW);
  assert.strictEqual(p.blocks[0].subject, "physics");
  assert.match(p.blocks[0].reasons.join(" "), /test in 2 days/);
});

test("plan: subjects you haven't touched for longest come up (spacing)", () => {
  const S = planState({ sessions: [ses("math", 70, 1), ses("math", 70, 2), ses("physics", 70, 1), ses("physics", 70, 2), ses("french", 70, 9), ses("french", 70, 10)] });
  const p = L.planDay(S, { events: [] }, NOW, { subjects: 1 });
  assert.strictEqual(p.blocks[0].subject, "french");
});

test("plan: yesterday's subjects rotate out unless a test is close (interleaving)", () => {
  const studied = { [L.localDateKey(NOW - DAY)]: { math: 40, physics: 40 } };
  const S = planState({ activity: { reviews: {}, studied }, sessions: ["math", "physics", "french"].flatMap(s => [ses(s, 70, 1), ses(s, 70, 2)]) });
  const p = L.planDay(S, { events: [] }, NOW);
  assert.ok(p.blocks.some(b => b.subject === "french"));
});

test("plan: ticking a block off doesn't reshuffle today's plan (the gate relies on this)", () => {
  const S = planState({ sessions: ["math", "physics", "french"].flatMap(s => [ses(s, 70, 3), ses(s, 70, 4)]) });
  const before = L.planDay(S, { events: [] }, NOW).blocks.map(b => b.subject);
  S.activity.studied = { [L.localDateKey(NOW)]: { [before[0]]: 45 } };
  S.sessions.push({ ...ses(before[0], 80, 0), at: NOW - 3600e3 });
  const after = L.planDay(S, { events: [] }, NOW);
  assert.deepStrictEqual(after.blocks.map(b => b.subject), before);
  assert.ok(after.blocks[0].done);
});

test("summative or formative: from the wording", () => {
  assert.strictEqual(L.testKind({ title: "Physics: Unit test kinematics" }), "summative");
  assert.strictEqual(L.testKind({ title: "Vocab quiz" }), "formative");
  assert.strictEqual(L.testKind({ title: "Test 3", description: "Formative assessment" }), "formative");
  assert.strictEqual(L.testKind({ title: "Quiz (summative)" }), "summative");
});

test("plan: summative is required, formative recommended; both fit around each other", () => {
  const S = planState();
  const cal = { events: [
    { uid: "f", title: "French ab initio: vocab quiz", utc_ms: NOW + 1 * DAY },
    { uid: "s", title: "Math AI: Summative test calculus", utc_ms: NOW + 4 * DAY }] };
  const p = L.planDay(S, cal, NOW);
  const fr = p.blocks.find(b => b.subject === "french");
  assert.ok(fr && fr.need === "recommended", JSON.stringify(p.blocks.map(b => [b.subject, b.need])));
  // the quiz is tomorrow, so it has today; the summative gets 3 sessions on the days after
  assert.deepStrictEqual(p.week.slice(1, 4).map(d => d.map(x => x.subject)), [["math"], ["math"], ["math"]]);
  const day1 = L.planDay(S, cal, NOW + DAY).blocks.find(b => b.subject === "math");
  assert.strictEqual(day1.need, "required");
});

test("plan: two tests next week still leave a slot for another subject", () => {
  const S = planState({ sessions: ["math", "physics", "french"].flatMap(s => [ses(s, 70, 1), ses(s, 70, 2)]) });
  const cal = { events: [
    { uid: "m", title: "Math AI: Summative test calculus", utc_ms: NOW + 5 * DAY },
    { uid: "p", title: "Physics HL: Unit test kinematics", utc_ms: NOW + 4 * DAY }] };
  const p = L.planDay(S, cal, NOW);
  assert.deepStrictEqual(p.blocks.map(b => b.subject), ["physics", "french"]);
  // a few days later physics is done; math takes the test slot
  const later = L.planDay(S, { events: [cal.events[0]] }, NOW + 2 * DAY);
  assert.ok(later.blocks.some(b => b.subject === "math"));
  assert.ok(later.blocks.some(b => b.subject !== "math"));
});

test("plan: right before two tests, both get a slot", () => {
  const S = planState({ sessions: ["math", "physics", "french"].flatMap(s => [ses(s, 70, 1), ses(s, 70, 2)]) });
  const cal = { events: [
    { uid: "m", title: "Math AI: Summative test calculus", utc_ms: NOW + 2 * DAY },
    { uid: "p", title: "Physics HL: Unit test kinematics", utc_ms: NOW + 4 * DAY }] };
  assert.deepStrictEqual(L.planDay(S, cal, NOW).blocks.map(b => b.subject).sort(), ["french", "math"]);
  const tomorrowBoth = { events: [cal.events[0], { ...cal.events[1], utc_ms: NOW + 1 * DAY }] };
  assert.deepStrictEqual(L.planDay(S, tomorrowBoth, NOW).blocks.map(b => b.subject).sort(), ["math", "physics"]);
});

test("plan: a subject left for weeks catches up with one studied last week", () => {
  const S = planState({ sessions: [ses("math", 70, 6), ses("physics", 70, 6), ses("french", 70, 16)] });
  assert.strictEqual(L.planDay(S, { events: [] }, NOW, { subjects: 1 }).blocks[0].subject, "french");
});

test("in Math, quizzes are summative; elsewhere formative", () => {
  assert.strictEqual(L.testKind({ title: "Calculus quiz" }, "math"), "summative");
  assert.strictEqual(L.testKind({ title: "Vocab quiz" }, "french"), "formative");
  assert.strictEqual(L.testKind({ title: "Calculus quiz (formative)" }, "math"), "formative");
});

test("calendar items open their task", () => {
  assert.strictEqual(L.eventLink({ url: "https://school.managebac.com/student/tasks/1" }, {}), "https://school.managebac.com/student/tasks/1");
  assert.strictEqual(L.eventLink({ description: "See https://classroom.google.com/c/x/a/y/details for info" }, {}), "https://classroom.google.com/c/x/a/y/details");
  assert.strictEqual(L.eventLink({}, { url: "webcal://school.managebac.com/student/events/feed.ics?t=1" }), "https://school.managebac.com/student");
  assert.strictEqual(L.eventLink({}, { url: "https://script.google.com/macros/s/x/exec?token=y" }), "https://classroom.google.com/a/not-turned-in/all");
});

test("tests announced in a task's description count; passing mentions don't", () => {
  assert.ok(L.isTestEvent({ title: "Unit 2 revision", description: "There will be a summative test on population next week." }));
  assert.ok(L.isTestEvent({ title: "Case studies", description: "Test on 25/11 covering migration." }));
  assert.ok(L.isTestEvent({ title: "Homework", description: "Formative assessment: short answers on climate." }));
  assert.ok(L.isTestEvent({ title: "Population quiz" }));
  assert.ok(!L.isTestEvent({ title: "Worksheet 4", description: "This worksheet will help you understand the test material later." }));
  assert.ok(!L.isTestEvent({ title: "Read chapter 3", description: "Answer questions 1-5." }));
});

test("the test's own date in the description wins over the homework due date", () => {
  const around = Date.parse("2026-11-19T12:00:00");
  const d = new Date(L.testDateFrom("Revision sheet. Test on 25/11 covering migration.", around));
  assert.deepStrictEqual([d.getDate(), d.getMonth()], [25, 10]);
  const e = new Date(L.testDateFrom("Summative test: 3 December", around));
  assert.deepStrictEqual([e.getDate(), e.getMonth()], [3, 11]);
  const j = new Date(L.testDateFrom("quiz Jan 8", Date.parse("2026-12-15T12:00")));
  assert.deepStrictEqual([j.getFullYear(), j.getMonth(), j.getDate()], [2027, 0, 8]);
  assert.strictEqual(L.testDateFrom("Answer questions 1-5 by Friday", around), null);
});

test("plan: a Geography test hidden in a task description is picked up", () => {
  const S = planState({ profile: { ...planState().profile, subjects: [...planState().profile.subjects, sub("geo", { name: "Geography" })] } });
  const now = Date.parse("2026-11-19T12:00:00");
  const cal = { events: [{ uid: "g", title: "Geo Diploma SL Class 2026-27 Mr Reid: Unit 2 revision", description: "There will be a summative test on 23/11 on population.", utc_ms: now + 10 * DAY }] };
  const p = L.planDay(S, cal, now);
  const geo = p.blocks.find(b => b.subject === "geo");
  assert.ok(geo, JSON.stringify(p.blocks.map(b => b.subject)));
  assert.strictEqual(geo.need, "required");
  assert.match(geo.reasons.join(" "), /summative test in 4 days/);
});

test("plan: practice counts as studying, and weak topics steer the block", () => {
  const recent = { attempts: [{ q: "math:calculus:1", got: 0, of: 4, at: NOW - 3600e3 }, { q: "math:calculus:2", got: 1, of: 4, at: NOW - 3600e3 }], blurts: [], feynman: [], own: [], confidence: {} };
  const S = planState({ practice: recent });
  S.profile.subjects[0].topics = ["Number and algebra", "Calculus"];
  assert.ok(NOW - L.lastStudied(S, S.profile.subjects[0]) < 2 * 3600e3, "questions today count as studying math");
  const w = L.weakTopics(S, S.profile.subjects[0]);
  assert.strictEqual(w[0].topic, "Calculus"); assert.match(w[0].why, /13%/);
  S.practice.confidence["math|Number and algebra"] = 2;
  assert.strictEqual(L.weakTopics(S, S.profile.subjects[0]).length, 2);
  const p = L.planDay(S, { events: [] }, NOW, { subjects: 3 });
  const m = p.blocks.find(b => b.subject === "math");
  assert.deepStrictEqual(m.action, { mode: "questions", topic: "Calculus" });
  assert.strictEqual(L.planLink(m), "study.html#practice/math/questions/Calculus");
});

test("plan: a test sends you to its test prep", () => {
  const p = L.planDay(planState(), { events: [{ uid: "t", title: "Physics HL: Unit test kinematics", utc_ms: NOW + 2 * DAY }] }, NOW);
  assert.strictEqual(p.blocks[0].action.mode, "prep"); assert.strictEqual(p.blocks[0].action.topic, "t");
});

test("underscore titles like y12_AIHL_Quiz_KN are tests, and a Math quiz counts", () => {
  const e = { title: "y12_AIHL_Quiz_KN" };
  assert.ok(L.isTestEvent(e)); assert.strictEqual(L.testKind(e, "math"), "summative");
});

// ---------- test weeks: planned backwards from the tests ----------
const FRI = Date.parse("2026-12-04T16:00:00");
const weekState = () => planState({ profile: { subjects: [sub("math", { name: "Math AI" }), sub("physics", { name: "Physics" }), sub("cs", { name: "Computer Science" }), sub("geo", { name: "Geography" }), sub("french", { name: "French ab initio" })], target: {} } });
const weekCal = { events: [
  { uid: "p", title: "Physics HL: Unit test", utc_ms: Date.parse("2026-12-07T09:00:00") },
  { uid: "m", title: "Math AI HL: Quiz", utc_ms: Date.parse("2026-12-07T11:00:00") },
  { uid: "c", title: "Computer Science HL: Topic test", utc_ms: Date.parse("2026-12-09T10:00:00") }] };
function runWeek(S, cal, start, days) {
  const out = [];
  for (let i = 0; i < days; i++) {
    const now = start + i * DAY, p = L.planDay(S, cal, now);
    out.push(p);
    S.activity.studied[L.localDateKey(now)] = Object.fromEntries(p.blocks.map(b => [b.subject, b.minutes]));
  }
  return out;
}

test("week: two tests Monday and one Wednesday each get spaced sessions, earliest first", () => {
  const plans = runWeek(weekState(), weekCal, FRI, 5);
  const subs = plans.map(p => p.blocks.map(b => b.subject).sort());
  // Fri-Sun: both Monday tests every day (they can't fit otherwise); Mon-Tue: CS plus a free subject
  assert.deepStrictEqual(subs.slice(0, 3), [["math", "physics"], ["math", "physics"], ["math", "physics"]]);
  for (const p of plans.slice(3)) {
    assert.ok(p.blocks.some(b => b.subject === "cs"));
    assert.ok(p.blocks.some(b => !["cs", "math", "physics"].includes(b.subject)), "a free subject comes back");
  }
});

test("week: a test with room starts early and leaves a free slot every day", () => {
  const S = weekState();
  const cal = { events: [weekCal.events[2]] }; // only the Wednesday test
  const plans = runWeek(S, cal, Date.parse("2026-12-03T16:00:00"), 6);
  const csDays = plans.map((p, i) => p.blocks.some(b => b.subject === "cs") ? i : -1).filter(i => i >= 0);
  assert.strictEqual(csDays.length, 3);
  assert.ok(csDays[0] <= 2, "starts well before the test: " + csDays);
  assert.strictEqual(csDays[2], 5, "the day before the test");
  for (const p of plans) assert.ok(p.blocks.some(b => b.subject !== "cs"));
});

test("week: work already done in the run-up counts", () => {
  const S = weekState();
  const sched = () => { const s = L.testSchedule(S, L.upcomingTests(weekCal, S.profile.subjects, FRI), FRI, 2);
    return Object.entries(s.byDay).flatMap(([d, xs]) => xs.filter(x => x.test.subject === "cs").map(x => [+d, x.n, x.of])); };
  // studying CS 3 and 4 days before the test is more than 6 days out: doesn't count yet
  // studying it yesterday (6 days before) does: two sessions left, numbered 2 and 3
  S.activity.studied[L.localDateKey(FRI - DAY)] = { cs: 45 };
  const left = sched();
  assert.strictEqual(left.length, 2, JSON.stringify(left));
  assert.deepStrictEqual(left.map(x => x[1]), [2, 3]);
  assert.strictEqual(left[1][0], 4, "the day before the test");
});

test("week: a subject with test sessions coming up doesn't also take the free slot", () => {
  const S = weekState();
  const p = L.planDay(S, { events: [weekCal.events[2]] }, FRI); // CS test in 5 days
  assert.ok(p.blocks.filter(b => b.subject === "cs").length <= 1);
  const free = p.blocks.find(b => !b.need);
  assert.ok(free && free.subject !== "cs");
});

test("week: a test's blocks go from finding gaps, to recall, to a mock the day before", () => {
  const plans = runWeek(weekState(), weekCal, FRI, 3);
  const focus = plans.map(p => p.blocks.find(b => b.subject === "physics").focus);
  assert.match(focus[0], /^Find the gaps/);
  assert.match(focus[1], /^Recall/);
  assert.match(focus[2], /^Timed mock/);
});

test("week: a heavy day before tests offers 30 more minutes, only if you take it", () => {
  const S = weekState();
  const sun = FRI + 2 * DAY, p = L.planDay(S, weekCal, sun);
  assert.deepStrictEqual(p.boost, { minutes: 30, on: false });
  assert.strictEqual(p.minutes, 90);
  S.activity.boost = { [L.localDateKey(sun)]: true };
  const q = L.planDay(S, weekCal, sun);
  assert.strictEqual(q.minutes, 120);
  assert.deepStrictEqual(q.blocks.map(b => b.minutes), [60, 60]);
  assert.strictEqual(L.planDay(S, { events: [] }, sun).boost, null, "no offer on a normal day");
});

test("week: a test you added by hand is planned like a calendar one", () => {
  const S = weekState();
  S.practice = { customTests: [{ uid: "own:1", title: "Vocab test: la famille", subject: "french", at: Date.parse("2026-12-08T09:00:00"), kind: "summative" }] };
  const plans = runWeek(S, { events: [] }, FRI, 4);
  const fr = plans.map(p => p.blocks.find(b => b.subject === "french"));
  assert.ok(fr.filter(Boolean).length === 3, JSON.stringify(plans.map(p => p.blocks.map(b => b.subject))));
  assert.strictEqual(fr[3].need, "required");
  assert.match(fr[3].focus, /^Timed mock for "Vocab test: la famille"/);
  assert.deepStrictEqual(fr[3].action, { mode: "prep", topic: "own:1" });
  // also in the calendar for the same day: still one test, not two
  const both = L.planDay(weekState(), { events: [{ uid: "c", title: "French ab initio: Vocab test", utc_ms: Date.parse("2026-12-08T10:00:00") }] }, FRI);
  const S2 = weekState(); S2.practice = S.practice;
  const dup = L.planDay(S2, { events: [{ uid: "c", title: "French ab initio: Vocab test", utc_ms: Date.parse("2026-12-08T10:00:00") }] }, FRI);
  assert.deepStrictEqual(dup.week.flat().length, both.week.flat().length);
});

test("test day: a test stops being planned 2 hours before it starts, or after school if it has no time", () => {
  const S = weekState(), mon = d => Date.parse("2026-12-07T" + d);
  const timed = { events: [{ uid: "p", title: "Physics HL: Unit test", utc_ms: mon("13:00:00") }] };
  assert.ok(L.planDay(S, timed, mon("10:30:00")).blocks.some(b => b.subject === "physics" && b.need), "still on 2.5 h before");
  assert.ok(!L.planDay(S, timed, mon("11:30:00")).blocks.some(b => b.subject === "physics" && b.need), "gone 1.5 h before");
  // all-day (ManageBac date only): until school ends, then gone
  const allDay = { events: [{ uid: "a", title: "Physics HL: Unit test", date: "2026-12-07" }] };
  assert.ok(L.planDay(S, allDay, mon("07:30:00")).blocks.some(b => b.subject === "physics" && b.need));
  assert.ok(!L.planDay(S, allDay, mon("16:00:00")).blocks.some(b => b.subject === "physics" && b.need));
  // a due time of 23:59 is the same as no time
  const late = { events: [{ uid: "l", title: "Physics HL: Unit test", utc_ms: mon("23:59:00") }] };
  assert.ok(!L.planDay(S, late, mon("16:00:00")).blocks.some(b => b.subject === "physics" && b.need));
  // your own school end time
  S.profile.plan = { schoolEnd: "17:00" };
  assert.ok(L.planDay(S, allDay, mon("16:00:00")).blocks.some(b => b.subject === "physics" && b.need));
  // a hand-added test has no time either
  const S2 = weekState(); S2.practice = { customTests: [{ uid: "own:1", title: "Vocab test", subject: "french", at: mon("09:00:00"), kind: "summative" }] };
  assert.ok(L.planDay(S2, { events: [] }, mon("08:00:00")).blocks.some(b => b.subject === "french" && b.need));
  assert.ok(!L.planDay(S2, { events: [] }, mon("16:00:00")).blocks.some(b => b.subject === "french" && b.need));
});

test("test day: if you already studied for it today, the block stays (so the work still counts)", () => {
  const S = weekState(), now = Date.parse("2026-12-07T12:00:00");
  S.activity.studied[L.localDateKey(now)] = { physics: 30 };
  const timed = { events: [{ uid: "p", title: "Physics HL: Unit test", utc_ms: Date.parse("2026-12-07T13:00:00") }] };
  const b = L.planDay(S, timed, now).blocks.find(x => x.subject === "physics");
  assert.ok(b && b.done && b.need === "required");
});

test("mistakes due for a redo, per subject, feed Today's plan", () => {
  const L = require("../ui/study-logic.js");
  const day = 86400000, now = 20 * day;
  const S = { practice: { flagged: ["physics:x:3"], own: [{ id: "own:9", subject: "physics" }], attempts: [
    { q: "physics:x:1", got: 1, of: 3, at: now - 2 * day }, { q: "physics:x:2", got: 0, of: 2, at: now - 2 * day }, { q: "physics:x:2", got: 2, of: 2, at: now - day },
    { q: "physics:x:3", got: 0, of: 2, at: now - 2 * day }, { q: "own:9", got: 0, of: 4, at: now - 2 * day }, { q: "math:y:1", got: 0, of: 2, at: now - 2 * day }, { q: "physics:x:4", got: 0, of: 2, at: now - 3600e3 }] } };
  assert.strictEqual(L.mistakesDue(S, "physics", now), 2);
  assert.strictEqual(L.mistakesDue(S, "math", now), 1);
  assert.strictEqual(L.planLink({ subject: "physics", action: { mode: "mistakes" } }), "study.html#practice/physics/mistakes");
});
