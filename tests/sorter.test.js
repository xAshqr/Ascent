// Run: node --test tests/
// Each case: a resource as Ascent sees it, and where it should end up.
// subject null = Ascent should not guess; sure false = it should ask you instead of filing.
const test = require("node:test");
const assert = require("node:assert");
const { sortResource } = require("../ui/syllabus.js");

const SUBJECTS = [["math", "Math AI"], ["physics", "Physics"], ["cs", "Computer Science"], ["geo", "Geography"],
  ["french", "French ab initio"], ["english", "English A Lang Lit"], ["tok", "TOK"], ["ee", "Extended Essay"], ["cas", "CAS"]]
  .map(([id, name]) => ({ id, name, topics: [] }));

// Real Classroom class names
const GEO = "Geo Diploma SL Class 2026-27 Mr Reid", TOK = "TOK 12", FR = "Y.12-13 FR Ab initio 2026-28",
  MATH = "Maths AIHL y12 20262728", ENG = "SL Lang & Lit", CS = "CS HS 2026-2028";

const CASES = [
  // [title, class it came from, Classroom topic, expected subject, expected topic, filed without asking?]
  ["Population pyramids worksheet", GEO, "", "geo", "Changing population", true],
  ["Case study: Montserrat volcano", GEO, "", "geo", "Geophysical hazards", true],
  ["Climate feedback loops notes", GEO, "", "geo", "Global climate", true],
  ["Lesson 3 slides", GEO, "Unit 1", "geo", "", true],
  ["Exhibition prompts list", TOK, "", "tok", "TOK exhibition", true],
  ["Prescribed titles November 2027", TOK, "", "tok", "TOK essay", true],
  ["Areas of knowledge overview", TOK, "", "tok", "Areas of knowledge", true],
  ["Les vacances - vocabulaire", FR, "", "french", "Expériences", true],
  ["Le passé composé exercices", FR, "", "french", "Grammaire", true],
  ["Ma famille", FR, "", "french", "Identités", true],
  ["Chi-squared test practice", MATH, "", "math", "Statistics and probability", true],
  ["Differentiation rules", MATH, "", "math", "Calculus", true],
  ["Compound interest and annuities", MATH, "", "math", "Number and algebra", true],
  ["Voronoi diagrams", MATH, "", "math", "Geometry and trigonometry", true],
  ["Othello Act 3 notes", ENG, "", "english", "Works studied", true],
  ["Paper 1 practice: advertisement analysis", ENG, "", "english", "Paper 1: non-literary texts", true],
  ["Individual oral global issues", ENG, "", "english", "Individual oral", true],
  ["Logic gates and truth tables", CS, "", "cs", "A1 Computer fundamentals", true],
  ["SQL queries practice", CS, "", "cs", "A3 Databases", true],
  ["Stacks and queues", CS, "", "cs", "B4 Abstract data types", true],
  // no class: the title alone has to do the work
  ["Kinematics SUVAT problems", "", "", "physics", "A.1 Kinematics", true],
  ["Projectile motion worksheet", "", "", "physics", "A.1 Kinematics", true],
  ["Specific heat capacity lab", "", "", "physics", "B.1 Thermal energy transfers", true],
  ["CAS project proposal", "", "", "cas", "Project planning", true],
  ["EE research question ideas", "", "", "ee", "Research question", true],
  // Classroom's own topic decides when the title doesn't
  ["May 2023 Paper 2 TZ1.pdf", "DP1 Physics HL", "A.2 Forces and momentum", "physics", "A.2 Forces and momentum", true],
  // weak words alone must not pick a topic
  ["Energy and power homework", "DP1 Physics HL", "", "physics", "", true],
  // too little to go on: ask
  ["Untitled document", "", "", null, "", false],
  ["Paper 1 markscheme", "", "", null, "", false],
  ["Assembly slides", "Homeroom 11B", "", null, "", false],
];

for (const [title, from, topic, subject, wantTopic, sure] of CASES) {
  test(`${title}${from ? " (from " + from + ")" : ""}`, () => {
    const r = sortResource({ title, course: from, from, topic, url: "https://docs.google.com/document/d/x/edit" }, SUBJECTS, {});
    assert.strictEqual(r.subject, subject, "subject");
    assert.strictEqual(r.topic, wantTopic, "topic");
    assert.strictEqual(r.sure, sure, "filed without asking");
  });
}

test("a class you matched by hand wins over the name", () => {
  const r = sortResource({ title: "Notes", course: "11 Room 4 - Smith", url: "x" }, SUBJECTS, { "11 room 4 smith": "geo" });
  assert.deepStrictEqual([r.subject, r.sure], ["geo", true]);
});
