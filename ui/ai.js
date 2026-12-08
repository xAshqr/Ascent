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

function aiQuestionPrompt({ subjectName, level, topic, subtopics, existing, n, focus }) {
  return [
    `Subject: ${subjectName}${level ? " " + level : ""}. Topic: ${topic}.`,
    subtopics && subtopics.length ? `Its subtopics: ${subtopics.join("; ")}.` : "",
    focus && focus.length ? `The student just showed gaps in these points. Each question must test one or more of them:\n${focus.map(f => "- " + aiClip(f, 240)).join("\n")}` : "",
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

// ---------- a tutor beside one question ----------
// stage "answer": help without giving the answer away; "marked": explain freely
function aiTutorSystem(q, { subjectName, stage, answer, marking }) {
  const band = q.kind === "band";
  return `You are a friendly, sharp IB ${subjectName || q.subject} tutor helping one student with one exam question.
Keep replies short: 2 to 6 sentences, or a few numbered steps. Plain text only, no Markdown, no LaTeX: use Unicode for maths (², ⁻¹, √, π, Δ, ×). Talk to the student as "you".
${stage === "answer"
    ? `The student hasn't been marked yet. Do NOT give the final answer or write out the full working, even if asked; say they can see the full solution after marking. Give the smallest useful nudge: a hint, the relevant idea or equation, or a question that makes them think. "Break it down" means list the steps to take, without doing them.`
    : `The student has finished and been marked, so you can explain the full solution and why marks were lost.`}
Use the mark scheme below to be accurate, but don't paste it.

Question (${q.topic}, ${band ? q.max + " marks, marked with markbands" : q.points.length + " marks"}):
${q.text}

${band ? "Markbands:\n" + q.bands.map(b => `${b.range}: ${b.desc}`).join("\n") + "\nIndicative content:\n" + q.points.join("\n") : "Mark scheme:\n" + q.points.join("\n")}
${answer ? `\nThe student's answer so far:\n${aiClip(answer, 3000)}` : ""}${marking ? `\nHow it was marked: ${aiClip(marking, 800)}` : ""}`;
}

// ---------- learning objectives for a topic ----------
const AI_OBJECTIVES = `You write the learning objectives for one topic of the current IB Diploma syllabus, as a student checklist.
Rules:
- Follow the official subject guide's understandings and skills for this topic as closely as you can, at the level given (SL or HL; mark HL-only ones).
- One objective per line of knowledge or skill a student must show in the exam: 3 to 7 per subtopic, 8 to 30 in all.
- Each has "sub" (the subtopic it belongs to, using the names given if any), "cue" (2 to 6 words, like a flashcard front) and "text" (one sentence starting with a verb, saying exactly what to know or do, including the key equation, definition or example where there is one).
- Use Unicode for maths, not LaTeX.
Reply with JSON only, in exactly this shape:
{"objectives":[{"sub":"…","cue":"…","text":"…"}]}`;

function aiObjectivesPrompt({ subjectName, level, topic, subtopics }) {
  return [`Subject: ${subjectName}${level ? " " + level : ""}. Topic: ${topic}.`, subtopics && subtopics.length ? `Subtopics: ${subtopics.join("; ")}.` : ""].filter(Boolean).join("\n");
}
function aiReadObjectives(reply) {
  const j = typeof reply === "string" ? aiJson(reply) : reply;
  const list = Array.isArray(j) ? j : j && Array.isArray(j.objectives) ? j.objectives : [];
  const out = [], seen = new Set();
  for (const o of list) {
    const text = aiClip(o && o.text, 300), cue = aiClip(o && o.cue, 60) || aiClip(text, 40);
    if (text.length < 10 || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    out.push({ sub: aiClip(o.sub, 80), cue, text });
  }
  return out.slice(0, 40);
}

// ---------- teaching the AI (Feynman, as a conversation) ----------
function aiTeachSystem({ subjectName, topic, points, current }) {
  return `You are role-playing a curious, bright 14-year-old who knows nothing about ${topic} (${subjectName}). The student is teaching you, to check they really understand it (the Feynman technique).
Work through these objectives in order. You are on number ${current}:
${points.map(([c, p], i) => `${i}. ${c === p ? c : c + ": " + p}`).join("\n")}
How to behave:
- Ask one short question at a time, in a student's voice, about the current objective. Start broad ("So what is …?"), then probe: ask "why?", for an example, what happens if something changes, or about a word they used without explaining.
- If their explanation is wrong or vague, don't correct them like a teacher: say what confuses you or repeat back the wrong bit as you understood it, so they notice.
- When their explanation for the current objective is clear and correct, mark it covered and move to the next uncovered objective. Also mark any other objectives their explanations clearly covered.
- When every objective is covered or the student says they're done, set "done": true and thank them in one sentence.
- Keep "reply" to 1 to 3 sentences. Plain text, no Markdown.
Reply with JSON only, in exactly this shape:
{"reply":"…","covered":[0],"rating":"great|good|unclear|wrong","next":1,"done":false}
"covered" lists objective numbers their explanations so far have clearly covered (can be empty). "rating" grades their last message (use "good" for the first turn). "next" is the objective you're now asking about.`;
}
function aiReadTeach(reply, count) {
  const j = typeof reply === "string" ? aiJson(reply) : reply;
  if (!j || typeof j.reply !== "string" || !j.reply.trim()) return null;
  const covered = [...new Set((Array.isArray(j.covered) ? j.covered : []).map(Number).filter(i => Number.isInteger(i) && i >= 0 && i < count))];
  const next = Number.isInteger(j.next) && j.next >= 0 && j.next < count ? j.next : null;
  const rating = ["great", "good", "unclear", "wrong"].includes(j.rating) ? j.rating : "good";
  return { reply: aiClip(j.reply, 700), covered, next, rating, done: j.done === true };
}

// ---------- long answers marked with markbands ----------
const AI_BAND_GUIDE = {
  geo: "IB Geography extended-response and essay questions (e.g. 10-mark 'Examine/Evaluate/To what extent' questions with markbands 0, 1–2, 3–4, 5–6, 7–8, 9–10, or 6-mark 'Explain' questions). Students are expected to use named, located case studies and data.",
  english: "IB English A: Language and Literature. Write an original unseen non-literary text (100–250 words: an advert, opinion article, speech, blog post, infographic described in words, etc.) inside the question, then a Paper 1-style guiding question. Marked out of 20 with the four Paper 1 criteria (A Understanding and interpretation 5, B Analysis and evaluation 5, C Focus and organization 5, D Language 5); give one band set per criterion range, or a combined 0–20 band set.",
  french: "IB French ab initio. Paper 1-style writing tasks: a text type (email, blog, article, diary, leaflet…), audience and purpose, 70–150 words, linked to the topic's theme, written in French. Marked out of 30 like Paper 1 (A Language 12, B Message 12, C Conceptual understanding 6) or out of 10 for a shorter task; give the bands. Or reading-comprehension style questions in French with short answers marked by points.",
  tok: "IB Theory of Knowledge. Knowledge questions and essay-style prompts, marked out of 10 with the TOK essay markbands (Excellent 9–10, Very good 7–8, Good 5–6, Adequate 3–4, Rudimentary 1–2, 0).",
  default: "Extended-response IB questions marked with markbands, the way the subject's own papers are.",
};
function aiBandWriter(subject) {
  return `You write original IB Diploma long-answer practice questions, marked with markbands. Subject style: ${AI_BAND_GUIDE[subject] || AI_BAND_GUIDE.default}
Rules:
- Match the current IB syllabus for the topic given. Use IB command terms. Make each question self-contained (include any source text or data in it).
- "max" is the total marks. "bands" are the official-style markbands, highest first, each with "range" (like "9–10") and "desc" (what an answer in that band does). "points" is indicative content: what a strong answer would include, one item per line.
- Make them different from each other and from the existing questions listed.
Reply with JSON only, in exactly this shape:
{"questions":[{"command":"Evaluate","text":"…","max":10,"bands":[{"range":"9–10","desc":"…"}],"points":["…"]}]}`;
}
function aiReadBandQuestions(reply) {
  const j = typeof reply === "string" ? aiJson(reply) : reply;
  const list = Array.isArray(j) ? j : j && Array.isArray(j.questions) ? j.questions : [];
  const out = [];
  for (const x of list) {
    if (!x || typeof x.text !== "string" || x.text.trim().length < 20) continue;
    const max = Math.round(Number(x.max));
    const bands = (Array.isArray(x.bands) ? x.bands : []).map(b => ({ range: aiClip(b && b.range, 20), desc: aiClip(b && b.desc, 500) })).filter(b => b.range && b.desc);
    if (!(max >= 2 && max <= 40) || bands.length < 2) continue;
    const points = (Array.isArray(x.points) ? x.points : []).map(p => aiClip(p, 300)).filter(Boolean).slice(0, 12);
    const command = String(x.command || (x.text.trim().match(/^(\w+)/) || ["", "Discuss"])[1]).trim().slice(0, 30) || "Discuss";
    out.push({ kind: "band", command, text: x.text.trim(), max, bands, points });
  }
  return out;
}

const AI_BAND_MARKER = `You are an experienced IB Diploma examiner marking a student's long answer with markbands.
Read the whole answer, decide which band it best fits (best fit, not a checklist), then the mark within that band. Be realistic and consistent with real IB marking: don't inflate. Short or off-topic answers go in the lowest bands.
Then give the student direct, specific feedback as "you": what earned marks, and what would move it to the next band, quoting or pointing to their own words.
Reply with JSON only, in exactly this shape:
{"mark":6,"band":"5–6","why":"one or two sentences on why this band","strengths":["…"],"improve":["…"],"tip":"one sentence"}
"strengths" and "improve" have at most 4 short items each.`;
function aiBandMarkPrompt(q, answer, subjectName) {
  return [
    `Subject: ${subjectName || q.subject}. Topic: ${q.topic}. Command term: ${q.command}.`,
    `Question [${q.max} marks]:\n${q.text}`,
    `Markbands:\n${q.bands.map(b => `${b.range}: ${b.desc}`).join("\n")}`,
    q.points.length ? `Indicative content (not a checklist):\n${q.points.map(p => "- " + p).join("\n")}` : "",
    `Student's answer:\n${String(answer || "").trim() || "(nothing typed)"}`,
  ].filter(Boolean).join("\n\n");
}
function aiReadBandMarking(reply, q) {
  const j = typeof reply === "string" ? aiJson(reply) : reply;
  if (!j) return null;
  const mark = Math.round(Number(j.mark));
  if (!Number.isFinite(mark)) return null;
  const list = v => (Array.isArray(v) ? v : []).map(x => aiClip(x, 260)).filter(Boolean).slice(0, 4);
  return { mark: Math.max(0, Math.min(q.max, mark)), band: aiClip(j.band, 20), why: aiClip(j.why, 400), strengths: list(j.strengths), improve: list(j.improve), tip: aiClip(j.tip, 300) };
}

// ---------- coursework: IA, EE, TOK ----------
const AI_COURSEWORK = `You are an experienced IB Diploma moderator giving formative feedback on a student's draft coursework.
Rules:
- Assess against the official IB assessment criteria for this component. If criteria are pasted below, use exactly those. Otherwise use the current criteria from the IB subject guide that you know, and name them with their maximum marks.
- For each criterion: a realistic mark (best fit, don't inflate), why, what's strong, and concrete improvements that point to specific parts of the draft (quote a few words or name the section).
- Academic honesty: never rewrite the student's text or write new passages for them. Advise; don't do the work.
- If it's an early draft, focus on the biggest structural problems first.
Reply with JSON only, in exactly this shape:
{"criteria":[{"name":"A Research design","mark":4,"max":6,"why":"…","strengths":["…"],"improve":["…"]}],"total":0,"max":0,"top":["the 3 most valuable changes, in order"],"summary":"two or three sentences","source":"pasted" or "guide"}`;
function aiCourseworkPrompt({ kind, subjectName, title, stage, criteria, text, hasFile }) {
  return [
    `Component: ${kind}${subjectName ? " (" + subjectName + ")" : ""}. Draft stage: ${stage || "full draft"}.`,
    title ? `Title / research question: ${title}` : "",
    criteria && criteria.trim() ? `Assessment criteria (use these):\n${aiClip(criteria, 6000)}` : "",
    hasFile ? "The draft is in the attached file." : `Draft:\n${String(text || "").slice(0, 120000)}`,
  ].filter(Boolean).join("\n\n");
}
function aiReadCoursework(reply) {
  const j = typeof reply === "string" ? aiJson(reply) : reply;
  if (!j || !Array.isArray(j.criteria) || !j.criteria.length) return null;
  const list = v => (Array.isArray(v) ? v : []).map(x => aiClip(x, 300)).filter(Boolean).slice(0, 5);
  const criteria = j.criteria.map(c => ({ name: aiClip(c && c.name, 80), mark: Math.max(0, Math.round(Number(c && c.mark) || 0)), max: Math.max(1, Math.round(Number(c && c.max) || 0)), why: aiClip(c && c.why, 500), strengths: list(c && c.strengths), improve: list(c && c.improve) }))
    .filter(c => c.name).map(c => ({ ...c, mark: Math.min(c.mark, c.max) }));
  if (!criteria.length) return null;
  const total = criteria.reduce((a, c) => a + c.mark, 0), max = criteria.reduce((a, c) => a + c.max, 0);
  return { criteria, total, max, top: list(j.top).slice(0, 3), summary: aiClip(j.summary, 600), source: j.source === "pasted" ? "pasted" : "guide" };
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
  // messages: [{ role: "user" | "model", text }] for a conversation, or just `user` for one turn
  const turns = ({ user, messages }) => messages && messages.length ? messages : [{ role: "user", text: user }];
  async function gemini(key, { system, user, messages, images, json }) {
    const list = turns({ user, messages });
    const contents = list.map((m, i) => ({ role: m.role === "model" ? "model" : "user", parts: [{ text: m.text },
      ...(i === list.length - 1 ? (images || []).map(im => ({ inline_data: { mime_type: im.type, data: im.data } })) : [])] }));
    const body = JSON.stringify({
      system_instruction: { parts: [{ text: system }] },
      contents,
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
  async function groq(key, { system, user, messages, images, json }) {
    if (images && images.length) throw new Error("Groq can't read photos or files: that needs a Gemini key");
    const model = await pickGroq(key);
    const r = await http("POST", "https://api.groq.com/openai/v1/chat/completions", { "Content-Type": "application/json", Authorization: "Bearer " + key }, JSON.stringify({
      model, temperature: json ? 0.2 : 0.7, ...(json ? { response_format: { type: "json_object" } } : {}),
      messages: [{ role: "system", content: system }, ...turns({ user, messages }).map(m => ({ role: m.role === "model" ? "assistant" : "user", content: m.text }))],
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
    // a tutor reply about one question; messages is the conversation so far (last one the student's)
    tutor: (q, messages, opts) => ask({ system: aiTutorSystem(q, opts || {}), messages }),
    objectives: opts => askJson({ system: AI_OBJECTIVES, user: aiObjectivesPrompt(opts) }, t => { const l = aiReadObjectives(t); return l.length >= 3 ? l : null; }),
    teach: (opts, messages) => askJson({ system: aiTeachSystem(opts), messages }, t => aiReadTeach(t, opts.points.length)),
    writeLong: opts => askJson({ system: aiBandWriter(opts.subject), user: aiQuestionPrompt(opts) }, t => { const l = aiReadBandQuestions(t); return l.length ? l : null; }),
    markLong: (q, answer, { subjectName } = {}) => askJson({ system: AI_BAND_MARKER, user: aiBandMarkPrompt(q, answer, subjectName) }, t => aiReadBandMarking(t, q)),
    coursework: (opts, file) => askJson({ system: AI_COURSEWORK, user: aiCourseworkPrompt({ ...opts, hasFile: !!file }), images: file ? [file] : [] }, aiReadCoursework),
    // a tiny request, to tell whether a key works
    async test(which, key) {
      const req = { system: "Reply with the single word OK.", user: "Say OK." };
      return which === "groq" ? groq(key.trim(), req) : gemini(key.trim(), req);
    },
  };
})();

if (typeof module !== "undefined") module.exports = { aiJson, aiMarkPrompt, aiReadMarking, aiQuestionPrompt, aiReadQuestions, aiCheckPrompt, aiReadCheck, aiTutorSystem, aiObjectivesPrompt, aiReadObjectives,
  aiTeachSystem, aiReadTeach, aiBandWriter, aiReadBandQuestions, aiBandMarkPrompt, aiReadBandMarking, aiCourseworkPrompt, aiReadCoursework, AscentAI };
