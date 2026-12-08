// AI help in the Study lobby: marks your answers against the mark scheme, writes new questions,
// and checks blurts and explanations against the key points. Uses your own free keys: Gemini
// (Google AI Studio) first, then Groq if Gemini has no key, is out of today's free quota or fails.
// With no billing set up on either, nothing can ever be charged: a used-up quota just means "try
// later". Works in Ascent (requests go through the app, ai_http in sync.rs) and in a plain browser.
//
// The prompt builders and answer readers are plain functions, tested in tests/ai.test.js.

// ---------- reading what the AI sends back ----------
// The first JSON object in a reply, even if it came wrapped in ``` fences or with words around it.
function aiJson(text) {
  const s = String(text || "").replace(/^﻿/, "");
  try { return JSON.parse(s); } catch {}
  const fenced = s.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenced) { try { return JSON.parse(fenced[1]); } catch {} }
  const a = s.indexOf("{"), b = s.lastIndexOf("}");
  if (a >= 0 && b > a) { try { return JSON.parse(s.slice(a, b + 1)); } catch {} }
  return null;
}
const aiClip = (s, n) => { s = String(s ?? "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

// ---------- marking one answer ----------
const AI_MARKER = `You are an experienced IB Diploma examiner marking a student's practice answer.
Mark strictly against the mark scheme given, the way a real IB examiner would:
- Each mark point is worth one mark. Award it only if the student's work clearly shows it.
- M marks are for a correct method, even if the final answer is wrong. A marks are for correct answers or values, usually depending on the method. R marks are for correct reasoning.
- Apply error carried forward (ECF): if an earlier slip is carried correctly into a later step, the later method marks can still be earned.
- Accept equivalent forms, rounding to a sensible number of significant figures, and correct units. Missing or wrong units can cost the answer mark if the mark point includes them.
- If the answer is blank, off-topic or only restates the question, award nothing.
- Never award more marks than there are mark points. Do not invent extra mark points.
Then give the student short, direct feedback in plain English, like a good teacher: say exactly what was missing for each lost mark, and one tip for questions like this. Talk to the student as "you".
Reply with JSON only, in exactly this shape:
{"points":[{"i":0,"awarded":true,"why":"one short sentence"}],"tip":"one or two sentences","summary":"one sentence"}
"points" has one entry per mark point, in order, with "i" its number starting at 0.`;

function aiMarkPrompt(q, answer, subjectName, hasPhoto) {
  return [
    `Subject: ${subjectName || q.subject}. Topic: ${q.topic}.`,
    `Command term: ${q.command}.`,
    `Question [${q.points.length} mark${q.points.length === 1 ? "" : "s"}]:\n${q.text}`,
    `Mark scheme (one mark each):\n${q.points.map((p, i) => `${i}. ${p}`).join("\n")}`,
    `Student's answer:\n${String(answer || "").trim() || "(nothing typed)"}${hasPhoto ? "\n(The student's handwritten working is in the attached photo. Mark that too.)" : ""}`,
  ].join("\n\n");
}

// { got, hits: [bool per mark point], why: [string per point], tip, summary } or null if unreadable
function aiReadMarking(reply, q) {
  const j = typeof reply === "string" ? aiJson(reply) : reply;
  if (!j || !Array.isArray(j.points)) return null;
  const n = q.points.length, hits = Array(n).fill(false), why = Array(n).fill("");
  j.points.forEach((p, k) => {
    const i = Number.isInteger(p?.i) ? p.i : k;   // a number that isn't one of the points is ignored
    if (i < 0 || i >= n) return;
    hits[i] = p.awarded === true || p.awarded === "true" || p.awarded === 1;
    why[i] = aiClip(p.why, 240);
  });
  return { got: hits.filter(Boolean).length, hits, why, tip: aiClip(j.tip, 400), summary: aiClip(j.summary, 240) };
}

// ---------- writing new questions ----------
const AI_WRITER = `You write original IB Diploma exam-style practice questions with mark schemes.
Rules:
- Match the current IB syllabus for the subject and topic given, at the level given (SL or HL), in the style of real IB Paper 1B/Paper 2 structured questions (Math AI: Paper 1/Paper 2 style).
- Start each question with an IB command term (Calculate, Determine, Explain, Outline, State, Describe, Find, Show that, Sketch, Estimate, Suggest, Compare, Discuss, Evaluate…) or use one in each part.
- Give all data needed. Use SI units and realistic numbers. Use Unicode for maths (², ³, ⁻¹, √, π, θ, Δ, ×, ÷, ≤, ≥), not LaTeX. Use g = 9.8 m s⁻² for Physics.
- No diagrams or graphs the student would need to see. Describe any data in words or a short inline table.
- Mark scheme: one line per mark, each starting with M1, A1 or R1 then a space, IB-style. 2 to 8 marks per question. Check every answer yourself: the numbers must be right.
- Make them different from each other and from the existing questions listed. Mix easy, medium and hard.
Reply with JSON only, in exactly this shape:
{"questions":[{"command":"Calculate","text":"the question, with parts (a), (b) if any","points":["M1 …","A1 …"]}]}`;

function aiQuestionPrompt({ subjectName, level, topic, subtopics, existing, n }) {
  return [
    `Subject: ${subjectName}${level ? " " + level : ""}. Topic: ${topic}.`,
    subtopics && subtopics.length ? `Its subtopics: ${subtopics.join("; ")}.` : "",
    `Write ${n} new questions.`,
    existing && existing.length ? `Existing questions on this topic (don't repeat these):\n${existing.slice(0, 25).map(t => "- " + aiClip(t, 160)).join("\n")}` : "",
  ].filter(Boolean).join("\n\n");
}

// well-formed questions only: [{ command, text, points }]
function aiReadQuestions(reply) {
  const j = typeof reply === "string" ? aiJson(reply) : reply;
  const list = Array.isArray(j) ? j : j && Array.isArray(j.questions) ? j.questions : [];
  const out = [];
  for (const x of list) {
    if (!x || typeof x.text !== "string" || !Array.isArray(x.points)) continue;
    const text = x.text.trim();
    const points = x.points.map(p => String(p || "").trim()).filter(Boolean)
      .map(p => /^[MAR]\d\b/.test(p) ? p.replace(/^([MAR])\d+\s*/, "$1" + "1 ") : "A1 " + p);
    if (text.length < 20 || points.length < 1 || points.length > 12) continue;
    const command = String(x.command || (text.match(/^(\w+)/) || ["", "Answer"])[1]).trim().slice(0, 30) || "Answer";
    out.push({ command, text, points });
  }
  return out;
}

// ---------- checking a blurt or an explanation against the key points ----------
const AI_CHECKER = `You check a student's free recall of an IB topic (a blurt, or an explanation written for a 12-year-old) against a list of key points.
For each key point, decide if the student's writing clearly shows they know it. Be fair: accept their own words, abbreviations and equations that say the same thing. Don't give credit for a word mentioned without the idea.
Then write short, direct feedback to the student as "you": what they recalled well, and the most important things they missed or got wrong. Point out anything they wrote that is incorrect.
Reply with JSON only, in exactly this shape:
{"points":[{"i":0,"covered":true}],"good":["…"],"missed":["…"],"wrong":["…"],"summary":"one or two sentences"}
"points" has one entry per key point, in order, with "i" its number starting at 0. "good", "missed" and "wrong" have at most 4 short items each.`;

function aiCheckPrompt({ subjectName, topic, kind, text, points }) {
  return [
    `Subject: ${subjectName}. Topic: ${topic}. This is a ${kind === "feynman" ? "plain-words explanation" : "blurt (everything they remembered, from memory)"}.`,
    `Key points:\n${points.map(([c, p], i) => `${i}. ${c === p ? c : c + ": " + p}`).join("\n")}`,
    `Student's writing:\n${String(text || "").trim()}`,
  ].join("\n\n");
}

function aiReadCheck(reply, count) {
  const j = typeof reply === "string" ? aiJson(reply) : reply;
  if (!j || !Array.isArray(j.points)) return null;
  const hits = Array(count).fill(false);
  j.points.forEach((p, k) => {
    const i = Number.isInteger(p?.i) ? p.i : k;
    if (i >= 0 && i < count) hits[i] = p.covered === true || p.covered === "true" || p.covered === 1;
  });
  const list = v => (Array.isArray(v) ? v : []).map(x => aiClip(x, 220)).filter(Boolean).slice(0, 4);
  return { hits, good: list(j.good), missed: list(j.missed), wrong: list(j.wrong), summary: aiClip(j.summary, 400) };
}

// ---------- talking to Gemini and Groq ----------
const AscentAI = (() => {
  const tauri = typeof window !== "undefined" ? window.__TAURI__ : null;
  let keysOf = () => ({});
  const keys = () => keysOf() || {};
  const ready = () => !!(keys().gemini || keys().groq);

  async function http(method, url, headers, body) {
    if (tauri) {
      const r = await tauri.core.invoke("ai_http", { method, url, headers, body: body ?? null });
      return { status: r.status, text: r.body };
    }
    const r = await fetch(url, { method, headers, body });
    return { status: r.status, text: await r.text() };
  }
  const parse = t => { try { return JSON.parse(t); } catch { return null; } };
  const errOf = (who, r) => {
    const j = parse(r.text) || {};
    const m = j.error?.message || j.error?.code || j.message || `answered ${r.status}`;
    const e = new Error(`${who}: ${aiClip(m, 200)}`);
    e.status = r.status; e.quota = r.status === 429 || /quota|rate.?limit|exhausted/i.test(m); e.badKey = r.status === 401 || r.status === 403 || /api.?key|permission|unauthori/i.test(m);
    return e;
  };

  // "latest" aliases follow Google's newest Flash models, so this keeps working as they change
  const GEMINI = ["gemini-flash-latest", "gemini-flash-lite-latest"];
  async function gemini(key, { system, user, images, json }) {
    const parts = [{ text: user }, ...(images || []).map(im => ({ inline_data: { mime_type: im.type, data: im.data } }))];
    const body = JSON.stringify({
      system_instruction: { parts: [{ text: system }] },
      contents: [{ role: "user", parts }],
      generationConfig: { temperature: json ? 0.2 : 0.7, ...(json ? { responseMimeType: "application/json" } : {}) },
    });
    let last = null;
    for (const model of GEMINI) {
      const r = await http("POST", `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, { "Content-Type": "application/json", "x-goog-api-key": key }, body);
      if (r.status === 200) {
        const j = parse(r.text);
        const text = (j?.candidates?.[0]?.content?.parts || []).map(p => p.text || "").join("");
        if (text) return text;
        last = new Error("Gemini sent back an empty answer" + (j?.candidates?.[0]?.finishReason ? ` (${j.candidates[0].finishReason})` : ""));
        continue;
      }
      last = errOf("Gemini", r);
      if (last.badKey) throw last;            // the other model won't take the key either
    }
    throw last;
  }

  // Groq's model list changes often, so pick from what it offers right now
  let groqModel = null;
  const GROQ_PREFER = [/gpt-oss-120b/, /llama-4-maverick/, /llama-3\.3-70b/, /qwen.*32b/, /gpt-oss-20b/, /llama/];
  async function pickGroq(key) {
    if (groqModel) return groqModel;
    const r = await http("GET", "https://api.groq.com/openai/v1/models", { Authorization: "Bearer " + key });
    if (r.status !== 200) throw errOf("Groq", r);
    const ids = (parse(r.text)?.data || []).map(m => m.id).filter(id => !/whisper|guard|tts|playai|orpheus|compound|distil/i.test(id));
    for (const re of GROQ_PREFER) { const m = ids.find(id => re.test(id)); if (m) return (groqModel = m); }
    if (!ids.length) throw new Error("Groq: no text models available");
    return (groqModel = ids[0]);
  }
  async function groq(key, { system, user, images, json }) {
    if (images && images.length) throw new Error("Groq can't read photos: add a Gemini key to mark handwritten working");
    const model = await pickGroq(key);
    const r = await http("POST", "https://api.groq.com/openai/v1/chat/completions", { "Content-Type": "application/json", Authorization: "Bearer " + key }, JSON.stringify({
      model, temperature: json ? 0.2 : 0.7, ...(json ? { response_format: { type: "json_object" } } : {}),
      messages: [{ role: "system", content: system }, { role: "user", content: user }],
    }));
    if (r.status !== 200) { if (r.status === 404) groqModel = null; throw errOf("Groq", r); }
    const text = parse(r.text)?.choices?.[0]?.message?.content || "";
    if (!text) throw new Error("Groq sent back an empty answer");
    return text;
  }

  // Gemini first, Groq if that fails. One plain-English error if both do.
  async function ask(req) {
    const k = keys(), errs = [];
    if (!k.gemini && !k.groq) throw new Error("Add a free Gemini key in Settings → AI first.");
    if (k.gemini) { try { return await gemini(k.gemini.trim(), req); } catch (e) { errs.push(e); } }
    if (k.groq) { try { return await groq(k.groq.trim(), req); } catch (e) { errs.push(e); } }
    if (errs.some(e => e.quota)) throw new Error("The free AI quota is used up for now. Try again in a minute, or tomorrow (Gemini resets at 9:00 here)." + (k.groq ? "" : " Adding a Groq key gives you a backup."));
    if (errs.some(e => e.badKey)) throw new Error("The AI key wasn't accepted. Check it in Settings → AI. " + errs.map(e => e.message).join(" · "));
    throw new Error(errs.map(e => e.message).join(" · ") || "The AI didn't answer.");
  }
  async function askJson(req, read) {
    let last = null;
    for (let tries = 0; tries < 2; tries++) {
      const out = read(await ask({ ...req, json: true }));
      if (out) return out;
      last = new Error("The AI's answer didn't make sense. Try again.");
    }
    throw last;
  }

  return {
    useKeys(fn) { keysOf = fn; groqModel = null; },
    ready,
    ask,
    mark: (q, answer, { subjectName, images } = {}) =>
      askJson({ system: AI_MARKER, user: aiMarkPrompt(q, answer, subjectName, !!(images && images.length)), images }, t => aiReadMarking(t, q)),
    write: opts => askJson({ system: AI_WRITER, user: aiQuestionPrompt(opts) }, t => { const l = aiReadQuestions(t); return l.length ? l : null; }),
    check: opts => askJson({ system: AI_CHECKER, user: aiCheckPrompt(opts) }, t => aiReadCheck(t, opts.points.length)),
    // a tiny request, to tell whether a key works
    async test(which, key) {
      const req = { system: "Reply with the single word OK.", user: "Say OK." };
      return which === "groq" ? groq(key.trim(), req) : gemini(key.trim(), req);
    },
  };
})();

if (typeof module !== "undefined") module.exports = { aiJson, aiMarkPrompt, aiReadMarking, aiQuestionPrompt, aiReadQuestions, aiCheckPrompt, aiReadCheck, AscentAI };
