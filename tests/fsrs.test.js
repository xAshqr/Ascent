// Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const F = require("../ui/fsrs.js");
const MIN = 60000, DAY = 86400000;
const labels = (c, now) => Object.values(F.preview(c, now)).map(o => o.label);

test("a new card offers Anki's default steps", () => {
  assert.deepStrictEqual(labels({ state: "new" }, Date.parse("2026-11-18T18:00")), ["1m", "6m", "10m", "16d"]);
});

test("Good, Good graduates a new card to a few days", () => {
  let now = Date.parse("2026-11-18T18:00"), c = { state: "new" };
  c = F.rate(c, 3, now, 0.9, () => 0.5, true).card;
  assert.strictEqual(c.state, "learning");
  const r = F.rate(c, 3, now + 10 * MIN, 0.9, () => 0.5, true);
  assert.strictEqual(r.card.state, "review");
  assert.ok(r.ivlDays >= 3 && r.ivlDays <= 5, "first interval " + r.ivlDays);
});

test("intervals grow when you keep remembering, and buttons stay in order", () => {
  let now = Date.parse("2026-11-18T18:00"), c = { state: "new" }, last = 0;
  c = F.rate(c, 4, now, 0.9, () => 0.5, true).card;
  for (let i = 0; i < 5; i++) {
    now = c.due + 3600e3;
    const p = F.preview(c, now);
    assert.ok(p.hard.ivlDays <= p.good.ivlDays && p.good.ivlDays < p.easy.ivlDays, JSON.stringify([p.hard.ivlDays, p.good.ivlDays, p.easy.ivlDays]));
    const r = F.rate(c, 3, now, 0.9, () => 0.5, true);
    assert.ok(r.ivlDays > last, "interval grows");
    last = r.ivlDays; c = r.card;
  }
});

test("forgetting a review card sends it to relearning and counts a lapse", () => {
  const now = Date.parse("2026-11-18T18:00");
  const c = { state: "review", stability: 20, difficulty: 5, last: now - 20 * DAY, due: now };
  const r = F.rate(c, 1, now, 0.9);
  assert.strictEqual(r.card.state, "relearning");
  assert.strictEqual(r.card.lapses, 1);
  assert.ok(r.card.stability < 20);
});

test("eight lapses suspend a card as a leech", () => {
  const now = Date.now();
  const r = F.rate({ state: "review", stability: 2, difficulty: 9, last: now - 2 * DAY, lapses: 7 }, 1, now);
  assert.ok(r.card.suspended && r.card.leech);
});

test("higher retention target means shorter intervals", () => {
  assert.ok(F.intervalFor(10, 0.95) < F.intervalFor(10, 0.9));
  assert.ok(Math.abs(F.intervalFor(10, 0.9) - 10) < 0.01, "at 90%, interval equals stability");
});

test("old scheduler cards keep their progress", () => {
  const c = F.migrateCard({ ease: 2.5, interval: 12, reps: 4, due: Date.now() + 3 * DAY }, Date.now());
  assert.strictEqual(c.state, "review"); assert.strictEqual(c.stability, 12);
});

test("queue order: learning, then reviews, then new up to the limit", () => {
  const now = Date.now();
  const q = F.reviewQueue([{ id: "n1", state: "new", created: 1 }, { id: "n2", state: "new", created: 2 },
    { id: "r", state: "review", due: now - DAY }, { id: "l", state: "learning", due: now - 1 }, { id: "later", state: "review", due: now + 5 * DAY }], now, null, 1);
  assert.deepStrictEqual(q.map(c => c.id), ["l", "r", "n1"]);
});
