// IA/EE/TOK milestones and the weekly check-in. Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const L = require("../ui/study-logic.js");
const DAY = 86400000, NOW = Date.parse("2026-12-02T18:00:00"); // a Wednesday
const sub = (id, extra = {}) => ({ id, name: id, level: "HL", requireTeacher: false, boundaries: [20, 32, 44, 56, 68, 80], topics: [], ...extra });
const state = (extra = {}) => ({
  profile: { subjects: [sub("math"), sub("physics"), sub("french"), sub("ee", { core: true })], target: { ranked: 3, reviewDays: 5 }, plan: { minutes: 90, subjects: 2 } },
  sessions: [], cards: [], activity: { reviews: {}, studied: {} }, resources: [], revlog: [], practice: { attempts: [], blurts: [], feynman: [], own: [] }, ...extra
});

test("a new project spreads its steps evenly up to the final deadline", () => {
  const p = L.newProject("ia", "physics", "Physics IA", NOW + 50 * DAY, NOW);
  assert.strictEqual(p.steps.length, 5);
  const dues = p.steps.map(s => s.due);
  for (let i = 1; i < dues.length; i++) assert.ok(dues[i] > dues[i - 1]);
  assert.strictEqual(new Date(dues[4]).toDateString(), new Date(NOW + 50 * DAY).toDateString());
  assert.ok(Math.abs((dues[0] - NOW) / DAY - 10) <= 1);
});

test("the next undone step shows up when it's within a week, and done steps don't", () => {
  const p = L.newProject("tokEssay", "", "TOK essay", NOW + 12 * DAY, NOW); // steps every 3 days
  const S = state({ projects: [p] });
  let m = L.projectSteps(S, NOW, 7);
  assert.strictEqual(m.length, 1);
  assert.strictEqual(m[0].step.name, "Prescribed title chosen");
  p.steps[0].done = NOW;
  m = L.projectSteps(S, NOW, 7);
  assert.strictEqual(m[0].step.name, "Plan, claims and examples");
  p.steps.forEach(s => { s.done = NOW; });
  assert.strictEqual(L.projectSteps(S, NOW, 7).length, 0);
});

test("a step due soon is in Due soon, and pulls its subject into today's plan", () => {
  const p = L.newProject("ia", "french", "French written task", NOW + 10 * DAY, NOW); // first step in 2 days
  const S = state({ projects: [p] });
  const t = L.lobbyTasks(S, { events: [] }, NOW);
  assert.strictEqual(t[0].kind, "milestone");
  assert.match(t[0].title, /French written task/);
  const plan = L.planDay(S, { events: [] }, NOW);
  const b = plan.blocks.find(x => x.subject === "french");
  assert.ok(b, "french is planned");
  assert.match(b.focus, /French written task/);
});

test("a late step counts as late", () => {
  const p = L.newProject("ia", "math", "Math IA", NOW + 10 * DAY, NOW - 20 * DAY);
  const m = L.projectSteps(state({ projects: [p] }), NOW, 7);
  assert.ok(m[0].days < 0);
  assert.match(L.lobbyTasks(state({ projects: [p] }), { events: [] }, NOW)[0].detail, /late/);
});

test("weekly check-in: minutes per day and subject, days at goal, last week", () => {
  const mon = L.weekStart(NOW);
  const S = state();
  S.activity.focus = [
    { id: "a", subject: "math", minutes: 95, at: mon + 17 * 3600e3 },          // Monday: goal hit
    { id: "b", subject: "physics", minutes: 40, at: mon + DAY + 17 * 3600e3 },  // Tuesday: not
    { id: "c", subject: "physics", minutes: 30, at: mon - 3 * DAY },            // last week
  ];
  const w = L.weekSummary(S, NOW);
  assert.strictEqual(w.days.length, 7);
  assert.strictEqual(w.days[0].total, 95);
  assert.strictEqual(w.days[1].total, 40);
  assert.strictEqual(w.total, 135);
  assert.strictEqual(w.atGoal, 1);
  assert.strictEqual(w.daysSoFar, 3); // Monday to Wednesday
  assert.strictEqual(w.lastTotal, 30);
  assert.deepStrictEqual(w.bySubject.map(x => [x.id, x.minutes]), [["math", 95], ["physics", 40], ["french", 0]]);
  assert.ok(w.days[4].future);
});

test("minutes read as hours and minutes", () => {
  assert.strictEqual(L.fmtMinutes(45), "45m");
  assert.strictEqual(L.fmtMinutes(60), "1h");
  assert.strictEqual(L.fmtMinutes(135), "2h 15m");
});
