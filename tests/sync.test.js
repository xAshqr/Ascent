// Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const S = require("../ui/sync-logic.js");

// A pretend Supabase: same rules as supabase/schema.sql. Stores data with sorted keys, like jsonb.
function fakeServer() {
  const rows = new Map();
  let seq = 0;
  const sortKeys = v => JSON.parse(S.stable(v));
  return {
    rows,
    push(list) {
      for (const r of list) {
        const k = r.coll + "\t" + r.id, old = rows.get(k);
        if (old && !(r.mtime > old.mtime)) continue;
        rows.set(k, { coll: r.coll, id: r.id, data: r.deleted ? null : sortKeys(r.data), ord: r.ord, mtime: r.mtime, deleted: !!r.deleted, seq: ++seq });
      }
    },
    pull(since, limit) { return [...rows.values()].filter(r => r.seq > since).sort((a, b) => a.seq - b.seq).slice(0, limit).map(r => JSON.parse(JSON.stringify(r))); },
  };
}
function device(server, doc, clock) {
  const d = { doc: doc ? JSON.parse(JSON.stringify(doc)) : null, state: null, saves: 0, pushed: 0 };
  d.io = {
    getState: async () => d.state && JSON.parse(JSON.stringify(d.state)),
    setState: async s => { d.state = JSON.parse(JSON.stringify(s)); },
    loadDoc: async () => d.doc && JSON.parse(JSON.stringify(d.doc)),
    saveDoc: async x => { d.doc = JSON.parse(JSON.stringify(x)); d.saves++; },
    pull: async (since, limit) => server.pull(since, limit),
    push: async list => { d.pushed += list.length; server.push(list); },
    now: () => clock.t,
  };
  d.sync = () => S.run(d.io);
  return d;
}
const sample = () => ({
  version: 3,
  lastSync: 123,
  profile: { name: "Me", subjects: [{ id: "math", name: "Maths AA HL", topics: ["Calculus"] }], tiers: { 7: "Matterhorn" } },
  sessions: [{ id: "s1", subject: "math", score: 5, max: 10 }],
  cards: [{ id: "c1", front: "d/dx sin x", back: "cos x", due: 1 }, { id: "c2", front: "∫ 1/x", back: "ln|x|", due: 2 }],
  activity: { reviews: { "2026-12-01": 12 }, studied: { "2026-12-02": { math: 30 } } },
  revlog: [{ card: "c1", r: 3, at: 5 }, { card: "c1", r: 3, at: 5 }, { card: "c2", r: 1, at: 6 }],
  resources: [],
  practice: { attempts: [], flagged: ["q1", "q2"], points: { "math:calc": 4 }, own: [] },
});

test("splitting into records and back gives the same document", () => {
  const doc = sample();
  const back = S.unflatten(S.flatten(doc), doc);
  assert.deepStrictEqual(back, doc);
});

test("duplicate entries in a list without ids both survive", () => {
  const doc = sample();
  const recs = S.flatten(doc);
  assert.strictEqual([...recs.keys()].filter(k => k.startsWith("revlog[]")).length, 3);
});

test("three-way merge keeps changes from both sides", () => {
  const base = sample();
  const mine = sample(); mine.cards[0].back = "cos(x)"; mine.sessions.push({ id: "s2", subject: "math", score: 7, max: 10 });
  const theirs = sample(); theirs.cards.splice(1, 1); theirs.activity.reviews["2026-12-03"] = 4;
  const m = S.merge3(base, mine, theirs);
  assert.strictEqual(m.cards.length, 1);
  assert.strictEqual(m.cards[0].back, "cos(x)");
  assert.strictEqual(m.sessions.length, 2);
  assert.strictEqual(m.activity.reviews["2026-12-03"], 4);
  assert.strictEqual(m.lastSync, 123);
});

test("merge keeps the same card objects for unchanged cards", () => {
  const base = sample(), mine = sample(), theirs = sample();
  theirs.sessions.push({ id: "s9" });
  const card = mine.cards[0];
  assert.strictEqual(S.merge3(base, mine, theirs).cards[0], card);
});

