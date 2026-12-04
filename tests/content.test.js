// The built-in study content lines up with the syllabus. Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const { SYLLABUS } = require("../ui/syllabus.js");
const { KEY_POINTS, QUESTIONS } = require("../ui/practice-bank.js");
const { STARTER_DECKS } = require("../ui/starter-decks.js");

const topicsOf = s => SYLLABUS[s].topics.map(t => t.name);

test("every key-point topic is a real syllabus topic, with 3+ points that each have words to match", () => {
  for (const [s, topics] of Object.entries(KEY_POINTS)) {
    assert.ok(SYLLABUS[s], "unknown subject " + s);
    for (const [t, pts] of Object.entries(topics)) {
      assert.ok(topicsOf(s).includes(t), `${s}: "${t}" isn't in syllabus.js`);
      assert.ok(pts.length >= 3, `${s} / ${t}: only ${pts.length} points`);
      for (const [cue, point, words] of pts) assert.ok(cue && point && words.length, `${s} / ${t}: "${cue}" is incomplete`);
    }
  }
});

test("Geography has key points for every topic", () => {
  for (const t of topicsOf("geo")) assert.ok(KEY_POINTS.geo[t], "missing: " + t);
});

test("questions use real syllabus topics", () => {
  for (const [s, t] of QUESTIONS) assert.ok(topicsOf(s).includes(t), `${s}: "${t}"`);
});

test("starter decks: three parts per line, real topics, no duplicate fronts", () => {
  for (const [s, d] of Object.entries(STARTER_DECKS)) {
    const lines = d.lines.trim().split("\n"), fronts = new Set();
    assert.ok(lines.length >= 50);
    for (const l of lines) {
      const parts = l.split("|").map(x => x.trim());
      assert.strictEqual(parts.length, 3, l);
      assert.ok(topicsOf(s).includes(parts[2]), `${s}: "${parts[2]}"`);
      assert.ok(!fronts.has(parts[0]), "duplicate: " + parts[0]);
      fronts.add(parts[0]);
    }
  }
});
