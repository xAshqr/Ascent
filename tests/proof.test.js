// Plan blocks tick themselves off from real work, not a checkbox. Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const L = require("../ui/study-logic.js");
const DAY = 86400000, NOW = Date.parse("2026-11-18T18:00:00"), TODAY = Date.parse("2026-11-18T15:00:00");
const sub = (id, extra = {}) => ({ id, name: id, level: "HL", requireTeacher: false, boundaries: [20, 32, 44, 56, 68, 80], topics: [], ...extra });
const state = (extra = {}) => ({
  profile: { subjects: [sub("math"), sub("physics"), sub("french")], target: { ranked: 3, reviewDays: 5 } },
  sessions: [], cards: [], activity: { reviews: {}, studied: {} }, resources: [], revlog: [], practice: { attempts: [], blurts: [], feynman: [], own: [] }, ...extra
});
const plan = S => L.planDay(S, { events: [] }, NOW);

test("nothing done: nothing ticks", () => {
  const S = state();
  assert.deepStrictEqual(L.earnedTicks(S, plan(S), NOW), []);
});

test("a focus timer that covers two thirds of a block ticks it", () => {
  const S = state(), p = plan(S), b = p.blocks[0];
  S.activity.focus = [{ id: "f1", subject: b.subject, minutes: Math.ceil(b.minutes * 2 / 3) - 1, at: TODAY }];
  assert.deepStrictEqual(L.earnedTicks(S, p, NOW), []);
  S.activity.focus.push({ id: "f2", subject: b.subject, minutes: 1, at: TODAY });
  assert.deepStrictEqual(L.earnedTicks(S, p, NOW).map(t => t.key), [b.subject]);
});

test("yesterday's work doesn't count today", () => {
  const S = state(), p = plan(S), b = p.blocks[0];
  S.activity.focus = [{ id: "f", subject: b.subject, minutes: 120, at: TODAY - DAY }];
  assert.deepStrictEqual(L.earnedTicks(S, p, NOW), []);
});

test("questions, blurts and a logged session add up", () => {
  const S = state(), p = plan(S), b = p.blocks[0];
  // 4 questions (16 min) + 1 blurt (10 min) = 26 min
  for (let i = 0; i < 4; i++) S.practice.attempts.push({ q: `${b.subject}:t:${i}`, got: 1, of: 2, at: TODAY });
  S.practice.blurts.push({ id: "b", subject: b.subject, at: TODAY });
  const need = L.proofNeed(b.minutes);
  assert.strictEqual(L.workToday(S, NOW).mins[b.subject], 26);
  assert.strictEqual(L.earnedTicks(S, p, NOW).some(t => t.key === b.subject), 26 >= need);
  S.sessions.push({ subject: b.subject, kind: "unrated", score: 1, max: 2, at: TODAY, minutes: 20 });
  assert.ok(L.earnedTicks(S, p, NOW).some(t => t.key === b.subject));
});

test("a subject that wasn't planned still earns its tick (the gate counts any subject)", () => {
  const S = state(), p = plan(S);
  const other = ["math", "physics", "french"].find(s => !p.blocks.some(b => b.subject === s));
  S.activity.focus = [{ id: "f", subject: other, minutes: 60, at: TODAY }];
  assert.ok(L.earnedTicks(S, p, NOW).some(t => t.key === other));
});

test("flashcards tick after 20 reviews, or when nothing is left", () => {
  const cards = Array.from({ length: 40 }, (_, i) => ({ id: "c" + i, subject: "french", state: "new", created: i }));
  const S = state({ cards }), p = plan(S);
  assert.ok(p.cards.minutes > 0);
  S.revlog = Array.from({ length: 19 }, (_, i) => ({ c: "c" + i, r: 3, at: TODAY }));
  assert.ok(!L.earnedTicks(S, p, NOW).some(t => t.key === "cards"));
  S.revlog.push({ c: "c19", r: 3, at: TODAY });
  assert.ok(L.earnedTicks(S, p, NOW).some(t => t.key === "cards"));
  // a short queue: 5 reviews and nothing left
  const S2 = state({ cards: [] }); S2.revlog = Array.from({ length: 5 }, (_, i) => ({ c: "x" + i, r: 3, at: TODAY }));
  assert.ok(L.earnedTicks(S2, plan(S2), NOW).some(t => t.key === "cards"));
});

test("ticks already there aren't added again, and applyEarnedTicks writes the rest", () => {
  const S = state(), p = plan(S), b = p.blocks[0];
  S.activity.focus = [{ id: "f", subject: b.subject, minutes: 90, at: TODAY }];
  assert.ok(L.applyEarnedTicks(S, p, NOW));
  assert.ok(S.activity.studied["2026-11-18"][b.subject]);
  assert.ok(!L.applyEarnedTicks(S, p, NOW));
});

test("progress shows minutes against what's needed", () => {
  const S = state(), p = plan(S), b = p.blocks[0];
  S.activity.focus = [{ id: "f", subject: b.subject, minutes: 7, at: TODAY }];
  const g = L.blockProgress(S, p, b.subject, NOW);
  assert.strictEqual(g.got, 7);
  assert.strictEqual(g.need, L.proofNeed(b.minutes));
});
