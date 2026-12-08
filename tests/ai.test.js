// Run: npm test
const test = require("node:test");
const assert = require("node:assert");
const A = require("../ui/ai.js");

const Q = { subject: "physics", topic: "A.1 Kinematics", command: "Calculate", text: "A car goes from 4 to 22 m/s in 6 s. Calculate (a) a and (b) the distance.",
  points: ["M1 a = (22 − 4.0)/6.0", "A1 3.0 m s⁻²", "M1 s = ½(u + v)t", "A1 78 m"] };

test("aiJson finds JSON in plain, fenced and chatty replies", () => {
  assert.deepStrictEqual(A.aiJson('{"a":1}'), { a: 1 });
  assert.deepStrictEqual(A.aiJson('```json\n{"a":2}\n```'), { a: 2 });
  assert.deepStrictEqual(A.aiJson('Here you go: {"a":3} hope it helps'), { a: 3 });
  assert.strictEqual(A.aiJson("no json here"), null);
});

test("marking: ticks follow the AI, never more than the mark points, and odd replies are refused", () => {
  const r = A.aiReadMarking({ points: [{ i: 0, awarded: true, why: "right method" }, { i: 1, awarded: false, why: "no unit" }, { i: 2, awarded: "true" }, { i: 9, awarded: true }], tip: "Always give units.", summary: "Good method." }, Q);
  assert.deepStrictEqual(r.hits, [true, false, true, false]);
  assert.strictEqual(r.got, 2);
  assert.strictEqual(r.why[1], "no unit");
  assert.strictEqual(r.tip, "Always give units.");
  assert.strictEqual(A.aiReadMarking("nonsense", Q), null);
  assert.strictEqual(A.aiReadMarking({ score: 4 }, Q), null);
});

test("the marking prompt carries the question, numbered mark scheme and answer", () => {
  const p = A.aiMarkPrompt(Q, "a = 3", "Physics", true);
  assert.match(p, /\[4 marks\]/);
  assert.match(p, /0\. M1 a = /);
  assert.match(p, /3\. A1 78 m/);
  assert.match(p, /a = 3/);
  assert.match(p, /photo/);
  assert.match(A.aiMarkPrompt(Q, "  ", "Physics", false), /nothing typed/);
});

test("written questions: bad ones are dropped, mark points made IB-style", () => {
  const list = A.aiReadQuestions({ questions: [
    { command: "Calculate", text: "A ball is dropped from 20 m. Calculate the time to reach the ground.", points: ["M1 s = ½gt²", "A1 2.0 s"] },
    { command: "State", text: "Too short", points: ["A1 x"] },
    { text: "Explain why a projectile's horizontal velocity stays constant.", points: ["no air resistance", "R2 so no horizontal force"] },
    { text: "Missing points entirely, but long enough to pass the length check.", points: [] },
  ] });
  assert.strictEqual(list.length, 2);
  assert.deepStrictEqual(list[1].points, ["A1 no air resistance", "R1 so no horizontal force"]);
  assert.strictEqual(list[1].command, "Explain");
});

test("checking a blurt maps covered points and keeps feedback short", () => {
  const r = A.aiReadCheck({ points: [{ i: 0, covered: true }, { i: 1, covered: false }], good: ["a", "b"], missed: ["c"], wrong: [], summary: "ok" }, 3);
  assert.deepStrictEqual(r.hits, [true, false, false]);
  assert.deepStrictEqual(r.missed, ["c"]);
  const p = A.aiCheckPrompt({ subjectName: "Physics", topic: "A.1", kind: "blurt", text: "v = u + at", points: [["SUVAT", "constant acceleration only"], ["Vectors", "Vectors"]] });
  assert.match(p, /0\. SUVAT: constant acceleration only/);
  assert.match(p, /1\. Vectors\n/);
});

