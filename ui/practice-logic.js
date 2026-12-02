// Practice: question bank, mock exams, blurting and Feynman checks. Pure functions, tested in
// tests/practice.test.js. Needs practice-bank.js first in the page.

// Every bank question as { id, subject, topic, command, text, points, marks, own }. Ids come from
// the subject, topic and position in its topic, so they stay put as questions are added at the end.
function practiceQuestions(bank, own) {
  const seen = {}, out = [];
  for (const [subject, topic, command, text, points] of bank) {
    const k = subject + "|" + topic; seen[k] = (seen[k] || 0) + 1;
    out.push({ id: subject + ":" + topicCode(topic) + ":" + seen[k], subject, topic, command, text, points, marks: points.length, own: false });
  }
  for (const q of own || []) out.push({ ...q, marks: q.points.length, own: true });
  return out;
}
function topicCode(t) { return String(t).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, ""); }

// Your latest result on each question: { id: { got, of, at } }
function latestAttempts(attempts) {
  const out = {};
  for (const a of attempts || []) if (!out[a.q] || a.at >= out[a.q].at) out[a.q] = a;
  return out;
}
// How you're doing per topic on practice questions: { topic: { tried, total, pct } }, pct over tried ones.
function topicMastery(questions, attempts, subject, flagged) {
  const last = latestAttempts(attempts), out = {}, off = new Set(flagged || []);
  for (const q of questions) {
    if (q.subject !== subject || off.has(q.id)) continue;
    const t = out[q.topic] || (out[q.topic] = { tried: 0, total: 0, got: 0, of: 0, pct: null });
    t.total++;
    const a = last[q.id];
    if (a) { t.tried++; t.got += a.got; t.of += a.of; }
  }
  for (const k in out) out[k].pct = out[k].of ? Math.round(100 * out[k].got / out[k].of) : null;
  return out;
}
// Next question for a topic (or a whole subject): never-tried first, then the ones you scored worst on
// longest ago. skip: ids to avoid (the one you just did).
function nextQuestion(questions, attempts, { subject, topic, sub, flagged, skip } = {}) {
  const last = latestAttempts(attempts), off = new Set(flagged || []), recent = new Set(skip || []);
  const fits = questions.filter(q => q.subject === subject && (!topic || q.topic === topic) && (!sub || q.sub === sub) && !off.has(q.id));
  // avoid the ones you just did, unless that's all there is
  const pool = fits.some(q => !recent.has(q.id)) ? fits.filter(q => !recent.has(q.id)) : fits;
  if (!pool.length) return null;
  const score = q => { const a = last[q.id]; return a ? [1, a.got / a.of, a.at] : [0, 0, 0]; };
  return pool.slice().sort((a, b) => { const x = score(a), y = score(b); return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]; })[0];
}

// Roughly IB pace per mark, in minutes (exam length / total marks, rounded).
const MOCK_PACE = { math: 1.1, physics: 1.5, cs: 1.3, geo: 1.5 };
function mockMinutes(subject, marks) { return Math.max(5, Math.round((MOCK_PACE[subject] || 1.3) * marks / 5) * 5); }

// Build a mock paper of about `marks` marks from the chosen topics. Untried questions first,
// then weaker ones, shuffled within each band; short questions go first, like a real paper.
function buildMock(questions, attempts, { subject, topics, marks, flagged }, rnd = Math.random) {
  const last = latestAttempts(attempts), off = new Set(flagged || []), want = new Set(topics || []);
  const pool = questions.filter(q => q.subject === subject && !off.has(q.id) && (!want.size || want.has(q.topic)));
  const band = q => { const a = last[q.id]; return !a ? 0 : a.got / a.of < 0.7 ? 1 : 2; };
  const shuffled = pool.map(q => ({ q, b: band(q), r: rnd() })).sort((a, b) => a.b - b.b || a.r - b.r).map(x => x.q);
  // spread across topics: take round-robin by topic within the order above
  const byTopic = new Map();
  for (const q of shuffled) { if (!byTopic.has(q.topic)) byTopic.set(q.topic, []); byTopic.get(q.topic).push(q); }
  const order = [];
  for (let more = true; more;) { more = false; for (const list of byTopic.values()) if (list.length) { order.push(list.shift()); more = true; } }
  const picked = []; let total = 0;
  for (const q of order) { if (total + q.marks <= marks) { picked.push(q); total += q.marks; } if (total >= marks) break; }
  picked.sort((a, b) => a.marks - b.marks);
  return { questions: picked, marks: total, minutes: mockMinutes(subject, total), short: total < marks };
}

