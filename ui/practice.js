// The Practice section of the Study lobby: question bank, mock exams, blurting with a mind map,
// and the Feynman technique. Uses study.js (window.Study), practice-bank.js and practice-logic.js.
(function () {
  const $ = id => document.getElementById(id);
  const esc = s => Study.esc(s);
  const P = () => Study.S.practice;
  const MODES = ["questions", "mock", "blurt", "feynman"];
  const ABOUT = {
    questions: "Questions written for your syllabus, with mark schemes. Answer, then mark yourself point by point. Topics you score low on come up in Today.",
    mock: "A timed paper built from the bank. Pick topics and length, sit it in one go, then mark it. Ranked mocks move your peak.",
    blurt: "Pick a topic and a timer, then get everything you remember down as a mind map, with no notes. Then check it against the key points.",
    feynman: "Explain a topic in plain words, as if to a 12-year-old. Wherever you get stuck or reach for jargon is a gap. Check it against the key points.",
  };
  const NAMES = { questions: "Questions", mock: "Mock exam", blurt: "Blurt", feynman: "Explain it simply" };
  let mode = "home", subject = null, topic = "";
  let all = [];                                   // bank + your own questions, with ids
  const subsOf = (sid, t) => (SUBTOPICS[sid] && SUBTOPICS[sid][t]) || [];
  const refreshBank = () => { all = practiceQuestions(QUESTIONS, P().own).map(q => ({ ...q, sub: subtopicOf(q, subsOf(q.subject, q.topic)) })); P().confidence = P().confidence || {}; };
  const flagged = () => P().flagged;
  const topicsOf = id => { const s = Study.subjects().find(x => x.id === id); return s ? topicsFor(s).map(t => t.name) : []; };
  const fmtDate = t => new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short" });
  const fmtClock = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
  const countIn = t => all.filter(q => q.subject === subject && (!t || q.topic === t) && !flagged().includes(q.id)).length;

  // ---------- moving around: Practice home, then one activity for one topic ----------
  // something in progress that leaving would throw away
  const busy = () => (mode === "mock" && P().live && P().live.stage === "exam") || (mode === "blurt" && bl && bl.stage === "map");
  let qsub = "";
  function go(m, t, sub) {
    if (busy() && m !== mode) { Study.setStatus("Finish or abandon what you're doing first."); return; }
    mode = m; if (t !== undefined) topic = t; qsub = sub || "";
    if (m === "questions") { cur = null; stage = "answer"; }
    if (m === "blurt" && bl?.stage !== "map") bl = null;
    if (m === "feynman") fy = null;
    if (m === "mock") mkPaper = null;
    frame(); body(); scrollTo(0, 0);
  }
  $("prBack").addEventListener("click", () => go("home"));
  $("prTopicSel").addEventListener("change", () => go(mode, $("prTopicSel").value, ""));
  function lock() { $("prBack").disabled = busy(); }
  function ensureSubject() {
    const list = Study.graded();
    if (!subject || !list.some(s => s.id === subject)) subject = (list.find(s => all.some(q => q.subject === s.id)) || list[0])?.id || null;
  }
  function frame() {
    ensureSubject();
    const home = mode === "home";
    $("prHome").hidden = !home; $("prCrumb").hidden = home; $("prAbout").hidden = home;
    for (const m of MODES) $("pm-" + m).hidden = m !== mode;
    if (!home) {
      $("prAbout").textContent = ABOUT[mode];
      $("prBack").textContent = "← " + Study.subName(subject);
      $("prWhere").innerHTML = `<b>${esc(NAMES[mode])}</b>${mode === "questions" && qsub ? ` <span class="muted">· ${esc(qsub)}</span>` : ""}`;
      const names = topicsOf(subject), sel = $("prTopicSel");
      sel.hidden = mode === "mock";
      if (mode !== "questions" && !topic) topic = names[0] || "";
      sel.innerHTML = (mode === "questions" ? `<option value="">All topics</option>` : "") + names.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join("");
      sel.value = topic; sel.disabled = busy();
    }
    $("prPoints").hidden = !(mode === "blurt" || mode === "feynman") || !topic;
    if (!$("prPoints").hidden && document.activeElement !== $("ptText")) $("ptText").value = points().map(([c, p]) => c === p ? c : `${c} | ${p}`).join("\n");
  }
  function body() {
    lock();
    if (mode === "home") return drawHome();
    if (mode === "questions") drawQuestion();
    if (mode === "mock") drawMock();
    if (mode === "blurt") drawBlurt();
    if (mode === "feynman") drawFeynman();
    drawPast();
  }
  // ---------- the subject page: banner, tabs, then tools grouped as Practice, Learn, Review ----------
  let tab = "tools";
  const ICON = {
    bank: '<circle cx="12" cy="12" r="9"/><path d="M9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17.2v.1"/>',
    exam: '<path d="M6 3h9l4 4v6"/><path d="M6 3v18h7"/><circle cx="17.5" cy="17.5" r="3.5"/><path d="M17.5 16v1.6l1 .8"/>',
    papers: '<path d="M7 3h8l4 4v14H7z"/><path d="M15 3v4h4M10 12h6M10 16h6"/>',
    log: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 2.5h6v3H9zM9 12l2 2 4-4M9 17h6"/>',
    blurt: '<circle cx="12" cy="12" r="2.6"/><circle cx="4.5" cy="6" r="1.8"/><circle cx="19.5" cy="6" r="1.8"/><circle cx="5" cy="18.5" r="1.8"/><circle cx="19" cy="18" r="1.8"/><path d="M6 7l4 3.4M18 7l-4 3.4M6.4 17.3l3.6-3.4M17.6 16.9l-3.6-3"/>',
    explain: '<path d="M4 5h16v11H9l-5 4z"/><path d="M8 9h8M8 12.5h5"/>',
    notes: '<path d="M5 4h10l4 4v12H5z"/><path d="M8 11h8M8 14.5h8M8 18h5"/>',
    cards: '<rect x="3" y="7" width="13" height="13" rx="2"/><path d="M7 3.5h11a2 2 0 0 1 2 2V16"/>',
    drill: '<path d="M4 20l6-6M14 4l6 6-8 8-6-6z"/>',
  };
  const tile = (key, color, title, sub, act) => `<button type="button" class="tile" data-act="${act}"><span class="tico" style="--c:${color}"><svg viewBox="0 0 24 24" aria-hidden="true">${ICON[key]}</svg></span><span class="tt"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ""}</span></button>`;
  function drawHome() {
    const sub = Study.graded().find(s => s.id === subject), S = Study.S, live = P().live, now = Date.now();
    if (!sub) { $("prHome").innerHTML = `<div class="calm">Add your subjects in Settings first.</div>`; return; }
    const r = subjectRank(sub, S.sessions, now), target = sub.target || 7;
    const papers = S.resources.filter(x => x.subject === subject && x.kind === "paper").length;
    const reading = S.resources.filter(x => x.subject === subject && x.kind !== "paper" && x.kind !== "markscheme").length;
    const cards = S.cards.filter(c => c.subject === subject).length, due = dueCards(S.cards, now, subject, S).length;
    const weak = weakestTopic(all, P().attempts, [sub], flagged());
    const m = topicMastery(all, P().attempts, subject, flagged());
    const badge = t => { const v = m[t]; if (!v || v.pct === null) return ""; return `<span class="pct ${v.pct >= 70 ? "good" : v.pct >= 50 ? "mid" : "low"}">${v.pct}%</span>`; };
    const tools = `
      <section class="sec"><h3 class="sech">Practice</h3><div class="tiles">
        ${tile("bank", "#6c7cf0", "Question bank", `${countIn("")} questions`, "bank")}
        ${tile("exam", "#ef8a3c", "Exam builder", "Timed mock from the bank", "mock")}
        ${tile("papers", "#e0524a", "Past papers", papers ? `${papers} paper${papers === 1 ? "" : "s"}` : "From Classroom and ManageBac", "papers")}
        ${tile("log", "#9b6cf0", "Log a paper", "Score a paper done elsewhere", "log")}
      </div></section>
      <section class="sec"><h3 class="sech">Learn</h3><div class="tiles">
        ${tile("blurt", "#e8b33a", "Blurt", "Mind map from memory", "blurt")}
        ${tile("explain", "#3cb6a4", "Explain it simply", "The Feynman technique", "feynman")}
        ${tile("notes", "#4f9be8", "Notes and videos", reading ? `${reading} resource${reading === 1 ? "" : "s"}` : "Your class materials", "notes")}
      </div></section>
      <section class="sec"><h3 class="sech">Review</h3><div class="tiles">
        ${tile("cards", "#4fbf7a", "Flashcards", cards ? `${due} due, ${cards} cards` : "No cards yet", "cards")}
        ${weak ? tile("drill", "#e0524a", "Weakest topic", `${weak.topic}, ${weak.pct}%`, "drill") : ""}
      </div></section>`;
    const topics = topicsHtml(sub);
    $("prHome").innerHTML = `
      <header class="hero">
        <div class="hero-row">
          <h1>${esc(sub.name)} <span>${esc(sub.level || "")}</span></h1>
          <button type="button" class="goal" id="prGoal" title="Your peak now, and your target (click to change)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20l7-12 4 6 3-4 4 10z"/></svg>
            <span class="num">${r.placement ? "–" : r.grade}</span><span class="arr">›</span><span class="num">${target}</span></button>
        </div>
        <nav class="tabs" role="tablist">
          <button type="button" role="tab" data-tab="tools" aria-selected="${tab === "tools"}">Resources</button>
          <button type="button" role="tab" data-tab="topics" aria-selected="${tab === "topics"}">Topics and progress</button>
        </nav>
      </header>
      ${live ? `<div class="resume"><span>You have a ${esc(Study.subName(live.subject))} mock ${live.stage === "exam" ? "in progress" : "waiting to be marked"}.</span><button class="btn red sm" type="button" id="prResume">Continue</button></div>` : ""}
      ${tab === "tools" ? tools : topics}`;
    $("prHome").querySelectorAll("[data-tab]").forEach(b => b.onclick = () => { tab = b.dataset.tab; drawHome(); });
    $("prHome").querySelectorAll("[data-go]").forEach(b => b.onclick = e => { e.stopPropagation(); go(b.dataset.go, b.dataset.t, b.dataset.sub); });
    $("prHome").querySelectorAll("[data-conf]").forEach(b => b.onclick = e => {
      e.stopPropagation();
      const k = b.closest("[data-ck]").dataset.ck, v = +b.dataset.conf, c = P().confidence;
      if (c[k] === v) delete c[k]; else c[k] = v;
      Study.save(); drawHome();
    });
    $("prHome").querySelectorAll("[data-open]").forEach(b => b.onclick = () => { const t = b.dataset.open; open.has(t) ? open.delete(t) : open.add(t); drawHome(); });
    if ($("prOpenAll")) $("prOpenAll").onclick = () => { const names = topicsOf(subject); if (open.size >= names.length) open.clear(); else names.forEach(t => open.add(t)); drawHome(); };
    $("prGoal").onclick = () => { sub.target = target >= 7 ? 4 : target + 1; Study.save(); drawHome(); };
    const acts = {
      bank: () => go("questions", ""), mock: () => go("mock"), blurt: () => go("blurt", topic || ""), feynman: () => go("feynman", topic || ""),
      papers: () => Study.openResources(subject), notes: () => Study.openResources(subject), log: () => Study.openLog(subject),
      cards: () => Study.openReview(subject), drill: () => go("questions", weak.topic),
    };
    $("prHome").querySelectorAll("[data-act]").forEach(b => b.onclick = acts[b.dataset.act]);
    if ($("prResume")) $("prResume").onclick = () => { subject = live.subject; go("mock"); };
  }

  // ---------- topics and progress: confidence (yours) next to performance (your results) ----------
  const CONF = ["Not yet", "Shaky", "Getting there", "Confident"];
  const open = new Set();
  const ckey = (t, st) => subject + "|" + t + (st ? "|" + st : "");
  function dots(k) {
    const v = P().confidence[k] || 0;
    return `<span class="conf" data-ck="${esc(k)}" role="group" aria-label="Confidence">${CONF.map((n, i) => `<button type="button" data-conf="${i + 1}" class="c${i + 1} ${i + 1 <= v ? "on" : ""}" title="${n}" aria-pressed="${i + 1 === v}"></button>`).join("")}<span class="cl">${v ? CONF[v - 1] : "Rate"}</span></span>`;
  }
  const tone = p => p === null ? "" : p >= 70 ? "good" : p >= 50 ? "mid" : "low";
  const bar = (p, label) => `<span class="perf ${tone(p)}"><span class="pb"><i style="width:${p ?? 0}%"></i></span><span class="pv num">${p === null ? (label || "No results") : p + "%"}</span></span>`;
  function topicsHtml(sub) {
    const names = topicsOf(subject), now = Date.now();
    const ranked = topicStatus({ ...sub, topics: names }, Study.S.sessions, now);
    const rows = names.map(t => ({ t, p: topicProgress(all, P(), Study.S.sessions, subject, t, subsOf(subject, t)), c: P().confidence[ckey(t)] || 0 }));
    const rated = rows.filter(r => r.c), scored = rows.filter(r => r.p.score !== null);
    const avg = scored.length ? Math.round(scored.reduce((a, r) => a + r.p.score, 0) / scored.length) : null;
    const gaps = rows.map(r => ({ ...r, gap: confidenceGap(r.c, r.p.score, r.p.evidence) })).filter(r => r.gap);
    const counts = [1, 2, 3, 4].map(i => rows.filter(r => r.c === i).length);
    const summary = `<div class="psum">
      <div><div class="small muted">Confidence</div><div class="cdist">${counts.map((n, i) => n ? `<span class="c${i + 1}" style="flex:${n}" title="${CONF[i]}: ${n}"></span>` : "").join("")}${rows.length - rated.length ? `<span class="c0" style="flex:${rows.length - rated.length}" title="Not rated: ${rows.length - rated.length}"></span>` : ""}</div>
        <div class="small muted">${rated.length} of ${rows.length} topics rated${counts[3] ? `, ${counts[3]} confident` : ""}</div></div>
      <div><div class="small muted">Performance</div><div class="big num">${avg === null ? "–" : avg + "%"}</div><div class="small muted">${scored.length} of ${rows.length} topics with results</div></div>
      ${gaps.length ? `<div class="gaps"><div class="small muted">Worth a look</div>${gaps.slice(0, 3).map(g => `<div class="small">${g.gap === "over" ? "⚠" : "↑"} <b>${esc(g.t)}</b>: ${g.gap === "over" ? `you feel ${CONF[g.c - 1].toLowerCase()}, results say ${g.p.score}%` : `results say ${g.p.score}%, better than you think`}</div>`).join("")}</div>` : ""}
    </div>`;
    const card = ({ t, p, c }) => {
      const subs = subsOf(subject, t), isOpen = open.has(t), gap = confidenceGap(c, p.score, p.evidence), r = ranked[t];
      const stats = [
        p.questions.total ? `Questions ${p.questions.tried ? `${p.questions.got}/${p.questions.of} marks, ` : ""}${p.questions.tried} of ${p.questions.total} tried` : "No bank questions yet",
        p.papers ? `Papers ${p.papers.pct}% (${p.papers.n})` : "",
        p.blurt ? `Blurt ${p.blurt.hit}/${p.blurt.total}` : "",
        p.feynman ? `Explain ${p.feynman.hit}/${p.feynman.total}` : "",
        r?.state === "verified" ? "Ranked ✓ recently" : r?.state === "stale" ? "Ranked, needs re-checking" : "",
      ].filter(Boolean);
      return `<div class="tcard ${isOpen ? "open" : ""} ${gap ? "gap-" + gap : ""}">
        <div class="thead" data-open="${esc(t)}" role="button" tabindex="0" aria-expanded="${isOpen}">
          <span class="chev">${subs.length ? "›" : ""}</span><span class="tn">${esc(t)}</span>${dots(ckey(t))}${bar(p.score)}
        </div>
        ${isOpen ? `<div class="tbody">
          <div class="small muted">${stats.join(" · ")}</div>
          ${gap === "over" ? `<div class="note warn">You feel ${CONF[c - 1].toLowerCase()} here, but your results average ${p.score}%. Do some questions to check.</div>` : gap === "under" ? `<div class="note good">Your results average ${p.score}%: you know this better than you think.</div>` : ""}
          <div class="row"><button type="button" class="btn ghost sm" data-go="questions" data-t="${esc(t)}">Questions</button><button type="button" class="btn ghost sm" data-go="blurt" data-t="${esc(t)}">Blurt</button><button type="button" class="btn ghost sm" data-go="feynman" data-t="${esc(t)}">Explain</button></div>
          ${subs.length ? `<div class="subrows">${subs.map(([st]) => { const q = p.subs[st]; return `<div class="subrow"><span class="sn">${esc(st)}</span>${dots(ckey(t, st))}${bar(q.pct, q.total ? `${q.total} q` : "–")}
            ${q.total ? `<button type="button" class="x small" data-go="questions" data-t="${esc(t)}" data-sub="${esc(st)}">Practise</button>` : `<span class="x small" style="visibility:hidden">Practise</span>`}</div>`; }).join("")}</div>` : ""}
        </div>` : ""}
      </div>`;
    };
    return summary + `<div class="row" style="justify-content:space-between;margin:18px 0 8px"><span class="small muted">Rate how sure you feel. Performance comes from questions, papers, blurts and explanations.</span><button type="button" class="x small" id="prOpenAll">${open.size >= names.length ? "Collapse all" : "Show subtopics"}</button></div>
      <div class="tcards">${rows.map(card).join("") || `<div class="calm">No topics for this subject yet. Add them in Settings.</div>`}</div>`;
  }

  // the subject list in the sidebar
  function sidebar() {
    const v = location.hash.slice(1).split("/")[0] === "practice";
    $("sideSubs").innerHTML = Study.graded().map(s => `<a href="#practice/${encodeURIComponent(s.id)}" data-v="practice" data-s="${esc(s.id)}" ${v && s.id === subject ? 'aria-current="page"' : ""}><span>${esc(s.name)}</span></a>`).join("");
  }

  // ---------- questions ----------
  let cur = null, stage = "answer", skip = [];
  function drawQuestion() {
    if (!cur || cur.subject !== subject || (topic && cur.topic !== topic) || (qsub && cur.sub !== qsub)) { cur = nextQuestion(all, P().attempts, { subject, topic, sub: qsub, flagged: flagged(), skip }); stage = "answer"; }
    if (!cur) {
      const others = [...new Set(all.filter(q => q.subject === subject && !flagged().includes(q.id)).map(q => q.topic))];
      $("prQ").innerHTML = `<div class="calm">No questions ${topic ? "on " + esc(topic) + " " : "for this subject "}yet.${others.length ? ` There are some on ${others.slice(0, 4).map(esc).join(", ")}.` : ""} You can add your own below.</div>`;
      return;
    }
    const last = latestAttempts(P().attempts)[cur.id];
    const head = `<div class="qmeta"><span class="tag">${esc(cur.command)}</span><span class="muted">${esc(cur.topic)}</span>${cur.own ? '<span class="tag">Yours</span>' : ""}<span class="num marks">[${cur.marks} mark${cur.marks === 1 ? "" : "s"}]</span></div>
      <div class="qtext">${esc(cur.text)}</div>${last ? `<p class="small muted" style="margin:0">Last time: ${last.got}/${last.of} on ${fmtDate(last.at)}</p>` : ""}`;
    if (stage === "answer") {
      $("prQ").innerHTML = `<div class="panel qcard">${head}
        <textarea id="qAns" placeholder="Work it out here or on paper. Show your method: marks are for steps, not just the answer."></textarea>
        <div class="row"><button class="btn" type="button" id="qShow">Mark it</button><button class="btn ghost" type="button" id="qSkip">Skip</button></div></div>`;
      $("qShow").onclick = () => { cur.answer = $("qAns").value; stage = "mark"; drawQuestion(); };
      $("qSkip").onclick = () => { skip = [...skip.slice(-5), cur.id]; cur = null; drawQuestion(); };
      $("qAns").value = cur.answer || "";
      return;
    }
    $("prQ").innerHTML = `<div class="panel qcard">${head}
      ${cur.answer?.trim() ? `<div class="yours"><div class="small muted">Your answer</div>${esc(cur.answer)}</div>` : ""}
      <div class="small muted">Tick each mark you earned. M = method, A = answer, R = reasoning.</div>
      ${msHtml(cur, "q")}
      <div class="row"><span class="num score-big" id="qScore">0/${cur.marks}</span><button class="btn" type="button" id="qSave">Save and next</button>
        <button class="x small" type="button" id="qFlag">${cur.own ? "Delete this question" : "This question is wrong"}</button></div></div>`;
    const sum = () => $("prQ").querySelectorAll(".mks input:checked").length;
    $("prQ").querySelectorAll(".mks input").forEach(i => i.onchange = () => $("qScore").textContent = `${sum()}/${cur.marks}`);
    $("qSave").onclick = () => {
      P().attempts.push({ q: cur.id, got: sum(), of: cur.marks, at: Date.now() });
      Study.S.activity.practice = Study.S.activity.practice || {}; Study.S.activity.practice[localDateKey(Date.now())] = 1;
      skip = [...skip.slice(-5), cur.id]; cur = null; Study.save(); Study.render(); drawQuestion();
    };
    $("qFlag").onclick = e => flag(cur, () => { cur = null; drawQuestion(); }, e.target);
  }
  function msHtml(q, key) {
    return `<div class="mks">${q.points.map((p, i) => `<label><input type="checkbox" data-k="${key}" data-i="${i}"><span>${esc(p)}</span></label>`).join("")}</div>`;
  }
  // A wrong bank question is hidden until it's fixed. One of yours is deleted, after a second click.
  function flag(q, then, btn) {
    if (q.own) {
      if (btn && !btn.dataset.armed) { btn.dataset.armed = 1; btn.textContent = "Delete your question? Click again"; return; }
      P().own = P().own.filter(x => x.id !== q.id);
    } else P().flagged.push(q.id);
    refreshBank(); Study.save(); Study.setStatus(q.own ? "Question deleted." : "Flagged. It's hidden until it's fixed: tell Claude which one."); then();
  }
  $("oAdd").addEventListener("click", () => {
    const text = $("oText").value.trim(), lines = $("oPoints").value.split("\n").map(l => l.trim()).filter(Boolean);
    if (!text || !lines.length) { Study.msg($("oMsg"), "Write the question and at least one mark point.", true); return; }
    if (!topic) { Study.msg($("oMsg"), "Open Questions from one topic first, so it's filed in the right place.", true); return; }
    P().own.push({ id: "own:" + Study.uid(), subject, topic, command: (text.match(/^(\w+)/) || ["", "Answer"])[1], text, points: lines });
    refreshBank(); Study.save(); $("oText").value = ""; $("oPoints").value = "";
    Study.msg($("oMsg"), `Added to ${topic}.`); cur = null; drawQuestion();
  });

  // ---------- mock exam ----------
  let mkTopics = null, mkMarks = 40, mkRanked = true, mkPaper = null, tick = null;
  function drawMock() {
    clearInterval(tick); lock();
    const live = P().live;
    if (live && live.stage === "exam") return drawExam(live);
    if (live && live.stage === "mark") return drawMarking(live);
    const names = topicsOf(subject).filter(t => all.some(q => q.subject === subject && q.topic === t && !flagged().includes(q.id)));
    if (!names.length) { $("mkBody").innerHTML = `<div class="calm">No questions for this subject yet, so there's nothing to build a paper from. Add your own in Questions.</div>`; return; }
    if (!mkTopics || mkTopics.subject !== subject) mkTopics = { subject, on: new Set(names) };
    const n = t => all.filter(q => q.subject === subject && q.topic === t && !flagged().includes(q.id)).length;
    $("mkBody").innerHTML = `<div class="panel" style="display:grid;gap:16px">
      <h2 style="margin:0">Build a mock paper</h2>
      <div><div class="small muted" style="margin-bottom:6px">Topics <button class="x small" type="button" id="mkAll">all</button><button class="x small" type="button" id="mkNone">none</button></div>
        <div class="topicbox">${names.map(t => `<label><input type="checkbox" value="${esc(t)}" ${mkTopics.on.has(t) ? "checked" : ""}>${esc(t)} <span class="muted num">${n(t)}</span></label>`).join("")}</div></div>
      <div class="row"><span class="small muted">Length</span><div class="seg" id="mkLen">${[20, 40, 60, 80].map(m => `<button type="button" data-l="${m}" aria-pressed="${m === mkMarks}">${m} marks</button>`).join("")}</div></div>
      <label class="row small"><input type="checkbox" id="mkRanked" ${mkRanked ? "checked" : ""}> Ranked: exam conditions, no notes, moves your peak</label>
      <div class="row"><button class="btn red" type="button" id="mkBuild">Build paper</button><span class="mksg" id="mkMsg"></span></div>
      <div id="mkPrev"></div></div>`;
    $("mkBody").querySelectorAll(".topicbox input").forEach(i => i.onchange = () => { i.checked ? mkTopics.on.add(i.value) : mkTopics.on.delete(i.value); mkPaper = null; drawPreview(); });
    $("mkAll").onclick = () => { mkTopics.on = new Set(names); mkPaper = null; drawMock(); };
    $("mkNone").onclick = () => { mkTopics.on = new Set(); mkPaper = null; drawMock(); };
    $("mkLen").onclick = e => { const b = e.target.closest("[data-l]"); if (b) { mkMarks = +b.dataset.l; mkPaper = null; drawMock(); } };
    $("mkRanked").onchange = () => mkRanked = $("mkRanked").checked;
    $("mkBuild").onclick = () => {
      if (!mkTopics.on.size) { Study.msg($("mkMsg"), "Pick at least one topic.", true); return; }
      mkPaper = buildMock(all, P().attempts, { subject, topics: [...mkTopics.on], marks: mkMarks, flagged: flagged() });
      drawPreview();
    };
    drawPreview();
  }
  function drawPreview() {
    if (!$("mkPrev")) return;
    if (!mkPaper || mkPaper.questions[0]?.subject !== subject) { $("mkPrev").innerHTML = ""; return; }
    const p = mkPaper;
    $("mkPrev").innerHTML = `<div class="paperprev">
      <div class="row" style="justify-content:space-between"><b>${p.questions.length} questions, ${p.marks} marks, ${p.minutes} minutes</b>
        <span class="row"><button class="btn ghost sm" type="button" id="mkAgain">Shuffle</button><button class="btn red" type="button" id="mkStart">Start the clock</button></span></div>
      ${p.short ? `<p class="small muted">Only ${p.marks} marks of questions on these topics so far, so the paper is shorter.</p>` : ""}
      <ol>${p.questions.map(q => `<li><span>${esc(q.topic)}</span><span class="muted">${esc(q.command)}</span><span class="num">${q.marks}</span></li>`).join("")}</ol>
      <p class="small muted" style="margin:0">Timing is roughly IB pace for this subject. Have a calculator and the data booklet ready if you'd use them in the exam.</p></div>`;
    $("mkAgain").onclick = () => $("mkBuild").click();
    $("mkStart").onclick = () => {
      const now = Date.now();
      P().live = { stage: "exam", subject, ranked: mkRanked, qids: mkPaper.questions.map(q => q.id), minutes: mkPaper.minutes, start: now, end: now + mkPaper.minutes * 60000, answers: {}, marks: {} };
      mkPaper = null; Study.save(); drawMock(); scrollTo(0, 0);
    };
  }
  const liveQs = live => live.qids.map(id => all.find(q => q.id === id)).filter(Boolean);
  function drawExam(live) {
    const qs = liveQs(live), total = qs.reduce((a, q) => a + q.marks, 0);
    $("mkBody").innerHTML = `<div class="exambar"><span><b>${esc(Study.subName(live.subject))} mock</b> <span class="muted">${total} marks${live.ranked ? ", ranked" : ""}</span></span>
      <span class="clock num" id="mkClock"></span><button class="btn" type="button" id="mkFinish">Finish</button><button class="x small" type="button" id="mkQuit">Abandon</button></div>
      <div class="exam">${qs.map((q, i) => `<div class="eq"><div class="qmeta"><b class="num">${i + 1}.</b><span class="muted">${esc(q.topic)}</span><span class="num marks">[${q.marks}]</span></div>
        <div class="qtext">${esc(q.text)}</div><textarea data-a="${esc(q.id)}" placeholder="Your answer">${esc(live.answers[q.id] || "")}</textarea></div>`).join("")}</div>
      <div class="row"><button class="btn" type="button" id="mkFinish2">Finish and mark</button></div>`;
    $("mkBody").querySelectorAll("[data-a]").forEach(t => t.oninput = () => { live.answers[t.dataset.a] = t.value; Study.save(); });
    const finish = () => { live.stage = "mark"; live.used = Math.round((Math.min(Date.now(), live.end + 60 * 60000) - live.start) / 60000); clearInterval(tick); Study.save(); drawMock(); scrollTo(0, 0); };
    $("mkFinish").onclick = finish; $("mkFinish2").onclick = finish;
    $("mkQuit").onclick = e => { if (e.target.dataset.armed) { P().live = null; Study.save(); drawMock(); return; } e.target.dataset.armed = 1; e.target.textContent = "Abandon? Click again"; };
    const upd = () => {
      const left = live.end - Date.now(), el = $("mkClock"); if (!el) { clearInterval(tick); return; }
      el.textContent = left > 0 ? fmtClock(left) + " left" : "Time's up, +" + fmtClock(-left);
      el.classList.toggle("late", left <= 0); el.classList.toggle("hurry", left > 0 && left < 5 * 60000);
      if (left <= 0 && live.ranked && !live.overtime) { live.overtime = true; Study.setStatus("Time's up. Finish to keep it ranked; anything after now is overtime."); }
    };
    upd(); tick = setInterval(upd, 1000);
  }
  function drawMarking(live) {
    const qs = liveQs(live);
    const over = live.used > live.minutes;
    $("mkBody").innerHTML = `<div class="panel" style="display:grid;gap:18px">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">Mark your paper</h2><span class="small muted">Took ${live.used} of ${live.minutes} minutes${over ? ", over time" : ""}</span></div>
      ${qs.map((q, i) => `<div class="eq"><div class="qmeta"><b class="num">${i + 1}.</b><span class="muted">${esc(q.topic)}</span><span class="num marks">[${q.marks}]</span></div>
        <div class="qtext">${esc(q.text)}</div>${live.answers[q.id]?.trim() ? `<div class="yours">${esc(live.answers[q.id])}</div>` : `<div class="small muted">No answer written here.</div>`}
        ${msHtml(q, q.id)}<button class="x small" type="button" data-fl="${esc(q.id)}">This question is wrong</button></div>`).join("")}
      <div class="row"><span class="num score-big" id="mkScore"></span>
        <label class="row small"><input type="checkbox" id="mkLogRanked" ${live.ranked && !over ? "checked" : ""}> Log as ranked</label>
        <button class="btn red" type="button" id="mkLog">Log this mock</button></div></div>`;
    for (const q of qs) (live.marks[q.id] || []).forEach(i => { const b = $("mkBody").querySelector(`.mks input[data-k="${CSS.escape(q.id)}"][data-i="${i}"]`); if (b) b.checked = true; });
    const tally = () => {
      let got = 0, of = 0;
      for (const q of qs) { if (flagged().includes(q.id)) continue; of += q.marks; got += (live.marks[q.id] || []).length; }
      return { got, of };
    };
    const show = () => { const t = tally(); $("mkScore").textContent = `${t.got}/${t.of}, ${t.of ? Math.round(100 * t.got / t.of) : 0}%`; };
    $("mkBody").querySelectorAll(".mks input").forEach(i => i.onchange = () => {
      live.marks[i.dataset.k] = [...$("mkBody").querySelectorAll(`.mks input[data-k="${CSS.escape(i.dataset.k)}"]:checked`)].map(x => +x.dataset.i);
      Study.save(); show();
    });
    $("mkBody").querySelectorAll("[data-fl]").forEach(b => b.onclick = () => flag(all.find(q => q.id === b.dataset.fl), () => drawMock(), b));
    show();
    $("mkLog").onclick = () => {
      const t = tally(), now = Date.now(); if (!t.of) return;
      const ranked = $("mkLogRanked").checked, topics = [...new Set(qs.map(q => q.topic))];
      const s = Study.logSession({ subject: live.subject, kind: ranked ? "ranked" : "unrated", source: `Mock exam: ${topics.length > 2 ? topics.length + " topics" : topics.join(", ")}`, score: t.got, max: t.of, markedBy: "self", minutes: live.used, topics, at: now, mock: true });
      for (const q of qs) if (!flagged().includes(q.id)) P().attempts.push({ q: q.id, got: (live.marks[q.id] || []).length, of: q.marks, at: now, mock: true });
      P().mocks.push({ id: s.id, at: now, subject: live.subject, score: t.got, max: t.of, minutes: live.minutes, used: live.used, ranked, n: qs.length });
      P().live = null; Study.save(); Study.render(); drawMock();
      Study.setStatus(`Logged ${Math.round(100 * t.got / t.of)}%${ranked ? ", ranked" : ""}.`);
    };
  }

  // ---------- key points ----------
  const points = () => keyPointsFor(KEY_POINTS, P().points, subject, topic);
  $("ptSave").addEventListener("click", () => {
    const list = parsePointLines($("ptText").value);
    if (!list.length) { Study.msg($("ptMsg"), "Write at least one key point, or use the built-in list.", true); return; }
    P().points[subject + "|" + topic] = list; Study.save(); Study.msg($("ptMsg"), `Saved ${list.length} key points for ${topic}.`); body();
  });
  $("ptReset").addEventListener("click", () => { delete P().points[subject + "|" + topic]; Study.save(); frame(); Study.msg($("ptMsg"), "Back to the built-in list."); body(); });
  // The check after a blurt or an explanation: Ascent's guess at what you covered, which you correct.
  function checkHtml(pts, hits) {
    if (!pts.length) return `<div class="calm">No key points for ${esc(topic)} yet, so there's nothing to check against. Add them in "Key points for this topic" below: from your notes, the syllabus or a past mark scheme.</div>`;
    return `<div class="small muted">Ascent ticked what it thinks you covered. Untick anything you only half got, and tick anything it missed.</div>
      <div class="mks kp">${pts.map(([c, p], i) => `<label><input type="checkbox" data-kp="${i}" ${hits[i] ? "checked" : ""}><span><b>${esc(c)}</b>${c === p ? "" : ": " + esc(p)}</span></label>`).join("")}</div>`;
  }
  const readHits = el => [...el.querySelectorAll("[data-kp]")].map(i => i.checked);
  function cardsFromMissed(pts, hits) {
    const missed = pts.filter((_, i) => !hits[i] && pts[i][0] !== pts[i][1]);
    return Study.addCards(missed.map(([c, p]) => ({ subject, topic, front: `${topic}: ${c}`, back: p })));
  }

  // ---------- blurt ----------
  let bl = null, blMin = 10;
  function drawBlurt() {
    clearInterval(tick); lock();
    if (!topic) { $("blBody").innerHTML = `<div class="calm">Pick a topic to blurt.</div>`; return; }
    if (!bl) {
      $("blBody").innerHTML = `<div class="panel" style="display:grid;gap:14px">
        <h2 style="margin:0">Blurt: ${esc(topic)}</h2>
        <p style="margin:0">Close your notes. Put down everything you remember as a mind map: definitions, equations, examples, links between ideas. Don't stop to check anything.</p>
        <div class="row"><span class="small muted">Time</span><div class="seg" id="blLen">${[5, 10, 15].map(m => `<button type="button" data-l="${m}" aria-pressed="${m === blMin}">${m} min</button>`).join("")}</div></div>
        <div class="row"><button class="btn red" type="button" id="blStart">Start</button><span class="small muted">${points().length} key points to check against afterwards</span></div></div>`;
      $("blLen").onclick = e => { const b = e.target.closest("[data-l]"); if (b) { blMin = +b.dataset.l; drawBlurt(); } };
      $("blStart").onclick = () => {
        bl = { stage: "map", start: Date.now(), end: Date.now() + blMin * 60000, nodes: [{ id: "r", label: topic, x: 0, y: 0, p: null }] };
        drawBlurt();
      };
      return;
    }
    if (bl.stage === "map") {
      $("blBody").innerHTML = `<div class="exambar"><span><b>${esc(topic)}</b> </span>
        <span class="clock num" id="blClock"></span><button class="btn" type="button" id="blDone">Done</button></div><div id="blMap"></div>
        <p class="small muted">Tab: branch off the selected idea · Return: another idea at the same level · drag to move · double-click empty space to add one there</p>`;
      const map = mindMap($("blMap"), bl.nodes, true);
      map.focusNew("r");
      const done = () => { clearInterval(tick); bl.stage = "check"; bl.used = Math.round((Date.now() - bl.start) / 60000); bl.hits = matchPoints(bl.nodes.map(n => n.label).join("\n"), points()); drawBlurt(); };
      $("blDone").onclick = done;
      const upd = () => { const left = bl.end - Date.now(), el = $("blClock"); if (!el) { clearInterval(tick); return; } el.textContent = fmtClock(left); el.classList.toggle("hurry", left < 60000); if (left <= 0) done(); };
      upd(); tick = setInterval(upd, 1000);
      return;
    }
    const pts = points(), saved = bl.saved;
    $("blBody").innerHTML = `<div class="panel" style="display:grid;gap:14px">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(topic)}: how much came back?</h2><span class="num score-big" id="blScore"></span></div>
      <div id="blMap"></div>${checkHtml(pts, bl.hits)}
      <div class="row">${saved ? "" : `<button class="btn" type="button" id="blSave">Save blurt</button>`}<button class="btn ghost" type="button" id="blCards">Make flashcards from what I missed</button>
        <button class="btn ghost" type="button" id="blNew">Blurt again</button><span class="mksg" id="blMsg"></span></div></div>`;
    mindMap($("blMap"), bl.nodes, false);
    const score = () => { const h = readHits($("blBody")); $("blScore").textContent = pts.length ? `${h.filter(Boolean).length} of ${pts.length}` : ""; return h; };
    $("blBody").querySelectorAll("[data-kp]").forEach(i => i.onchange = score); score();
    if ($("blSave")) $("blSave").onclick = () => {
      const h = score();
      P().blurts.push({ id: Study.uid(), at: bl.start, subject, topic, nodes: bl.nodes, hit: h.filter(Boolean).length, total: pts.length, used: bl.used });
      bl.saved = true; Study.save(); drawBlurt(); drawPast();
    };
    $("blCards").onclick = () => { const n = cardsFromMissed(pts, score()); Study.msg($("blMsg"), n ? `Added ${n} card${n === 1 ? "" : "s"} to Review.` : "Nothing new to add.", !n); };
    $("blNew").onclick = () => { bl = null; drawBlurt(); };
  }

  // A small mind map editor. Nodes: { id, label, x, y, p } with x, y measured from the centre.
  function mindMap(host, nodes, editable) {
    host.innerHTML = `<div class="mm ${editable ? "" : "ro"}"><svg class="mm-lines"></svg></div>`;
    const box = host.querySelector(".mm"), svg = box.querySelector("svg");
    const W = () => box.clientWidth, H = () => box.clientHeight;
    const byId = id => nodes.find(n => n.id === id);
    const el = id => box.querySelector(`[data-id="${id}"]`);
    let sel = "r";
    function lines() {
      const cx = W() / 2, cy = H() / 2;
      svg.innerHTML = nodes.filter(n => n.p && byId(n.p)).map(n => {
        const a = byId(n.p), x1 = cx + a.x, y1 = cy + a.y, x2 = cx + n.x, y2 = cy + n.y, mx = (x1 + x2) / 2;
        return `<path d="M${x1} ${y1} C${mx} ${y1} ${mx} ${y2} ${x2} ${y2}"/>`;
      }).join("");
    }
    function place(n) { const d = el(n.id); if (d) { d.style.left = W() / 2 + n.x + "px"; d.style.top = H() / 2 + n.y + "px"; } }
    function add(n) {
      const d = document.createElement("div");
      d.className = "mm-n" + (n.p ? "" : " root"); d.dataset.id = n.id; d.textContent = n.label;
      if (editable) { d.contentEditable = "true"; d.spellcheck = false; }
      box.appendChild(d); place(n); wire(d, n);
    }
    // where a new branch goes: away from its parent's own parent, on the first free spot
    function spot(parent) {
      const kids = nodes.filter(n => n.p === parent.id).length, w = W() / 2 - 70, h = H() / 2 - 22;
      const base = parent.p ? Math.atan2(parent.y - byId(parent.p).y, parent.x - byId(parent.p).x) : kids * 2.39996;
      const free = (x, y) => Math.abs(x) <= w && Math.abs(y) <= h && !nodes.some(n => Math.abs(n.x - x) < 130 && Math.abs(n.y - y) < 40);
      for (const r of parent.p ? [1, 1.45, 1.9] : [1, 1.4, 1.75]) for (let k = 0; k < 16; k++) {
        const a = base + (k % 2 ? 1 : -1) * Math.ceil(k / 2) * 0.32;
        const x = parent.x + Math.cos(a) * (parent.p ? 170 : 230) * r, y = parent.y + Math.sin(a) * (parent.p ? 75 : 120) * r;
        if (free(x, y)) return { x, y };
      }
      return { x: Math.max(-w, Math.min(w, parent.x + 60 * Math.cos(base) + (Math.random() - 0.5) * 80)), y: Math.max(-h, Math.min(h, parent.y + (Math.random() - 0.5) * 160)) };
    }
    function create(parentId, at) {
      const parent = byId(parentId) || byId("r"), pos = at || spot(parent);
      const n = { id: Study.uid(), label: "", x: pos.x, y: pos.y, p: parent.id };
      nodes.push(n); add(n); lines(); focusNode(n.id); return n;
    }
    function focusNode(id) {
      const d = el(id); if (!d) return; sel = id; d.focus();
      const r = document.createRange(); r.selectNodeContents(d); r.collapse(false);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
    }
    function remove(n) {
      for (const k of nodes) if (k.p === n.id) k.p = n.p;
      nodes.splice(nodes.indexOf(n), 1); el(n.id).remove(); lines(); focusNode(n.p);
    }
    function wire(d, n) {
      d.addEventListener("focus", () => { sel = n.id; box.querySelectorAll(".mm-n.sel").forEach(x => x.classList.remove("sel")); d.classList.add("sel"); });
      if (!editable) return;
      d.addEventListener("input", () => { n.label = d.textContent.trim(); });
      d.addEventListener("keydown", e => {
        if (e.key === "Tab") { e.preventDefault(); create(n.id); }
        else if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); create(n.p || n.id); }
        else if (e.key === "Backspace" && !d.textContent && n.p) { e.preventDefault(); remove(n); }
        else if (e.key === "Escape") d.blur();
      });
      // drag to move; a click without moving edits it
      d.addEventListener("pointerdown", e => {
        if (document.activeElement === d) return;
        e.preventDefault();
        const sx = e.clientX, sy = e.clientY, ox = n.x, oy = n.y; let moved = false;
        const mv = ev => {
          if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 4) return;
          moved = true; d.classList.add("drag");
          n.x = Math.max(-W() / 2 + 20, Math.min(W() / 2 - 20, ox + ev.clientX - sx)); n.y = Math.max(-H() / 2 + 12, Math.min(H() / 2 - 12, oy + ev.clientY - sy));
          place(n); lines();
        };
        const up = () => { removeEventListener("pointermove", mv); removeEventListener("pointerup", up); d.classList.remove("drag"); if (!moved) focusNode(n.id); };
        addEventListener("pointermove", mv); addEventListener("pointerup", up);
      });
    }
    if (editable) box.addEventListener("dblclick", e => {
      if (e.target !== box && e.target !== svg && e.target.parentNode !== svg) return;
      const r = box.getBoundingClientRect();
      create(sel, { x: e.clientX - r.left - W() / 2, y: e.clientY - r.top - H() / 2 });
    });
    nodes.forEach(add); lines();
    new ResizeObserver(() => { nodes.forEach(place); lines(); }).observe(box);
    return { focusNew: id => { const n = byId(id); if (n && !nodes.some(k => k.p === id)) create(id); else focusNode(id); } };
  }

  // ---------- feynman ----------
  let fy = null;
  function drawFeynman() {
    if (!topic) { $("fyBody").innerHTML = `<div class="calm">Pick a topic to explain.</div>`; return; }
    if (!fy) fy = { stage: "write", text: "", subject, topic };
    if (fy.stage === "write") {
      $("fyBody").innerHTML = `<div class="panel" style="display:grid;gap:12px">
        <h2 style="margin:0">Explain ${esc(topic)}</h2>
        <p style="margin:0">Write it for a 12-year-old: short sentences, everyday words, an example or an analogy. If you need a technical word, explain it too. Where you get stuck is what to go back and learn.</p>
        <textarea id="fyText" class="fytext" placeholder="Imagine…"></textarea>
        <div class="small muted" id="fyStats"></div>
        <div class="row"><button class="btn red" type="button" id="fyCheck">Check for gaps</button></div></div>`;
      $("fyText").value = fy.text;
      const stats = () => {
        fy.text = $("fyText").value; const p = plainness(fy.text);
        $("fyStats").textContent = p.words ? `${p.words} words, ${p.sentences} sentence${p.sentences === 1 ? "" : "s"}, about ${p.avg} words each${p.longSentences.length ? `. ${p.longSentences.length} sentence${p.longSentences.length === 1 ? " is" : "s are"} over 25 words` : ""}.` : "";
      };
      $("fyText").oninput = stats; stats(); $("fyText").focus();
      $("fyCheck").onclick = () => {
        if (plainness(fy.text).words < 15) { Study.setStatus("Write a bit more first: at least a few sentences."); return; }
        fy.stage = "check"; fy.hits = matchPoints(fy.text, points()); drawFeynman();
      };
      return;
    }
    const pts = points(), p = plainness(fy.text);
    const plain = [
      p.avg > 20 ? `Your sentences average ${p.avg} words. Aim for under 15.` : `Sentence length is fine (about ${p.avg} words each).`,
      ...p.longSentences.slice(0, 3).map(s => `Split this one up: "${s.length > 140 ? s.slice(0, 140) + "…" : s}"`),
      p.longWords.length ? `Long words a 12-year-old might not know: ${p.longWords.slice(0, 8).join(", ")}. Did you explain each one?` : "",
    ].filter(Boolean);
    $("fyBody").innerHTML = `<div class="panel" style="display:grid;gap:14px">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(topic)}: gaps</h2><span class="num score-big" id="fyScore"></span></div>
      <div class="yours">${esc(fy.text)}</div>
      <div><h3>Is it simple enough?</h3><ul class="plain">${plain.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>
      <div><h3>Did you cover the key ideas?</h3>${checkHtml(pts, fy.hits)}</div>
      <div class="row"><button class="btn ghost" type="button" id="fyEdit">Rewrite it simpler</button>${fy.saved ? "" : `<button class="btn" type="button" id="fySave">Save explanation</button>`}
        <button class="btn ghost" type="button" id="fyCards">Make flashcards from the gaps</button><span class="mksg" id="fyMsg"></span></div></div>`;
    const score = () => { const h = readHits($("fyBody")); $("fyScore").textContent = pts.length ? `${h.filter(Boolean).length} of ${pts.length}` : ""; return h; };
    $("fyBody").querySelectorAll("[data-kp]").forEach(i => i.onchange = score); score();
    $("fyEdit").onclick = () => { fy.stage = "write"; fy.saved = false; drawFeynman(); };
    if ($("fySave")) $("fySave").onclick = () => {
      const h = score();
      P().feynman.push({ id: Study.uid(), at: Date.now(), subject, topic, text: fy.text, hit: h.filter(Boolean).length, total: pts.length });
      fy.saved = true; Study.save(); drawFeynman(); drawPast();
    };
    $("fyCards").onclick = () => { const n = cardsFromMissed(pts, score()); Study.msg($("fyMsg"), n ? `Added ${n} card${n === 1 ? "" : "s"} to Review.` : "Nothing new to add.", !n); };
  }

  // ---------- history under each mode ----------
  function drawPast() {
    const subjName = Study.subName;
    if (mode === "mock") {
      const list = P().mocks.slice().reverse().slice(0, 12);
      $("mkPast").innerHTML = list.length ? `<h2 style="margin-top:26px">Past mocks</h2><div class="panel scroll" style="padding:6px 14px"><table class="tbl"><tbody>${list.map(m =>
        `<tr><td class="num small">${fmtDate(m.at)}</td><td>${esc(subjName(m.subject))}</td><td>${m.ranked ? '<span class="tag r">Ranked</span>' : '<span class="tag">Unrated</span>'}</td><td class="num">${m.score}/${m.max} <span class="small muted">${Math.round(100 * m.score / m.max)}%</span></td><td class="small muted num">${m.used} of ${m.minutes} min</td></tr>`).join("")}</tbody></table></div>` : "";
    }
    if (mode === "blurt") {
      const list = P().blurts.filter(b => b.subject === subject).slice().reverse().slice(0, 12);
      $("blPast").innerHTML = list.length ? `<h2 style="margin-top:26px">Past blurts</h2><div class="past">${list.map(b =>
        `<button type="button" class="pastrow" data-b="${esc(b.id)}"><span class="num small muted">${fmtDate(b.at)}</span><span>${esc(b.topic)}</span><span class="num">${b.total ? `${b.hit} of ${b.total}` : `${b.nodes.length - 1} ideas`}</span></button>`).join("")}</div>` : "";
      $("blPast").querySelectorAll("[data-b]").forEach(x => x.onclick = () => {
        if (bl?.stage === "map") return;
        const b = P().blurts.find(y => y.id === x.dataset.b); topic = b.topic; frame();
        bl = { stage: "check", nodes: JSON.parse(JSON.stringify(b.nodes)), start: b.at, hits: matchPoints(b.nodes.map(n => n.label).join("\n"), points()), saved: true };
        drawBlurt(); scrollTo(0, 0);
      });
    }
    if (mode === "feynman") {
      const list = P().feynman.filter(f => f.subject === subject).slice().reverse().slice(0, 12);
      $("fyPast").innerHTML = list.length ? `<h2 style="margin-top:26px">Past explanations</h2><div class="past">${list.map(f =>
        `<button type="button" class="pastrow" data-f="${esc(f.id)}"><span class="num small muted">${fmtDate(f.at)}</span><span>${esc(f.topic)}</span><span class="num">${f.total ? `${f.hit} of ${f.total}` : ""}</span></button>`).join("")}</div>` : "";
      $("fyPast").querySelectorAll("[data-f]").forEach(x => x.onclick = () => {
        const f = P().feynman.find(y => y.id === x.dataset.f); topic = f.topic; frame();
        fy = { stage: "check", text: f.text, hits: matchPoints(f.text, points()), saved: true }; drawFeynman(); scrollTo(0, 0);
      });
    }
  }

  // ---------- public ----------
  let started = false, showClick = false;
  // clicking the subject you're already in takes you back to its page
  $("sideSubs").addEventListener("click", e => { const a = e.target.closest("[data-s]"); if (a && a.dataset.s === subject && location.hash.startsWith("#practice")) { if (!busy()) go("home"); } });
  window.Practice = {
    show(id, m, t) {
      refreshBank();
      // a link straight into a tool (from Today's plan): open it, then tidy the address
      if (m && MODES.includes(m)) {
        if (busy()) { Study.setStatus("Finish or abandon what you're doing first."); }
        else {
          if (id && Study.graded().some(s => s.id === id)) subject = id;
          started = true; tab = "tools"; go(m, t || "", ""); sidebar();
          history.replaceState(null, "", "#practice/" + encodeURIComponent(subject));
          return;
        }
      }
      if (id && id !== subject && Study.graded().some(s => s.id === id)) {
        if (busy()) { Study.setStatus("Finish or abandon what you're doing first."); location.hash = "#practice/" + encodeURIComponent(subject); return; }
        subject = id; topic = ""; mode = "home"; tab = "tools";
      } else if (id && id === subject && mode !== "home" && !busy() && showClick) mode = "home";
      if (!started) { started = true; if (P().live?.stage === "exam") { mode = "mock"; subject = P().live.subject; } }
      showClick = false; frame(); body(); sidebar();
    },
    sidebar,
    // called whenever the lobby redraws: keep things current, never wipe work in progress
    render() {
      refreshBank(); ensureSubject(); sidebar();
      if (!$("v-practice").classList.contains("on")) return;
      frame();
      if (mode === "home") drawHome();
      if (mode === "mock" && !P().live) drawMock();
      if (mode !== "home") drawPast();
    },
    open(m, sub, t) { subject = sub; location.hash = "#practice/" + encodeURIComponent(sub); go(m, t || ""); },
    // a task for Today when practice shows a weak topic
    drillTask() {
      refreshBank();
      const w = weakestTopic(all, P().attempts, Study.graded(), flagged());
      return w ? { kind: "drill", go: "practice", title: "Drill: " + w.topic, detail: `${w.name}, ${w.pct}% on practice questions`, drill: { subject: w.subject, topic: w.topic } } : null;
    },
  };
  // the lobby may have loaded before this script did: catch up
  if (Study.S) { Study.render(); if ($("v-practice").classList.contains("on")) { const [, a, m, t] = location.hash.split("/"); Practice.show(decodeURIComponent(a || ""), m, t === undefined ? undefined : decodeURIComponent(t)); } }
})();