// a fake network: answers by URL, records every request
function fakeNet(routes) {
  const calls = [];
  global.fetch = async (url, opts) => {
    calls.push({ url, ...opts });
    for (const [re, fn] of routes) if (re.test(url)) { const [status, body] = fn(url, opts); return { status, text: async () => JSON.stringify(body) }; }
    return { status: 404, text: async () => "{}" };
  };
  return calls;
}
const geminiOk = text => [200, { candidates: [{ content: { parts: [{ text }] } }] }];
const marking = JSON.stringify({ points: [{ i: 0, awarded: true, why: "ok" }, { i: 1, awarded: true, why: "ok" }, { i: 2, awarded: false, why: "no s" }, { i: 3, awarded: false, why: "no s" }], tip: "t", summary: "s" });

test("Gemini marks it, sending the key in a header and the photo inline", async () => {
  const calls = fakeNet([[/generativelanguage/, () => geminiOk(marking)]]);
  A.AscentAI.useKeys(() => ({ gemini: "AIzaTEST" }));
  const r = await A.AscentAI.mark(Q, "a = 3", { subjectName: "Physics", images: [{ type: "image/jpeg", data: "AAAA" }] });
  assert.strictEqual(r.got, 2);
  assert.strictEqual(calls.length, 1);
  assert.match(calls[0].url, /models\/gemini-flash-latest:generateContent$/);
  assert.strictEqual(calls[0].headers["x-goog-api-key"], "AIzaTEST");
  assert.ok(!calls[0].url.includes("AIzaTEST"), "the key isn't put in the URL");
  const body = JSON.parse(calls[0].body);
  assert.strictEqual(body.contents[0].parts[1].inline_data.data, "AAAA");
  assert.strictEqual(body.generationConfig.responseMimeType, "application/json");
});

test("out of Gemini quota: falls back to the lite model, then to Groq", async () => {
  const calls = fakeNet([
    [/generativelanguage/, () => [429, { error: { message: "Resource has been exhausted (e.g. check quota)." } }]],
    [/api\.groq\.com\/openai\/v1\/models/, () => [200, { data: [{ id: "whisper-large-v3" }, { id: "llama-3.1-8b-instant" }, { id: "openai/gpt-oss-120b" }] }]],
    [/api\.groq\.com\/openai\/v1\/chat/, () => [200, { choices: [{ message: { content: marking } }] }]],
  ]);
  A.AscentAI.useKeys(() => ({ gemini: "AIzaTEST", groq: "gsk_TEST" }));
  const r = await A.AscentAI.mark(Q, "a = 3", { subjectName: "Physics" });
  assert.strictEqual(r.got, 2);
  assert.deepStrictEqual(calls.map(c => c.url.replace(/^https:\/\/[^/]+/, "")), [
    "/v1beta/models/gemini-flash-latest:generateContent", "/v1beta/models/gemini-flash-lite-latest:generateContent", "/openai/v1/models", "/openai/v1/chat/completions"]);
  assert.strictEqual(JSON.parse(calls[3].body).model, "openai/gpt-oss-120b");
  assert.strictEqual(calls[3].headers.Authorization, "Bearer gsk_TEST");
});

test("both out of quota: one plain message, and no key: asks for one", async () => {
  fakeNet([[/./, () => [429, { error: { message: "rate limit reached" } }]]]);
  A.AscentAI.useKeys(() => ({ gemini: "x" }));
  await assert.rejects(A.AscentAI.mark(Q, "a"), /free AI quota is used up/);
  A.AscentAI.useKeys(() => ({}));
  assert.strictEqual(A.AscentAI.ready(), false);
  await assert.rejects(A.AscentAI.mark(Q, "a"), /Settings → AI/);
});

test("a rejected key isn't retried on the second Gemini model", async () => {
  const calls = fakeNet([[/generativelanguage/, () => [400, { error: { message: "API key not valid. Please pass a valid API key." } }]]]);
  A.AscentAI.useKeys(() => ({ gemini: "bad" }));
  await assert.rejects(A.AscentAI.mark(Q, "a"), /key wasn't accepted/);
  assert.strictEqual(calls.length, 1);
});

test("an unreadable answer is asked for once more", async () => {
  let n = 0;
  fakeNet([[/generativelanguage/, () => geminiOk(n++ ? marking : "Sorry, I can't")]]);
  A.AscentAI.useKeys(() => ({ gemini: "k" }));
  const r = await A.AscentAI.mark(Q, "a");
  assert.strictEqual(r.got, 2);
  assert.strictEqual(n, 2);
});
