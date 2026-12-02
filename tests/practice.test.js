// Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
const { QUESTIONS, KEY_POINTS } = require("../ui/practice-bank.js");
const P = require("../ui/practice-logic.js");
const { SYLLABUS } = require("../ui/syllabus.js");

const QS = P.practiceQuestions(QUESTIONS, []);

test("every bank question is well formed and tagged with a real syllabus topic", () => {
  const ids = new Set();
  for (const q of QS) {
    assert.ok(SYLLABUS[q.subject], "unknown subject " + q.subject);
    assert.ok(SYLLABUS[q.subject].topics.some(t => t.name === q.topic), `${q.id}: "${q.topic}" isn't a syllabus topic`);
    assert.ok(q.text.length > 20 && q.command, q.id);
    assert.ok(q.marks >= 1 && q.points.every(p => /^[MAR]1 /.test(p)), q.id + ": every mark point starts with M1, A1 or R1");
    assert.ok(!ids.has(q.id), "duplicate id " + q.id); ids.add(q.id);
  }
  assert.ok(QS.length >= 90, "bank has " + QS.length);
});

test("key points use real syllabus topics and have words to match", () => {
  for (const [subject, topics] of Object.entries(KEY_POINTS)) for (const [topic, points] of Object.entries(topics)) {
    assert.ok(SYLLABUS[subject].topics.some(t => t.name === topic), `${subject}: "${topic}"`);
    for (const p of points) assert.ok(p.length === 3 && p[0] && p[1] && p[2].length, `${topic}: ${p[0]}`);
  }
});

test("ids stay put: the first kinematics question is physics:a-1-kinematics:1", () => {
  assert.strictEqual(QS.find(q => q.topic === "A.1 Kinematics").id, "physics:a-1-kinematics:1");
});

test("next question: untried first, then the weakest", () => {
  const pool = QS.filter(q => q.topic === "A.1 Kinematics");
  const all = pool.map((q, i) => ({ q: q.id, got: i === 2 ? 1 : q.marks, of: q.marks, at: 1000 + i }));
  assert.strictEqual(P.nextQuestion(QS, all.slice(1), { subject: "physics", topic: "A.1 Kinematics" }).id, pool[0].id);
  assert.strictEqual(P.nextQuestion(QS, all, { subject: "physics", topic: "A.1 Kinematics" }).id, pool[2].id);
  assert.notStrictEqual(P.nextQuestion(QS, all, { subject: "physics", topic: "A.1 Kinematics", skip: [pool[2].id] }).id, pool[2].id);
  assert.strictEqual(P.nextQuestion(QS, [], { subject: "physics", topic: "A.1 Kinematics", flagged: pool.map(q => q.id) }), null);
});

test("mastery uses your latest attempt per question", () => {
  const q = QS.find(x => x.subject === "math");
  const m = P.topicMastery(QS, [{ q: q.id, got: 0, of: q.marks, at: 1 }, { q: q.id, got: q.marks, of: q.marks, at: 2 }], "math");
  assert.strictEqual(m[q.topic].tried, 1); assert.strictEqual(m[q.topic].pct, 100);
});

test("a mock never goes over the marks asked for, mixes topics and puts short questions first", () => {
  let seed = 1; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const m = P.buildMock(QS, [], { subject: "physics", topics: [], marks: 40 }, rnd);
  assert.ok(m.marks <= 40 && m.marks >= 36, "marks " + m.marks);
  assert.ok(new Set(m.questions.map(q => q.topic)).size >= 5);
  for (let i = 1; i < m.questions.length; i++) assert.ok(m.questions[i].marks >= m.questions[i - 1].marks);
  assert.strictEqual(m.minutes, P.mockMinutes("physics", m.marks));
  const one = P.buildMock(QS, [], { subject: "math", topics: ["Calculus"], marks: 100 }, rnd);
  assert.ok(one.short && one.questions.every(q => q.topic === "Calculus"));
});

test("blurt matching: whole words, stems and formulas, two hits for long lists", () => {
  const pts = KEY_POINTS.physics["A.2 Forces and momentum"];
  const hit = P.matchPoints("F=ma. When nothing pushes from outside, total momentum stays the same. Impulse is the area under a force-time graph.", pts);
  assert.ok(hit[0], "F = ma written without spaces"); assert.ok(hit[2], "conservation"); assert.ok(hit[3], "impulse");
  assert.ok(!hit[5], "nothing about circles");
  const cs = P.matchPoints("We normalise tables to remove redundancy", KEY_POINTS.cs["A3 Databases"]);
  assert.ok(cs[2], "stems: normalis, redundan");
  // "and" inside other words never counts
  assert.ok(!P.matchPoints("random standard", [["x", "y", ["and"]]])[0]);
});

test("your own key points replace the built-in ones", () => {
  const own = { "french|Grammaire": P.parsePointLines("passé composé | avoir or être + past participle\n# a comment\nfutur proche") };
  const k = P.keyPointsFor(KEY_POINTS, own, "french", "Grammaire");
  assert.strictEqual(k.length, 2); assert.strictEqual(k[1][1], "futur proche");
  assert.ok(P.matchPoints("le passé composé utilise avoir", k)[0]);
  assert.strictEqual(P.keyPointsFor(KEY_POINTS, own, "physics", "A.1 Kinematics").length, KEY_POINTS.physics["A.1 Kinematics"].length);
});

test("plainness finds long sentences and long words", () => {
  const p = P.plainness("Momentum is mass times velocity. " + "This sentence just keeps going on and on with many many words so that it is far longer than anyone needs when explaining a simple idea to a kid.");
  assert.strictEqual(p.sentences, 2); assert.strictEqual(p.longSentences.length, 1);
  assert.deepStrictEqual(P.plainness("Electromagnetic induction happens.").longWords, ["electromagnetic"]);
});

test("weakest topic needs 3 tries under 60%", () => {
  const qs = QS.filter(q => q.topic === "B.5 Current and circuits");
  const at = qs.slice(0, 3).map((q, i) => ({ q: q.id, got: 0, of: q.marks, at: i }));
  assert.deepStrictEqual(P.weakestTopic(QS, at, [{ id: "physics", name: "Physics" }]).topic, "B.5 Current and circuits");
  assert.strictEqual(P.weakestTopic(QS, at.slice(0, 2), [{ id: "physics", name: "Physics" }]), null);
});
