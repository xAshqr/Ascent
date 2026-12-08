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
  assert.ok(P.nextQuestion(QS, all, { subject: "physics", topic: "A.1 Kinematics", skip: pool.map(q => q.id) }), "if you've just done them all, start again");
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

const { SUBTOPICS } = require("../ui/subtopics.js");

test("subtopics belong to real syllabus topics", () => {
  for (const [subject, topics] of Object.entries(SUBTOPICS)) for (const [topic, subs] of Object.entries(topics)) {
    assert.ok(SYLLABUS[subject].topics.some(t => t.name === topic), `${subject}: "${topic}"`);
    for (const s of subs) assert.ok(s[0] && s[1].length, topic + ": " + s[0]);
  }
});

test("every bank question lands in a subtopic", () => {
  const missing = QS.filter(q => SUBTOPICS[q.subject]?.[q.topic] && !P.subtopicOf(q, SUBTOPICS[q.subject][q.topic])).map(q => q.id + ": " + q.text.slice(0, 50));
  assert.deepStrictEqual(missing, []);
});

test("topic progress combines questions, papers, blurts and explanations", () => {
  const qs = QS.map(q => ({ ...q, sub: P.subtopicOf(q, SUBTOPICS[q.subject]?.[q.topic]) }));
  const kin = qs.filter(q => q.topic === "A.1 Kinematics");
  const practice = { attempts: [{ q: kin[0].id, got: kin[0].marks, of: kin[0].marks, at: 1 }, { q: kin[1].id, got: 0, of: kin[1].marks, at: 2 }], flagged: [],
    blurts: [{ subject: "physics", topic: "A.1 Kinematics", hit: 3, total: 5, at: 5 }], feynman: [] };
  const sessions = [{ subject: "physics", topics: ["A.1 Kinematics"], score: 30, max: 60, at: 3 }];
  const p = P.topicProgress(qs, practice, sessions, "physics", "A.1 Kinematics", SUBTOPICS.physics["A.1 Kinematics"]);
  assert.strictEqual(p.questions.tried, 2); assert.strictEqual(p.questions.total, kin.length);
  assert.strictEqual(p.papers.pct, 50); assert.strictEqual(p.blurt.hit, 3);
  const subTotal = Object.values(p.subs).reduce((a, s) => a + s.total, 0);
  assert.strictEqual(subTotal, kin.length, "every question counted in exactly one subtopic");
  assert.ok(p.score > 0 && p.score < 100); assert.strictEqual(p.evidence, 4);
  assert.strictEqual(P.topicProgress(qs, { attempts: [], flagged: [], blurts: [], feynman: [] }, [], "physics", "A.5 Relativity", []).score, null);
});

test("confidence gaps need evidence", () => {
  assert.strictEqual(P.confidenceGap(4, 30, 3), "over");
  assert.strictEqual(P.confidenceGap(1, 90, 3), "under");
  assert.strictEqual(P.confidenceGap(4, 30, 1), null);
  assert.strictEqual(P.confidenceGap(3, 60, 5), null);
});

const L2 = require("../ui/study-logic.js");

test("test topics come from codes, names and subtopics", () => {
  const phys = SYLLABUS.physics.topics.map(t => t.name), cs = SYLLABUS.cs.topics.map(t => t.name), math = SYLLABUS.math.topics.map(t => t.name);
  assert.deepStrictEqual(P.detectTestTopics("Physics HL: Unit test A.2 forces", phys, SUBTOPICS.physics), ["A.2 Forces and momentum"]);
  assert.deepStrictEqual(P.detectTestTopics("CS - PV - Topic Test A1.2 Data representation", cs, SUBTOPICS.cs), ["A1 Computer fundamentals"]);
  assert.deepStrictEqual(P.detectTestTopics("Kinematics and projectile quiz", phys, SUBTOPICS.physics), ["A.1 Kinematics"]);
  assert.deepStrictEqual(P.detectTestTopics("Calculus test: differentiation", math, SUBTOPICS.math), ["Calculus"]);
  assert.deepStrictEqual(P.detectTestTopics("y12 AIHL Quiz KN", math, SUBTOPICS.math), []);
});

test("need: unrated and unscored is middling, confident with high scores is low", () => {
  assert.ok(P.topicNeed(1, 20) > 0.7); assert.ok(P.topicNeed(4, 90) < 0.1);
  assert.ok(P.topicNeed(4, null) >= 0.35, "feeling fine but never checked");
  assert.strictEqual(P.firstTool(2, null)[0], "feynman"); assert.strictEqual(P.firstTool(null, null)[0], "questions"); assert.strictEqual(P.firstTool(4, 85)[0], "blurt");
});

test("prep plan: one session a day, weakest first, re-tests after a gap, mock last", () => {
  const now = new Date(2026, 11, 3, 16, 0).getTime(), testAt = new Date(2026, 11, 7, 9, 0).getTime();
  const topics = [{ topic: "Strong", conf: 4, score: 90 }, { topic: "Weak", conf: 1, score: 30 }, { topic: "Unknown", conf: 0, score: null }];
  const p = P.prepPlan({ now, testAt, topics, minutes: 60, cardsDue: 12 });
  assert.strictEqual(p.sessions.length, 4, "Thu, Fri, Sat, Sun");
  for (const s of p.sessions) {
    assert.ok(s.steps.reduce((a, x) => a + x.minutes, 0) <= 60, "fits the time");
    assert.strictEqual(s.steps[0].tool, "cards");
  }
  const first = p.sessions[0].steps.filter(x => x.tool !== "cards");
  assert.strictEqual(first[0].topic, "Weak"); assert.strictEqual(first[0].tool, "feynman");
  assert.ok(p.sessions[3].steps.some(x => x.tool === "mock"), "mock the day before");
  const weakSessions = p.sessions.map((s, i) => s.steps.some(x => x.topic === "Weak") ? i : -1).filter(i => i >= 0);
  assert.ok(weakSessions.length >= 2 && weakSessions[1] > weakSessions[0], "weak topic comes back later");
  assert.ok(p.sessions.flatMap(s => s.steps).some(x => x.topic === "Strong" && x.tool === "blurt"));
});