test("a second device gets everything, and nothing is pushed again for no reason", async () => {
  const server = fakeServer(), clock = { t: 1000 };
  const mac = device(server, sample(), clock), phone = device(server, null, clock);
  await mac.sync();
  clock.t += 10; await phone.sync();
  const want = sample(); delete want.lastSync;
  // empty lists have no records; the app fills them in with its defaults
  delete want.resources; delete want.practice.attempts; delete want.practice.own;
  assert.deepStrictEqual(phone.doc, want);
  const before = mac.pushed + phone.pushed;
  clock.t += 10; await mac.sync(); await phone.sync();
  assert.strictEqual(mac.pushed + phone.pushed, before, "unchanged data was pushed again");
});

test("edits and deletes on different devices both arrive", async () => {
  const server = fakeServer(), clock = { t: 1000 };
  const mac = device(server, sample(), clock), pc = device(server, null, clock);
  await mac.sync(); clock.t += 10; await pc.sync();
  clock.t += 10;
  pc.doc.cards[0].due = 99;                           // reviewed on the PC
  mac.doc.cards = mac.doc.cards.filter(c => c.id !== "c2"); // deleted on the Mac
  mac.doc.activity.reviews["2026-12-03"] = 7;
  await pc.sync(); clock.t += 10; await mac.sync(); clock.t += 10; await pc.sync();
  for (const d of [mac, pc]) {
    assert.deepStrictEqual(d.doc.cards.map(c => [c.id, c.due]), [["c1", 99]]);
    assert.strictEqual(d.doc.activity.reviews["2026-12-03"], 7);
  }
});

test("the same card edited on two devices: the later edit wins everywhere", async () => {
  const server = fakeServer(), clock = { t: 1000 };
  const a = device(server, sample(), clock), b = device(server, null, clock);
  await a.sync(); clock.t += 10; await b.sync();
  a.doc.cards[0].back = "from A";
  b.doc.cards[0].back = "from B";
  clock.t = 2000; await a.sync();
  clock.t = 3000; await b.sync();
  clock.t = 4000; await a.sync();
  assert.strictEqual(a.doc.cards[0].back, "from B");
  assert.strictEqual(b.doc.cards[0].back, "from B");
});

test("first sync on a device that already has data: server wins conflicts, new things are added", async () => {
  const server = fakeServer(), clock = { t: 1000 };
  const mac = device(server, sample(), clock);
  await mac.sync();
  const old = sample(); old.cards[0].back = "old copy"; old.cards.push({ id: "c3", front: "new here", back: "x" });
  const laptop = device(server, old, clock);
  clock.t += 10; await laptop.sync(); clock.t += 10; await mac.sync();
  assert.strictEqual(laptop.doc.cards.find(c => c.id === "c1").back, "cos x");
  assert.ok(mac.doc.cards.some(c => c.id === "c3"));
});

test("an edit made while a sync is running isn't lost", async () => {
  const server = fakeServer(), clock = { t: 1000 };
  const a = device(server, sample(), clock), b = device(server, null, clock);
  await a.sync(); clock.t += 10; await b.sync();
  a.doc.cards[0].back = "remote edit"; clock.t += 10; await a.sync();
  // b's push/pull is slow: the user edits the same card in between
  const realLoad = b.io.loadDoc;
  let loads = 0;
  b.io.loadDoc = async () => { if (++loads === 2) b.doc.cards[0].back = "typed during sync"; return realLoad(); };
  clock.t += 10; await b.sync();
  assert.strictEqual(b.doc.cards[0].back, "typed during sync");
  b.io.loadDoc = realLoad;
  clock.t += 10; await b.sync(); clock.t += 10; await a.sync();
  assert.strictEqual(a.doc.cards[0].back, "typed during sync");
});

test("lots of records go up in batches and come down in pages", async () => {
  const server = fakeServer(), clock = { t: 1000 };
  const big = sample();
  big.revlog = Array.from({ length: 2500 }, (_, i) => ({ card: "c1", r: 3, at: i }));
  const a = device(server, big, clock), b = device(server, null, clock);
  await a.sync(); clock.t += 10; await b.sync();
  assert.strictEqual(b.doc.revlog.length, 2500);
  assert.strictEqual(b.doc.revlog[2499].at, 2499);
});