// ---------- key points, for Blurt and Feynman ----------
function pointKey(subject, topic) { return subject + "|" + topic; }
// Your own list for a topic replaces the built-in one. Own lines are "cue | point".
function keyPointsFor(builtIn, custom, subject, topic) {
  const mine = custom && custom[pointKey(subject, topic)];
  if (mine && mine.length) return mine.map(([cue, point]) => [cue, point, autoWords(cue + " " + point)]);
  return (builtIn[subject] && builtIn[subject][topic]) || [];
}
function parsePointLines(text) {
  return String(text).split("\n").map(l => l.trim()).filter(l => l && !l.startsWith("#")).map(l => {
    const i = l.indexOf("|");
    return i < 0 ? [l, l] : [l.slice(0, i).trim(), l.slice(i + 1).trim() || l.slice(0, i).trim()];
  }).filter(([c]) => c);
}
const STOP = new Set(["about", "which", "their", "there", "these", "those", "where", "while", "would", "could", "should", "other", "every", "between", "through", "using", "under", "always", "never"]);
function autoWords(s) { return [...new Set(pnorm(s).split(/[^a-z0-9]+/).filter(w => w.length >= 5 && !STOP.has(w)))]; }
function pnorm(s) { return String(s).toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, ""); }

// Which key points your text covers. A word-like key needs a whole-word match; a formula-like one
// ("f = ma") matches with spaces ignored. Lists of 4 or more keys need 2 hits, so one common word
// isn't enough. It's a first guess: you can tick and untick.
function matchPoints(text, points) {
  const t = pnorm(text), flat = t.replace(/\s+/g, "");
  return points.map(([, , kws]) => {
    let hits = 0;
    for (const k of kws || []) {
      const n = pnorm(k);
      if (/^[a-z0-9 '-]+$/.test(n)) {
        // whole words from the start; a longer key also matches as a stem (normalis → normalisation)
        const body = n.trim().replace(/[-']/g, "[- ']?").replace(/\s+/g, "\\s+");
        const re = new RegExp("(^|[^a-z0-9])" + body + (n.trim().length >= 5 ? "[a-z]*" : "(s|es|ed|ing)?") + "(?![a-z0-9])");
        if (re.test(t)) hits++;
      } else if (flat.includes(n.replace(/\s+/g, ""))) hits++;
    }
    return hits >= ((kws || []).length >= 4 ? 2 : 1);
  });
}

// For Feynman: how plain your explanation is. Long sentences and long words are what to cut.
function plainness(text) {
  const sentences = String(text).split(/(?<=[.!?])\s+|\n+/).map(s => s.trim()).filter(s => /[a-z0-9]/i.test(s));
  const words = String(text).match(/[A-Za-zÀ-ÿ0-9'’-]+/g) || [];
  const long = words.filter(w => w.length >= 12);
  return {
    words: words.length, sentences: sentences.length,
    avg: sentences.length ? Math.round(words.length / sentences.length) : 0,
    longSentences: sentences.filter(s => (s.match(/\S+/g) || []).length > 25),
    longWords: [...new Set(long.map(w => w.toLowerCase()))],
  };
}

// Weakest practised topic across subjects, for the lobby: at least 3 questions tried, under 60%.
function weakestTopic(questions, attempts, subjects, flagged) {
  let worst = null;
  for (const s of subjects) {
    const m = topicMastery(questions, attempts, s.id, flagged);
    for (const [topic, v] of Object.entries(m)) if (v.tried >= 3 && v.pct < 60 && (!worst || v.pct < worst.pct)) worst = { subject: s.id, name: s.name, topic, pct: v.pct };
  }
  return worst;
}

// ---------- progress per topic and subtopic ----------
// Which subtopic a question is about: the one whose words appear most in its text and mark scheme.
function subtopicOf(q, subs) {
  if (!subs || !subs.length) return null;
  const t = pnorm(q.text + " " + (q.points || []).join(" "));
  let best = null, top = 0;
  for (const [name, kws] of subs) {
    const n = kws.filter(k => t.includes(pnorm(k))).length;
    if (n > top) { top = n; best = name; }
  }
  return best;
}
const share = (got, of) => of ? Math.round(100 * got / of) : null;
// Everything your results say about one topic. questions need .sub set (see subtopicOf).
// practice: { attempts, flagged, blurts, feynman }; sessions: logged papers and mocks.
function topicProgress(questions, practice, sessions, subject, topic, subs) {
  const last = latestAttempts(practice.attempts), off = new Set(practice.flagged || []);
  const blank = () => ({ tried: 0, total: 0, got: 0, of: 0, pct: null });
  const q = blank(), bySub = {};
  for (const [name] of subs || []) bySub[name] = blank();
  for (const x of questions) {
    if (x.subject !== subject || x.topic !== topic || off.has(x.id)) continue;
    const targets = [q]; if (x.sub && bySub[x.sub]) targets.push(bySub[x.sub]);
    const a = last[x.id];
    for (const t of targets) { t.total++; if (a) { t.tried++; t.got += a.got; t.of += a.of; } }
  }
  for (const t of [q, ...Object.values(bySub)]) t.pct = share(t.got, t.of);
  const latest = list => list.filter(b => b.subject === subject && b.topic === topic && b.total).sort((a, b) => b.at - a.at)[0] || null;
  const bl = latest(practice.blurts || []), fy = latest(practice.feynman || []);
  const ps = (sessions || []).filter(s => s.subject === subject && (s.topics || []).includes(topic) && s.max > 0);
  const papers = ps.length ? { n: ps.length, pct: Math.round(ps.reduce((a, s) => a + 100 * s.score / s.max, 0) / ps.length), last: Math.max(...ps.map(s => s.at)) } : null;
  // one number: questions and papers count double, blurts and explanations once
  const parts = [[q.pct, 2], [papers && papers.pct, 2], [bl && share(bl.hit, bl.total), 1], [fy && share(fy.hit, fy.total), 1]].filter(([v]) => v !== null && v !== undefined);
  const w = parts.reduce((a, [, k]) => a + k, 0);
  return { questions: q, subs: bySub, blurt: bl, feynman: fy, papers, score: w ? Math.round(parts.reduce((a, [v, k]) => a + v * k, 0) / w) : null, evidence: q.tried + (papers ? papers.n : 0) + (bl ? 1 : 0) + (fy ? 1 : 0) };
}
// Confidence is 1-4 (not yet, shaky, getting there, confident). Flags where it and your results disagree.
function confidenceGap(conf, score, evidence) {
  if (!conf || score === null || evidence < 2) return null;
  if (conf >= 3 && score < 50) return "over";
  if (conf <= 2 && score >= 75) return "under";
  return null;
}

if (typeof module !== "undefined") module.exports = { subtopicOf, topicProgress, confidenceGap, practiceQuestions, topicCode, latestAttempts, topicMastery, nextQuestion, mockMinutes, buildMock, keyPointsFor, parsePointLines, matchPoints, plainness, weakestTopic, autoWords };