test("prep plan: a test today gets one session; far-off tests at most 7", () => {
  const now = new Date(2026, 11, 3, 8, 0).getTime();
  assert.strictEqual(P.prepPlan({ now, testAt: new Date(2026, 11, 3, 14).getTime(), topics: [{ topic: "X", conf: 2, score: null }] }).sessions.length, 1);
  const far = P.prepPlan({ now, testAt: new Date(2026, 11, 20, 9).getTime(), topics: [{ topic: "X", conf: 2, score: null }] });
  assert.strictEqual(far.sessions.length, 7);
  assert.strictEqual(new Date(far.sessions[6].day).getDate(), 19, "last session the day before");
});

test("upcoming tests: with subject, kind and day count", () => {
  const now = new Date(2026, 11, 3, 10).getTime();
  const subs = [{ id: "math", name: "Math AI", topics: [] }, { id: "physics", name: "Physics", topics: [] }];
  const t = L2.upcomingTests({ events: [{ uid: "a", title: "Physics HL: Unit test A.2 forces", utc_ms: now + 2 * 86400000 }, { uid: "b", title: "Read chapter 3", utc_ms: now + 86400000 }] }, subs, now);
  assert.strictEqual(t.length, 1); assert.strictEqual(t[0].subject, "physics"); assert.strictEqual(t[0].days, 2); assert.strictEqual(t[0].kind, "summative");
});

test("one shared word in the details doesn't pull in another topic", () => {
  const phys = SYLLABUS.physics.topics.map(t => t.name);
  assert.deepStrictEqual(P.detectTestTopics("Physics HL: Unit test A.2 forces\nTest on Friday covering forces, momentum and impulse. Also some kinematics (projectiles).", phys, SUBTOPICS.physics), ["A.1 Kinematics", "A.2 Forces and momentum"]);
});

test("mistakes: lost marks land in the log, are due a day later, and leave on full marks", () => {
  const qs = [{ id: "a", subject: "physics", topic: "T", points: ["A1 x", "A1 y"], marks: 2 }, { id: "b", subject: "physics", topic: "T", points: ["A1 x"], marks: 1 }, { id: "c", subject: "math", topic: "T", points: ["A1 x"], marks: 1 }];
  const day = 86400000, now = 10 * day;
  const at = [{ q: "a", got: 1, of: 2, at: now - 2 * day }, { q: "b", got: 0, of: 1, at: now - 3600e3 }, { q: "c", got: 0, of: 1, at: now - 2 * day }];
  const log = P.mistakeLog(qs, at, [], now, "physics");
  assert.deepStrictEqual(log.map(x => [x.q.id, x.due]), [["a", true], ["b", false]]);
  assert.strictEqual(P.mistakeLog(qs, [...at, { q: "a", got: 2, of: 2, at: now }], [], now, "physics").length, 1);
  assert.strictEqual(P.mistakeLog(qs, at, ["a"], now, "physics").length, 1);
});

test("learning objectives become key points, and coverage counts them", () => {
  const o = [{ sub: "A", cue: "SUVAT", text: "Use SUVAT for constant acceleration." }, { sub: "A", cue: "Drag", text: "Describe drag and terminal velocity." }];
  const pts = P.objectivePoints(o);
  assert.deepStrictEqual(pts[0].slice(0, 2), ["SUVAT", "Use SUVAT for constant acceleration."]);
  assert.ok(pts[1][2].includes("terminal"));
  assert.deepStrictEqual(P.objectiveCoverage(o, { "Describe drag and terminal velocity.": 1 }), { done: 1, total: 2, pct: 50 });
});

test("a paper scored by question counts only each topic's own marks", () => {
  const sessions = [{ subject: "physics", score: 30, max: 50, topics: ["A.1 Kinematics", "B.1 Thermal"], topicScores: { "A.1 Kinematics": [2, 10], "B.1 Thermal": [28, 40] }, at: 1 }];
  const pr = P.topicProgress([], { attempts: [] }, sessions, "physics", "A.1 Kinematics", []);
  assert.strictEqual(pr.papers.pct, 20);
  const pr2 = P.topicProgress([], { attempts: [] }, sessions, "physics", "C.1 SHM", []);
  assert.strictEqual(pr2.papers, null);
});

test("long-answer questions carry their own total and stay out of mocks", () => {
  const qs = P.practiceQuestions([], [{ id: "own:1", subject: "geo", topic: "T", kind: "band", max: 10, bands: [], points: ["x"], text: "Evaluate…", command: "Evaluate" }]);
  assert.strictEqual(qs[0].marks, 10);
  assert.strictEqual(P.buildMock(qs, [], { subject: "geo", topics: [], marks: 40 }).questions.length, 0);
});
