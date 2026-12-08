// The Practice section of the Study lobby: question bank, mock exams, blurting with a mind map,
// and the Feynman technique. Uses study.js (window.Study), practice-bank.js and practice-logic.js.
(function () {
  const $ = id => document.getElementById(id);
  const esc = s => Study.esc(s);
  const P = () => Study.S.practice;
  const MODES = ["questions", "mock", "blurt", "feynman", "teach", "prep", "papers", "coursework"];
  const ABOUT = {
    questions: "Questions written for your syllabus, with mark schemes. Answer, then AI marks it point by point (or you do). Topics you score low on come up in Today.",
    mock: "A timed paper built from the bank. Pick topics and length, sit it in one go, then mark it. Ranked mocks move your peak.",
    blurt: "Pick a topic and a timer, then get everything you remember down as a mind map, with no notes. Then check it against the key points.",
    feynman: "Explain a topic in plain words, as if to a 12-year-old. Wherever you get stuck or reach for jargon is a gap. Check it against the key points.",
    prep: "Pick a test. Ascent works out its topics, weighs how sure you feel against your results, and lays out what to do each day until then.",
    teach: "Teach the topic to a curious student (the AI). It asks one question at a time, objective by objective, and pushes back when something's vague. Where you can't explain it is a gap.",
    papers: "Every past paper for this subject: which you've done, your score, and how each topic went. Add papers from your Classroom files or by hand.",
    coursework: "Feedback on an IA, Extended Essay or TOK draft, criterion by criterion, like a moderator would give. It advises; it never rewrites your work.",
  };
  const NAMES = { questions: "Questions", mock: "Mock exam", blurt: "Blurt", feynman: "Explain it simply", teach: "Teach it", prep: "Study for a test", papers: "Past papers", coursework: "Coursework feedback" };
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
  const busy = () => (mode === "mock" && P().live && P().live.stage === "exam") || (mode === "blurt" && bl && bl.stage === "map") || (mode === "teach" && tc && tc.stage === "chat" && tc.msgs.length > 1);
  let qsub = "", prepUid = "", backTo = "", qsrc = "";
  function go(m, t, sub, src) {
    if (m === "prep") { if (busy()) { Study.setStatus("Finish or abandon what you're doing first."); return; } mode = m; if ((t || "") !== prepUid) showAllT = false; prepUid = t || ""; backTo = ""; frame(); body(); scrollTo(0, 0); return; }
    if (busy() && m !== mode) { Study.setStatus("Finish or abandon what you're doing first."); return; }
    mode = m; if (t !== undefined) topic = t; qsub = sub || ""; qsrc = m === "questions" ? src || "" : "";
    if (m === "questions") { cur = null; stage = "answer"; }
    if (m === "teach" && tc?.stage !== "chat") tc = null;
    if (m === "blurt" && bl?.stage !== "map") bl = null;
    if (m === "feynman") fy = null;
    if (m === "mock") mkPaper = null;
    frame(); body(); scrollTo(0, 0);
  }
  $("prBack").addEventListener("click", () => {
    if (backTo && mode !== "prep") { const u = backTo; backTo = ""; go("prep", u); }
    else if (mode === "prep" && prepUid) go("prep", "");
    else go("home");
  });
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
      $("prBack").textContent = backTo && mode !== "prep" ? "← Test prep" : mode === "prep" && prepUid ? "← All tests" : "← " + Study.subName(subject);
      $("prWhere").innerHTML = `<b>${esc(mode === "questions" && qsrc === "mistakes" ? "Redo mistakes" : NAMES[mode])}</b>${mode === "questions" && qsub ? ` <span class="muted">· ${esc(qsub)}</span>` : ""}`;
      const names = topicsOf(subject), sel = $("prTopicSel");
      sel.hidden = ["mock", "prep", "papers", "coursework"].includes(mode);
      if (mode !== "questions" && mode !== "prep" && !topic) topic = names[0] || "";
      sel.innerHTML = (mode === "questions" ? `<option value="">All topics</option>` : "") + names.map(t => `<option value="${esc(t)}">${esc(t)}</option>`).join("");
      sel.value = topic; sel.disabled = busy();
    }
    $("prPoints").hidden = !["blurt", "feynman", "teach"].includes(mode) || !topic;
    if (!$("prPoints").hidden) drawObjectives();
    if (!$("prPoints").hidden && document.activeElement !== $("ptText")) $("ptText").value = points().map(([c, p]) => c === p ? c : `${c} | ${p}`).join("\n");
  }
  function body() {
    lock();
    if (mode === "home") return drawHome();
    if (mode === "questions") drawQuestion();
    if (mode === "mock") drawMock();
    if (mode === "blurt") drawBlurt();
    if (mode === "feynman") drawFeynman();
    if (mode === "teach") drawTeach();
    if (mode === "prep") drawPrep();
    if (mode === "papers") drawPapers();
    if (mode === "coursework") drawCoursework();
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
    redo: '<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v4h4"/><path d="M12 8v4l3 2"/>',
    teach: '<circle cx="9" cy="8" r="3"/><path d="M3 20c0-3.3 2.7-6 6-6s6 2.7 6 6"/><path d="M16 5h5v5h-3l-2 2z"/>',
    coursework: '<path d="M6 3h12v18H6z"/><path d="M9 8h6M9 12h6M9 16h3"/><path d="M15 16l1.5 1.5L19 15"/>',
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
    const mistakes = mistakeLog(all, P().attempts, flagged(), now, subject), mDue = mistakes.filter(x => x.due).length;
    const pp = (P().papers || []).filter(x => x.subject === subject), ppDone = pp.filter(x => x.done).length;
    const m = topicMastery(all, P().attempts, subject, flagged());
    const badge = t => { const v = m[t]; if (!v || v.pct === null) return ""; return `<span class="pct ${v.pct >= 70 ? "good" : v.pct >= 50 ? "mid" : "low"}">${v.pct}%</span>`; };
    const tools = `
      <section class="sec"><h3 class="sech">Practice</h3><div class="tiles">
        ${tile("bank", "#6c7cf0", "Question bank", `${countIn("")} questions`, "bank")}
        ${tile("redo", "#e0524a", "Mistakes", mistakes.length ? `${mDue ? mDue + " to redo now, " : ""}${mistakes.length} in the log` : "Questions you lose marks on land here", "redo")}
        ${tile("exam", "#ef8a3c", "Exam builder", "Timed mock from the bank", "mock")}
        ${tile("papers", "#d9534f", "Past papers", pp.length ? `${ppDone} of ${pp.length} done` : papers ? `${papers} in your files` : "Track every paper you sit", "papers")}
        ${tile("log", "#9b6cf0", "Log a paper", "Score a paper done elsewhere", "log")}
      </div></section>
      <section class="sec"><h3 class="sech">Learn</h3><div class="tiles">
        ${tile("blurt", "#e8b33a", "Blurt", "Mind map from memory", "blurt")}
        ${tile("explain", "#3cb6a4", "Explain it simply", "The Feynman technique, written", "feynman")}
        ${tile("teach", "#2f9fd1", "Teach it", "Explain it to an AI student", "teach")}
        ${tile("notes", "#4f9be8", "Notes and videos", reading ? `${reading} resource${reading === 1 ? "" : "s"}` : "Your class materials", "notes")}
      </div></section>
      <section class="sec"><h3 class="sech">Review</h3><div class="tiles">
        ${tile("cards", "#4fbf7a", "Flashcards", cards ? `${due} due, ${cards} cards` : "No cards yet", "cards")}
        ${weak ? tile("drill", "#e0524a", "Weakest topic", `${weak.topic}, ${weak.pct}%`, "drill") : ""}
      </div></section>
      <section class="sec"><h3 class="sech">Coursework</h3><div class="tiles">
        ${tile("coursework", "#7a8a99", "IA, EE and TOK feedback", (P().coursework || []).length ? `${(P().coursework || []).length} report${(P().coursework || []).length === 1 ? "" : "s"}` : "Criterion by criterion", "coursework")}
      </div></section>`;
    const topics = topicsHtml(sub);
    $("prHome").innerHTML = `
      <header class="hero">
        <div class="hero-row">
          <h1>${esc(sub.name)} <span>${esc(sub.level || "")}</span></h1>
          <span class="row"><button type="button" class="btn red" id="prPrepBtn">Study for a test</button>
          <button type="button" class="goal" id="prGoal" title="Your peak now, and your target (click to change)">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 20l7-12 4 6 3-4 4 10z"/></svg>
            <span class="num">${r.placement ? "–" : r.grade}</span><span class="arr">›</span><span class="num">${target}</span></button></span>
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
    $("prPrepBtn").onclick = () => go("prep", "");
    $("prGoal").onclick = () => { sub.target = target >= 7 ? 4 : target + 1; Study.save(); drawHome(); };
    const acts = {
      bank: () => go("questions", ""), mock: () => go("mock"), blurt: () => go("blurt", topic || ""), feynman: () => go("feynman", topic || ""),
      teach: () => go("teach", topic || ""), redo: () => go("questions", "", "", "mistakes"), coursework: () => go("coursework"),
      papers: () => go("papers"), notes: () => Study.openResources(subject), log: () => Study.openLog(subject),
      cards: () => Study.openReview(subject), drill: () => go("questions", weak.topic),
    };
    $("prHome").querySelectorAll("[data-act]").forEach(b => b.onclick = acts[b.dataset.act]);
    if ($("prResume")) $("prResume").onclick = () => { subject = live.subject; go("mock"); };
  }


  // ---------- study for a test ----------
  const TOOL = { cards: "Flashcards", questions: "Question bank", blurt: "Blurt", feynman: "Explain it simply", mock: "Mock exam" };
  const fmtDay = (ms, now) => { const k = localDateKey(ms); return k === localDateKey(now) ? "Today" : k === localDateKey(now + 86400000) ? "Tomorrow" : new Date(ms).toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "short" }); };
  const inDays = d => d === 0 ? "today" : d === 1 ? "tomorrow" : `in ${d} days`;
  function allTests(now) {
    const cal = upcomingTests(Study.CAL, Study.graded(), now, 45);
    const own = (P().customTests || []).filter(t => t.at > now - 3600e3).map(t => ({ ...t, days: Math.max(0, Math.round((new Date(t.at).setHours(0, 0, 0, 0) - new Date(now).setHours(0, 0, 0, 0)) / 86400000)), own: true }));
    return [...cal, ...own].sort((a, b) => a.at - b.at);
  }
  let showAllT = false;
  function drawPrep() {
    const now = Date.now(), tests = allTests(now);
    P().prep = P().prep || {}; P().customTests = P().customTests || [];
    if (!prepUid) {
      const subs = Study.graded();
      $("prepBody").innerHTML = `
        ${tests.length ? `<div class="tlist">${tests.map(t => `<button type="button" class="trow testrow" data-u="${esc(t.uid)}">
          <span><b>${esc(t.title)}</b><span class="small muted"> · ${esc(t.subject ? Study.subName(t.subject) : "subject unknown")}</span></span>
          <span class="row"><span class="need ${t.kind === "summative" ? "required" : "recommended"}">${t.kind === "summative" ? "Summative" : "Formative"}</span><span class="small num ${t.days <= 2 ? "soonred" : "muted"}">${fmtDay(t.at, now)}, ${inDays(t.days)}</span></span></button>`).join("")}</div>`
          : `<div class="calm">No tests found in your calendar for the next 45 days. Add one below.</div>`}
        <details class="panel" style="margin-top:18px"${tests.length ? "" : " open"}><summary style="cursor:pointer;font-weight:600">Add a test that isn't in your calendar</summary>
          <div class="grid2" style="margin-top:12px">
            <label class="f">Subject<select id="ctSub">${subs.map(x => `<option value="${esc(x.id)}" ${x.id === subject ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select></label>
            <label class="f">Date<input type="date" id="ctDate"></label>
            <label class="f">What's it on?<input id="ctTitle" placeholder="Unit test: kinematics and forces"></label>
            <label class="f">Kind<select id="ctKind"><option value="summative">Summative (counts)</option><option value="formative">Formative (practice)</option></select></label>
          </div>
          <div class="row" style="margin-top:10px"><button class="btn" type="button" id="ctAdd">Add and plan</button><span class="msg" id="ctMsg"></span></div></details>`;
      $("prepBody").querySelectorAll("[data-u]").forEach(b => b.onclick = () => go("prep", b.dataset.u));
      $("ctAdd").onclick = () => {
        const d = $("ctDate").value, title = $("ctTitle").value.trim();
        if (!d || !title) { Study.msg($("ctMsg"), "Add the date and what it's on.", true); return; }
        const [y, m, dd] = d.split("-").map(Number), at = new Date(y, m - 1, dd, 9).getTime();
        if (at < now - 86400000) { Study.msg($("ctMsg"), "That date has passed.", true); return; }
        const t = { uid: "own:" + Study.uid(), title, subject: $("ctSub").value, at, kind: $("ctKind").value, description: "", url: "" };
        P().customTests.push(t); Study.save(); go("prep", t.uid);
      };
      return;
    }
    const test = tests.find(t => t.uid === prepUid);
    if (!test) { $("prepBody").innerHTML = `<div class="calm">That test isn't in your calendar any more (it may have passed). <button class="x" type="button" id="prepAll">See all tests</button></div>`; $("prepAll").onclick = () => go("prep", ""); return; }
    const cfg = P().prep[test.uid] = P().prep[test.uid] || { done: {} };
    if (!cfg.subject) cfg.subject = test.subject || null;
    if (!cfg.subject) {
      $("prepBody").innerHTML = `<div class="panel"><h2 style="margin-top:0">${esc(test.title)}</h2><p>Which subject is this test for?</p>
        <div class="subjpick">${Study.graded().map(x => `<button type="button" data-ps="${esc(x.id)}">${esc(x.name)}</button>`).join("")}</div></div>`;
      $("prepBody").querySelectorAll("[data-ps]").forEach(b => b.onclick = () => { cfg.subject = b.dataset.ps; Study.save(); drawPrep(); });
      return;
    }
    subject = cfg.subject; sidebar();
    const names = topicsOf(subject);
    if (!cfg.topics || !cfg.topics.length) {
      const found = detectTestTopics(test.title + "\n" + test.description, names, SUBTOPICS[subject]);
      cfg.topics = found.length ? found : names.slice(); cfg.guess = found.length ? "found" : "none";
    }
    if (!cfg.minutes) cfg.minutes = [30, 45, 60, 90].includes(Study.S.profile.plan?.minutes) ? Study.S.profile.plan.minutes : 60;
    const prog = t => topicProgress(all, P(), Study.S.sessions, subject, t, subsOf(subject, t));
    const info = cfg.topics.filter(t => names.includes(t)).map(t => ({ topic: t, conf: P().confidence[subject + "|" + t] || 0, score: prog(t).score }));
    const cardsDue = dueCards(Study.S.cards, now, subject, Study.S).length;
    const plan = prepPlan({ now, testAt: test.at, topics: info, minutes: cfg.minutes, cardsDue });
    const needOf = Object.fromEntries(plan.order.map(t => [t.topic, t.need]));
    const needLabel = n => n >= 0.6 ? ["High", "low"] : n >= 0.35 ? ["Medium", "mid"] : ["Low", "good"];
    const key = (day, st) => localDateKey(day) + "|" + st.tool + "|" + st.topic;
    const total = plan.sessions.flatMap(s => s.steps), doneN = total.filter((st, i) => cfg.done[key(plan.sessions.find(s => s.steps.includes(st)).day, st)]).length;
    $("prepBody").innerHTML = `
      <div class="panel testcard">
        <div class="row" style="gap:10px"><span class="need ${test.kind === "summative" ? "required" : "recommended"}">${test.kind === "summative" ? "Summative: required" : "Formative: recommended"}</span>
          <span class="small muted">${esc(Study.subName(subject))}</span>${test.own ? `<button class="x small" type="button" id="ctDel" style="margin-left:auto">Remove this test</button>` : ""}</div>
        <h2 style="margin:6px 0 2px">${esc(test.title)}</h2>
        <div class="tdate"><b>${fmtDay(test.at, now)}</b>${test.own || test.allDay ? "" : ", " + new Date(test.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })} · <span class="${test.days <= 2 ? "soonred" : ""}">${inDays(test.days)}</span></div>
        ${test.description ? `<details class="tdesc"><summary class="small muted">Details from your teacher</summary><div class="small">${esc(test.description.slice(0, 1200))}</div></details>` : ""}
        ${test.url ? `<a class="btn ghost sm" href="${esc(test.url)}" target="_blank" style="justify-self:start">Open in ${/managebac/.test(test.url) ? "ManageBac" : "Classroom"}</a>` : ""}
      </div>

      <h3 style="margin-top:26px">Topics on this test</h3>
      <p class="small muted" style="margin-top:0">${cfg.guess === "found" ? "Ascent picked these from the test's title and details. " : cfg.guess === "none" ? "Ascent couldn't tell the topics from the title, so everything is ticked. " : ""}Tick what's on it, and rate how sure you feel: the plan uses both, plus your scores.</p>
      <div class="tcards">${names.filter(t => showAllT || cfg.topics.includes(t)).map(t => { const on = cfg.topics.includes(t), n = needOf[t]; const pr = prog(t); return `<div class="tcard prepT ${on ? "" : "off"}"><div class="thead" style="cursor:default">
        <input type="checkbox" data-pt="${esc(t)}" ${on ? "checked" : ""} aria-label="On the test">
        <span class="tn">${esc(t)}${on && n !== undefined ? ` <span class="pct ${needLabel(n)[1]}">${needLabel(n)[0]} priority</span>` : ""}</span>${dots(subject + "|" + t)}${bar(pr.score)}</div></div>`; }).join("")}</div>
      ${names.length > cfg.topics.length ? `<button type="button" class="x small" id="prepAllT" style="margin-top:6px">${showAllT ? "Hide the other topics" : `Add another topic (${names.length - cfg.topics.length} more)`}</button>` : ""}

      <div class="row" style="margin:28px 0 10px;justify-content:space-between;align-items:end">
        <div><h3 style="margin:0">Your plan until the test</h3><div class="small muted">${plan.sessions.length} session${plan.sessions.length === 1 ? "" : "s"}, ${plan.sessions.length * cfg.minutes} minutes${doneN ? `, ${doneN} of ${total.length} steps done` : ""}</div></div>
        <div class="row"><span class="small muted">Per day</span><div class="seg" id="prepMin">${[30, 45, 60, 90].map(m => `<button type="button" data-m="${m}" aria-pressed="${m === cfg.minutes}">${m} min</button>`).join("")}</div></div>
      </div>
      ${plan.dropped.length ? `<div class="note warn">Not enough time for ${plan.dropped.map(esc).join(", ")}. More minutes a day would fit them in.</div>` : ""}
      <div class="sessions">${plan.sessions.map(s => `<div class="sess"><div class="sday"><b>${fmtDay(s.day, now)}</b><span class="small muted">${s.minutes} min</span></div>
        ${s.steps.map(st => { const k = key(s.day, st), d = !!cfg.done[k]; return `<div class="step ${d ? "done" : ""}">
          <span class="tool t-${st.tool}">${TOOL[st.tool]}</span>
          <span class="sinfo"><span>${st.topic ? esc(st.topic) : st.tool === "mock" ? "All the test's topics" : "Due cards"}</span><span class="small muted">${esc(st.why)}</span></span>
          <span class="small muted num">${st.minutes} min</span>
          <button type="button" class="btn sm" data-start="${esc(st.tool)}" data-t="${esc(st.topic)}">Start</button>
          <input type="checkbox" data-done="${esc(k)}" ${d ? "checked" : ""} aria-label="Done"></div>`; }).join("")}</div>`).join("")}</div>
      <details class="small muted" style="margin-top:16px"><summary>How is this worked out?</summary>
        <p>Each topic gets a priority from how sure you feel and how you've actually scored. A topic you've never checked counts as medium, even if you feel fine. The weakest topics come first.</p>
        <p>Shaky topics start with <b>Explain it simply</b>, to rebuild the idea, then questions. Topics without scores start with questions, to find out where you are. Strong ones just get a quick blurt.</p>
        <p>Weak topics come back a session or more later (spacing), and the last session before the test is a timed mock on everything. Every session starts with your due flashcards.</p></details>`;
    $("prepBody").querySelectorAll("[data-pt]").forEach(c => c.onchange = () => {
      const set = new Set(cfg.topics); c.checked ? set.add(c.dataset.pt) : set.delete(c.dataset.pt);
      cfg.topics = names.filter(t => set.has(t)); if (!cfg.topics.length) cfg.topics = [c.dataset.pt], c.checked = true;
      Study.save(); drawPrep();
    });
    $("prepBody").querySelectorAll("[data-conf]").forEach(b => b.onclick = () => {
      const k = b.closest("[data-ck]").dataset.ck, v = +b.dataset.conf, c = P().confidence;
      if (c[k] === v) delete c[k]; else c[k] = v; Study.save(); drawPrep();
    });
    if ($("prepAllT")) $("prepAllT").onclick = () => { showAllT = !showAllT; drawPrep(); };
    $("prepMin").onclick = e => { const b = e.target.closest("[data-m]"); if (b) { cfg.minutes = +b.dataset.m; Study.save(); drawPrep(); } };
    $("prepBody").querySelectorAll("[data-done]").forEach(c => c.onchange = () => { c.checked ? cfg.done[c.dataset.done] = Date.now() : delete cfg.done[c.dataset.done]; Study.save(); drawPrep(); });
    $("prepBody").querySelectorAll("[data-start]").forEach(b => b.onclick = () => {
      const tool = b.dataset.start, t = b.dataset.t;
      if (tool === "cards") { Study.openReview(subject); return; }
      backTo = test.uid; const keep = backTo;
      if (tool === "mock") { mkTopics = { subject, on: new Set(cfg.topics.filter(x => all.some(q => q.subject === subject && q.topic === x))) }; go("mock"); }
      else go(tool, t);
      backTo = keep; frame();
    });
    if ($("ctDel")) $("ctDel").onclick = e => {
      if (!e.target.dataset.armed) { e.target.dataset.armed = 1; e.target.textContent = "Remove? Click again"; return; }
      P().customTests = P().customTests.filter(x => x.uid !== test.uid); delete P().prep[test.uid]; Study.save(); go("prep", "");
    };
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
        (() => { const o = objectiveCoverage(P().objectives?.[ckey(t)], P().covered?.[ckey(t)]); return o.total ? `Objectives ${o.done}/${o.total} shown` : ""; })(),
        r?.state === "verified" ? "Ranked ✓ recently" : r?.state === "stale" ? "Ranked, needs re-checking" : "",
      ].filter(Boolean);
      return `<div class="tcard ${isOpen ? "open" : ""} ${gap ? "gap-" + gap : ""}">
        <div class="thead" data-open="${esc(t)}" role="button" tabindex="0" aria-expanded="${isOpen}">
          <span class="chev">${subs.length ? "›" : ""}</span><span class="tn">${esc(t)}</span>${dots(ckey(t))}${bar(p.score)}
        </div>
        ${isOpen ? `<div class="tbody">
          <div class="small muted">${stats.join(" · ")}</div>
          ${gap === "over" ? `<div class="note warn">You feel ${CONF[c - 1].toLowerCase()} here, but your results average ${p.score}%. Do some questions to check.</div>` : gap === "under" ? `<div class="note good">Your results average ${p.score}%: you know this better than you think.</div>` : ""}
          <div class="row"><button type="button" class="btn ghost sm" data-go="questions" data-t="${esc(t)}">Questions</button><button type="button" class="btn ghost sm" data-go="blurt" data-t="${esc(t)}">Blurt</button><button type="button" class="btn ghost sm" data-go="feynman" data-t="${esc(t)}">Explain</button><button type="button" class="btn ghost sm" data-go="teach" data-t="${esc(t)}">Teach</button></div>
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
  // With an AI key, "Mark it" sends your answer (and a photo of your working, if any) to be marked
  // against the mark scheme; the marks it gives come pre-ticked, with a reason for each, and you
  // can still change any of them. Long answers are marked with markbands instead. A tutor under
  // each question gives hints without giving the answer away, and explains fully once marked.
  AscentAI.useKeys(() => (Study.S && Study.S.extra && Study.S.extra.ai) || {});
  let cur = null, stage = "answer", skip = [], genBusy = false, queue = [];
  const subjOf = id => Study.subjects().find(x => x.id === id) || { name: id };
  // which kinds of question AI writes for a subject: short (mark points), long (markbands) or both
  const LONG_ONLY = ["english", "french", "tok"], BOTH = ["geo"];
  const kindsFor = sid => LONG_ONLY.includes(sid) ? ["long"] : BOTH.includes(sid) ? ["short", "long"] : ["short"];
  const isBand = q => q && q.kind === "band";
  async function photoOf(file) {
    const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(file); });
    // big phone photos are shrunk to 1600 px, which is plenty to read handwriting
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = no; i.src = url; });
    const k = Math.min(1, 1600 / Math.max(img.width, img.height)), c = document.createElement("canvas");
    c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
    c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
    const small = c.toDataURL("image/jpeg", 0.85);
    return { type: "image/jpeg", data: small.split(",")[1], url: small };
  }
  // AI writes new questions for a topic; with `focus`, aimed at those gaps. Returns the new ids.
  async function writeQuestions(sid, t, kind, n, focus) {
    const s = subjOf(sid), opts = { subject: sid, subjectName: s.name, level: s.level, topic: t, subtopics: subsOf(sid, t).map(x => x[0]), n, focus,
      existing: all.filter(q => q.subject === sid && q.topic === t).map(q => q.text) };
    const list = kind === "long" ? await AscentAI.writeLong(opts) : await AscentAI.write(opts);
    const ids = [];
    for (const q of list) { const id = "own:" + Study.uid(); ids.push(id); P().own.push({ id, subject: sid, topic: t, ...q, ai: true, made: Date.now() }); }
    refreshBank(); Study.save();
    return ids;
  }
  function genHtml() {
    const t = topic || cur?.topic;
    if (!t || qsrc === "mistakes") return "";
    const label = k => k === "long" ? `✦ Write 3 long-answer questions on ${esc(t)}` : `✦ Write 5 new questions on ${esc(t)}`;
    return `<div class="row aigen">${kindsFor(subject).map(k => `<button class="btn ghost sm" type="button" data-gen="${k}" ${genBusy ? "disabled" : ""}>${genBusy ? "Writing questions…" : label(k)}</button>`).join("")}<span class="mksg" id="qGenMsg"></span></div>`;
  }
  function wireGen() {
    $("prQ").querySelectorAll("[data-gen]").forEach(b => b.onclick = async () => {
      const t = topic || cur?.topic, kind = b.dataset.gen;
      if (!AscentAI.ready()) { Study.msg($("qGenMsg"), "Add a free Gemini key in Settings → AI first.", true); return; }
      genBusy = true; $("prQ").querySelectorAll("[data-gen]").forEach(x => { x.disabled = true; x.textContent = "Writing questions…"; });
      try {
        const ids = await writeQuestions(subject, t, kind, kind === "long" ? 3 : 5);
        genBusy = false; queue = ids.slice(); if (stage === "answer") cur = null;
        drawQuestion(); Study.msg($("qGenMsg"), `Added ${ids.length} question${ids.length === 1 ? "" : "s"} on ${t}. If one looks wrong, click "This question is wrong" to delete it.`);
      } catch (e) { genBusy = false; drawQuestion(); Study.msg($("qGenMsg"), e.message, true); }
    });
  }
  // the next question: one AI just wrote for you, a mistake due for a redo, or the bank's pick
  function pickQuestion() {
    queue = queue.filter(id => all.some(q => q.id === id) && !flagged().includes(id));
    if (queue.length) return all.find(q => q.id === queue[0]);
    if (qsrc === "mistakes") {
      const list = mistakeLog(all, P().attempts, flagged(), Date.now(), subject).filter(x => !topic || x.q.topic === topic);
      const due = list.filter(x => x.due), pool = (due.length ? due : list).filter(x => !skip.includes(x.q.id));
      return (pool[0] || (due.length ? due : list)[0])?.q || null;
    }
    return nextQuestion(all, P().attempts, { subject, topic, sub: qsub, flagged: flagged(), skip });
  }
  const done = () => { queue = queue.filter(id => id !== cur.id); skip = [...skip.slice(-5), cur.id]; cur = null; };
  function drawQuestion() {
    if (!cur || cur.subject !== subject || (topic && cur.topic !== topic && !queue.includes(cur.id)) || (qsub && cur.sub !== qsub)) { cur = pickQuestion(); stage = "answer"; }
    if (!cur) {
      if (qsrc === "mistakes") {
        $("prQ").innerHTML = `<div class="calm">No mistakes to redo${topic ? " on " + esc(topic) : ""}. Every question you lose marks on lands here, and comes back the next day until you get full marks.</div>`;
        return;
      }
      const others = [...new Set(all.filter(q => q.subject === subject && !flagged().includes(q.id)).map(q => q.topic))];
      $("prQ").innerHTML = `<div class="calm">No questions ${topic ? "on " + esc(topic) + " " : "for this subject "}yet.${others.length ? ` There are some on ${others.slice(0, 4).map(esc).join(", ")}.` : ""} You can add your own below${topic ? ", or have AI write some" : ", or pick a topic and have AI write some"}.</div>${genHtml()}`;
      wireGen();
      return;
    }
    const last = latestAttempts(P().attempts)[cur.id], band = isBand(cur);
    const mist = qsrc === "mistakes" && last ? `<p class="small muted" style="margin:0">Redo: you got ${last.got}/${last.of} on ${fmtDate(last.at)}.</p>` : "";
    const head = `<div class="qmeta"><span class="tag ct" tabindex="0" data-tip="${esc(ctTip(cur.command))}">${esc(cur.command)}</span><span class="muted">${esc(cur.topic)}</span>${cur.ai ? '<span class="tag" title="Written by AI. Check the mark scheme makes sense.">AI-written</span>' : cur.own ? '<span class="tag">Yours</span>' : ""}${band ? '<span class="tag">Long answer</span>' : ""}<span class="num marks">[${cur.marks} mark${cur.marks === 1 ? "" : "s"}]</span></div>
      <div class="qtext">${ctWrap(esc(cur.text))}</div>${mist || (last ? `<p class="small muted" style="margin:0">Last time: ${last.got}/${last.of} on ${fmtDate(last.at)}</p>` : "")}`;
    if (stage === "answer" || stage === "marking") {
      const marking = stage === "marking", ai = AscentAI.ready();
      $("prQ").innerHTML = `<div class="panel qcard">${head}
        <textarea id="qAns" class="${band ? "long" : ""}" placeholder="${band ? "Write your answer in full: plan first, then paragraphs. Use the command term." : "Work it out here, or on paper and add a photo. Show your method: marks are for steps, not just the answer."}" ${marking ? "disabled" : ""}></textarea>
        ${cur.photo ? `<div class="qphoto"><img src="${cur.photo.url}" alt="Your working"><button class="x small" type="button" id="qPhotoX" ${marking ? "disabled" : ""}>Remove photo</button></div>` : ""}
        <div class="row"><button class="btn${ai ? " red" : ""}" type="button" id="qShow" ${marking ? "disabled" : ""}>${marking ? "Marking…" : ai ? "Mark it" : "Mark it myself"}</button>
          ${ai && !marking ? `<button class="btn ghost" type="button" id="qSelf">Mark it myself</button>` : ""}
          ${band ? "" : `<label class="btn ghost" ${marking ? 'aria-disabled="true"' : ""}>${cur.photo ? "Change photo" : "Add photo of working"}<input type="file" id="qPhoto" accept="image/*" hidden ${marking ? "disabled" : ""}></label>`}
          <button class="btn ghost" type="button" id="qSkip" ${marking ? "disabled" : ""}>Skip</button><span class="mksg" id="qMsg"></span></div>
        ${ai ? `<div id="qTutor"></div>` : `<p class="small muted" style="margin:0">Add a free AI key in Settings → AI and Ascent marks it for you, and gives hints when you're stuck.</p>`}</div>${genHtml()}`;
      $("qAns").value = cur.answer || "";
      wireGen(); drawTutor();
      if (marking) return;
      const keep = () => { cur.answer = $("qAns").value; };
      $("qAns").oninput = keep;
      if ($("qPhoto")) $("qPhoto").onchange = async e => {
        const f = e.target.files[0]; if (!f) return;
        try { keep(); cur.photo = await photoOf(f); drawQuestion(); } catch { Study.msg($("qMsg"), "Couldn't read that image.", true); }
      };
      if ($("qPhotoX")) $("qPhotoX").onclick = () => { keep(); cur.photo = null; drawQuestion(); };
      $("qSkip").onclick = () => { done(); drawQuestion(); };
      if ($("qSelf")) $("qSelf").onclick = () => { keep(); cur.mk = null; cur.mkErr = ""; stage = "mark"; drawQuestion(); };
      $("qShow").onclick = async () => {
        keep();
        if (!ai) { stage = "mark"; drawQuestion(); return; }
        if (!cur.answer.trim() && !cur.photo) { Study.msg($("qMsg"), "Write an answer or add a photo first.", true); return; }
        const q = cur; stage = "marking"; drawQuestion();
        try {
          const name = subjOf(q.subject).name;
          q.mk = band ? await AscentAI.markLong(q, q.answer, { subjectName: name }) : await AscentAI.mark(q, q.answer, { subjectName: name, images: q.photo ? [q.photo] : [] });
          q.mkErr = "";
        } catch (e) { q.mk = null; q.mkErr = e.message; }
        if (cur !== q) return;                    // moved on while it was marking
        stage = "mark"; drawQuestion();
      };
      return;
    }
    const r = cur.mk;
    const fb = band ? bandMarkHtml(cur, r) : `${r ? `<div class="aifb"><b>AI marked this ${r.got}/${cur.marks}.</b> ${esc(r.summary)}<div class="small muted">Untick or tick anything you think it got wrong. Your ticks are what's saved.</div></div>`
          : `<div class="small muted">Tick each mark you earned. M = method, A = answer, R = reasoning.</div>`}
      ${msHtml(cur, "q", r)}`;
    $("prQ").innerHTML = `<div class="panel qcard">${head}
      ${cur.answer?.trim() ? `<div class="yours"><div class="small muted">Your answer</div>${esc(cur.answer)}</div>` : ""}
      ${cur.photo ? `<div class="qphoto"><img src="${cur.photo.url}" alt="Your working"></div>` : ""}
      ${cur.mkErr ? `<div class="calm">Couldn't mark it with AI: ${esc(cur.mkErr)} Mark it yourself below.</div>` : ""}
      ${fb}
      ${r && r.tip ? `<div class="aitip"><b>Tip</b> ${esc(r.tip)}</div>` : ""}
      <div class="row"><span class="num score-big" id="qScore">0/${cur.marks}</span><button class="btn" type="button" id="qSave">Save and next</button>
        ${r ? `<button class="btn ghost" type="button" id="qRetry">Try it again</button>` : ""}
        <button class="x small" type="button" id="qFlag">${cur.own ? "Delete this question" : "This question is wrong"}</button></div>
      ${AscentAI.ready() ? `<div id="qTutor"></div>` : ""}</div>${genHtml()}`;
    wireGen(); drawTutor();
    const sum = () => band ? Math.max(0, Math.min(cur.marks, Math.round(+$("qMark").value || 0))) : $("prQ").querySelectorAll(".mks input:checked").length;
    const show = () => $("qScore").textContent = `${sum()}/${cur.marks}`;
    if (band) $("qMark").oninput = show; else $("prQ").querySelectorAll(".mks input").forEach(i => i.onchange = show);
    show();
    $("qSave").onclick = () => {
      const got = sum(), ai = r ? (band ? r.mark : r.got) : null;
      P().attempts.push({ q: cur.id, got, of: cur.marks, at: Date.now(), ...(r ? { by: "ai", ai } : {}) });
      Study.S.activity.practice = Study.S.activity.practice || {}; Study.S.activity.practice[localDateKey(Date.now())] = 1;
      if (got < cur.marks && qsrc !== "mistakes") Study.setStatus("Saved. It's in your mistakes log: it'll come back tomorrow.");
      done(); Study.save(); Study.render(); drawQuestion();
    };
    if ($("qRetry")) $("qRetry").onclick = () => { cur.mk = null; cur.mkErr = ""; stage = "answer"; drawQuestion(); };
    $("qFlag").onclick = e => flag(cur, () => { queue = queue.filter(id => id !== cur?.id); cur = null; drawQuestion(); }, e.target);
  }
  // long answers: the markbands, with the AI's band picked out, and a mark you can change
  function bandMarkHtml(q, r) {
    const inBand = b => r && r.band && b.range.replace(/\s/g, "") === r.band.replace(/\s/g, "");
    const list = (t, xs) => xs && xs.length ? `<div><b>${t}</b><ul>${xs.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>` : "";
    return `${r ? `<div class="aifb"><b>AI marked this ${r.mark}/${q.marks}${r.band ? ` (band ${esc(r.band)})` : ""}.</b> ${esc(r.why)}${list("What earned marks", r.strengths)}${list("To reach the next band", r.improve)}
        <div class="small muted">Change the mark if you think it's off. Your mark is what's saved.</div></div>` : `<div class="small muted">Read the bands, decide which fits your answer best, then give it a mark.</div>`}
      <div class="bands">${q.bands.map(b => `<div class="bandrow ${inBand(b) ? "on" : ""}"><span class="num">${esc(b.range)}</span><span>${esc(b.desc)}</span></div>`).join("")}</div>
      ${q.points.length ? `<details class="more"><summary>What a strong answer includes</summary><ul class="plain">${q.points.map(p => `<li>${esc(p)}</li>`).join("")}</ul></details>` : ""}
      <label class="row small">Your mark <input type="number" id="qMark" min="0" max="${q.marks}" value="${r ? r.mark : 0}" style="width:80px"> / ${q.marks}</label>`;
  }
  // ---------- the tutor under a question ----------
  const TUTOR_ASKS = { hint: "Give me a hint.", steps: "Break it down: what steps do I need?", simple: "Explain the idea behind this simply.", why: "Why did I lose the marks I lost?", solve: "Show me the full worked solution." };
  const TUTOR_LABEL = { hint: "Hint", steps: "Break it down", simple: "Explain it simply", why: "Why did I lose marks?", solve: "Full solution" };
  const tutorLabel = k => k === "solve" && isBand(cur) ? "Top-band plan" : TUTOR_LABEL[k];
  let tutorBusy = false;
  function drawTutor() {
    const box = $("qTutor"); if (!box || !cur) return;
    const marked = stage === "mark", chat = cur.chat || [];
    const chips = marked ? ["why", "solve", "simple"] : ["hint", "steps", "simple"];
    box.innerHTML = `<div class="tutor">
      ${chat.length ? `<div class="tmsgs">${chat.map(m => `<div class="tmsg ${m.role === "model" ? "ai" : "me"}">${esc(m.text)}</div>`).join("")}${tutorBusy ? `<div class="tmsg ai muted">Thinking…</div>` : ""}</div>` : ""}
      <div class="row tchips">${chips.map(k => `<button type="button" class="tchip" data-ask="${k}" ${tutorBusy ? "disabled" : ""}>${tutorLabel(k)}</button>`).join("")}
        <input id="tAsk" placeholder="${marked ? "Ask about the answer…" : "Stuck? Ask about this question…"}" ${tutorBusy ? "disabled" : ""}><button class="btn ghost sm" type="button" id="tSend" ${tutorBusy ? "disabled" : ""}>Ask</button></div></div>`;
    const send = async text => {
      if (!text.trim() || tutorBusy) return;
      const q = cur, ans = $("qAns") ? $("qAns").value : q.answer;
      if ($("qAns")) q.answer = ans;
      q.chat = [...(q.chat || []), { role: "user", text: text.trim() }]; tutorBusy = true; drawTutor();
      const r = q.mk, marking = !r ? "" : isBand(q) ? `${r.mark}/${q.marks}: ${r.why}` : `${r.got}/${q.marks}. Lost: ${q.points.filter((_, i) => !r.hits[i]).join("; ")}`;
      try { const reply = await AscentAI.tutor(q, q.chat, { subjectName: subjOf(q.subject).name, stage: stage === "mark" ? "marked" : "answer", answer: ans, marking }); q.chat.push({ role: "model", text: reply.trim() }); }
      catch (e) { q.chat.push({ role: "model", text: "(Couldn't answer: " + e.message + ")" }); }
      tutorBusy = false; if (cur === q) drawTutor();
    };
    box.querySelectorAll("[data-ask]").forEach(b => b.onclick = () => send(b.dataset.ask === "solve" && isBand(cur) ? "Show me a plan of what a top-band answer would include." : TUTOR_ASKS[b.dataset.ask]));
    $("tSend").onclick = () => send($("tAsk").value);
    $("tAsk").onkeydown = e => { if (e.key === "Enter") { e.preventDefault(); send($("tAsk").value); } };
    const m = box.querySelector(".tmsgs"); if (m) m.scrollTop = m.scrollHeight;
  }
  // the mark points as tick boxes; with an AI marking, its marks come ticked, each with its reason
  function msHtml(q, key, r) {
    return `<div class="mks">${q.points.map((p, i) => `<label class="${r ? (r.hits[i] ? "ai-yes" : "ai-no") : ""}"><input type="checkbox" data-k="${esc(key)}" data-i="${i}" ${r && r.hits[i] ? "checked" : ""}><span>${esc(p)}${r && r.why[i] ? `<span class="why">${esc(r.why[i])}</span>` : ""}</span></label>`).join("")}</div>`;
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
        <div class="qtext">${ctWrap(esc(q.text))}</div><textarea data-a="${esc(q.id)}" placeholder="Your answer">${esc(live.answers[q.id] || "")}</textarea></div>`).join("")}</div>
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
        <div class="qtext">${ctWrap(esc(q.text))}</div>${live.answers[q.id]?.trim() ? `<div class="yours">${esc(live.answers[q.id])}</div>` : `<div class="small muted">No answer written here.</div>`}
        ${msHtml(q, q.id, live.ai?.[q.id])}${live.ai?.[q.id]?.tip ? `<div class="aitip"><b>Tip</b> ${esc(live.ai[q.id].tip)}</div>` : ""}<button class="x small" type="button" data-fl="${esc(q.id)}">This question is wrong</button></div>`).join("")}
      ${AscentAI.ready() ? `<div class="row"><button class="btn" type="button" id="mkAi">${live.ai ? "Mark the rest with AI" : "Mark it with AI"}</button><span class="mksg" id="mkAiMsg">${live.ai ? "AI marks are ticked. Change any you disagree with." : ""}</span></div>` : ""}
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
    // marks the answered questions one at a time (the free tiers allow only a few requests a minute)
    if ($("mkAi")) $("mkAi").onclick = async () => {
      const b = $("mkAi"); b.disabled = true; live.ai = live.ai || {};
      const todo = qs.filter(q => !flagged().includes(q.id) && !live.ai[q.id] && live.answers[q.id]?.trim());
      if (!todo.length) { Study.msg($("mkAiMsg"), "Nothing left to mark: questions with no answer get no marks.", true); b.disabled = false; return; }
      let done = 0, err = "";
      for (const q of todo) {
        if (!$("mkAi")) return;                   // left the page
        $("mkAiMsg").textContent = `Marking ${done + 1} of ${todo.length}…`;
        try {
          const r = await AscentAI.mark(q, live.answers[q.id], { subjectName: subjOf(live.subject).name });
          live.ai[q.id] = r; live.marks[q.id] = r.hits.map((h, i) => h ? i : -1).filter(i => i >= 0); done++; Study.save();
        } catch (e) { err = e.message; break; }
      }
      if (P().live !== live) return;
      drawMock();
      if (err) Study.msg($("mkAiMsg"), `Marked ${done}. Stopped: ${err}`, true);
    };
    $("mkLog").onclick = () => {
      const t = tally(), now = Date.now(); if (!t.of) return;
      const ranked = $("mkLogRanked").checked, topics = [...new Set(qs.map(q => q.topic))];
      const s = Study.logSession({ subject: live.subject, kind: ranked ? "ranked" : "unrated", source: `Mock exam: ${topics.length > 2 ? topics.length + " topics" : topics.join(", ")}`, score: t.got, max: t.of, markedBy: live.ai ? "ai" : "self", minutes: live.used, topics, at: now, mock: true });
      for (const q of qs) if (!flagged().includes(q.id)) P().attempts.push({ q: q.id, got: (live.marks[q.id] || []).length, of: q.marks, at: now, mock: true });
      P().mocks.push({ id: s.id, at: now, subject: live.subject, score: t.got, max: t.of, minutes: live.minutes, used: live.used, ranked, n: qs.length });
      P().live = null; Study.save(); Study.render(); drawMock();
      Study.setStatus(`Logged ${Math.round(100 * t.got / t.of)}%${ranked ? ", ranked" : ""}.`);
    };
  }

  // ---------- key points ----------
  // what Blurt, Feynman and Teach check against: your own list, else the topic's learning
  // objectives (written once by AI), else Ascent's built-in key points
  const objectivesOf = (sid, t) => (P().objectives || {})[sid + "|" + t] || [];
  const points = () => {
    if ((P().points || {})[subject + "|" + topic]?.length) return keyPointsFor(KEY_POINTS, P().points, subject, topic);
    const o = objectivesOf(subject, topic);
    return o.length ? objectivePoints(o) : keyPointsFor(KEY_POINTS, P().points, subject, topic);
  };
  // remember which points a blurt, explanation or teaching session showed you know
  function markCovered(pts, hits) {
    const k = subject + "|" + topic, c = (P().covered = P().covered || {});
    c[k] = c[k] || {};
    pts.forEach(([, p], i) => { if (hits[i]) c[k][p] = Date.now(); });
  }
  // the learning objectives list in the "Learning objectives" panel
  let objBusy = false;
  function drawObjectives() {
    const list = objectivesOf(subject, topic), cov = (P().covered || {})[subject + "|" + topic] || {};
    const subs = [...new Set(list.map(o => o.sub || ""))];
    const custom = (P().points || {})[subject + "|" + topic]?.length;
    $("objList").innerHTML = list.length
      ? `<div class="small muted" style="margin-bottom:6px">${objectiveCoverage(list, cov).done} of ${list.length} shown in a blurt, explanation or teaching session${custom ? ". Your own key points below are used for checking instead." : "."}</div>` +
        subs.map(sn => `${sn ? `<div class="objsub">${esc(sn)}</div>` : ""}<ul class="objs">${list.filter(o => (o.sub || "") === sn).map(o => `<li class="${cov[o.text] ? "done" : ""}"><b>${esc(o.cue)}</b> ${esc(o.text)}</li>`).join("")}</ul>`).join("")
      : `<div class="small muted">No learning objectives for ${esc(topic)} yet.${AscentAI.ready() ? "" : " Add an AI key in Settings → AI to write them."}</div>`;
    $("objGen").textContent = objBusy ? "Writing…" : list.length ? "✦ Rewrite with AI" : "✦ Write learning objectives with AI";
    $("objGen").disabled = objBusy;
    $("objGen").hidden = !AscentAI.ready();
  }
  async function genObjectives(then) {
    if (!AscentAI.ready()) { Study.msg($("objMsg"), "Add a free Gemini key in Settings → AI first.", true); return false; }
    const sid = subject, t = topic, s = subjOf(sid);
    objBusy = true; drawObjectives();
    try {
      const list = await AscentAI.objectives({ subjectName: s.name, level: s.level, topic: t, subtopics: subsOf(sid, t).map(x => x[0]) });
      P().objectives = P().objectives || {}; P().objectives[sid + "|" + t] = list; Study.save();
      objBusy = false; frame(); Study.msg($("objMsg"), `${list.length} objectives for ${t}. Check they match what your teacher covers.`);
      if (then) then();
      return true;
    } catch (e) { objBusy = false; drawObjectives(); Study.msg($("objMsg"), e.message, true); return false; }
  }
  $("objGen").addEventListener("click", () => genObjectives(() => body()));
  $("ptSave").addEventListener("click", () => {
    const list = parsePointLines($("ptText").value);
    if (!list.length) { Study.msg($("ptMsg"), "Write at least one key point, or use the built-in list.", true); return; }
    P().points[subject + "|" + topic] = list; Study.save(); Study.msg($("ptMsg"), `Saved ${list.length} key points for ${topic}.`); body();
  });
  $("ptReset").addEventListener("click", () => { delete P().points[subject + "|" + topic]; Study.save(); frame(); Study.msg($("ptMsg"), "Back to the learning objectives or built-in list."); body(); });
  // The check after a blurt or an explanation: Ascent's guess at what you covered, which you correct.
  function checkHtml(pts, hits) {
    if (!pts.length) return `<div class="calm">No learning objectives or key points for ${esc(topic)} yet, so there's nothing to check against. ${AscentAI.ready() ? `Open "Learning objectives and key points" below and have AI write them, or add your own.` : `Add them in "Learning objectives and key points" below: from your notes, the syllabus or a past mark scheme.`}</div>`;
    return `<div class="small muted">Ascent ticked what it thinks you covered. Untick anything you only half got, and tick anything it missed.</div>
      <div class="mks kp">${pts.map(([c, p], i) => `<label><input type="checkbox" data-kp="${i}" ${hits[i] ? "checked" : ""}><span><b>${esc(c)}</b>${c === p ? "" : ": " + esc(p)}</span></label>`).join("")}</div>`;
  }
  const readHits = el => [...el.querySelectorAll("[data-kp]")].map(i => i.checked);
  function cardsFromMissed(pts, hits) {
    const missed = pts.filter((_, i) => !hits[i] && pts[i][0] !== pts[i][1]);
    return Study.addCards(missed.map(([c, p]) => ({ subject, topic, front: `${topic}: ${c}`, back: p })));
  }

  // With an AI key, a blurt or explanation is also checked by AI: its ticks replace the keyword
  // guess, and it says what you recalled well, what you missed and anything that's wrong.
  async function aiCheck(st, kind, text, redraw) {
    const pts = points();
    if (!AscentAI.ready() || !pts.length || !String(text).trim()) return;
    st.aiBusy = true; st.aiErr = "";
    try {
      const r = await AscentAI.check({ subjectName: subjOf(subject).name, topic, kind, text, points: pts });
      st.hits = r.hits; st.ai = r;
    } catch (e) { st.aiErr = e.message; }
    st.aiBusy = false; redraw(st);
  }
  // "Practise these gaps": AI writes questions on exactly what a blurt, explanation or teaching
  // session missed, and they come up next in Questions
  function missedOf(pts, hits, ai) {
    return [...pts.filter((_, i) => !hits[i]).map(([c, p]) => c === p ? c : `${c}: ${p}`), ...((ai && ai.wrong) || []).map(w => "Misconception to fix: " + w)].slice(0, 8);
  }
  const gapBtn = () => AscentAI.ready() ? `<button class="btn" type="button" data-gaps>✦ Practise these gaps</button>` : "";
  async function practiseGaps(btn, pts, hits, ai) {
    const missed = missedOf(pts, hits, ai);
    if (!missed.length) { Study.setStatus("Nothing missed: no gaps to practise."); return; }
    btn.disabled = true; btn.textContent = "Writing questions on your gaps…";
    try { const ids = await writeQuestions(subject, topic, kindsFor(subject)[0], 3, missed); queue = ids; go("questions", topic); Study.setStatus(`${ids.length} questions on what you missed.`); }
    catch (e) { btn.disabled = false; btn.textContent = "✦ Practise these gaps"; Study.setStatus(e.message, true); }
  }
  // a mind map as an indented outline, so the AI sees which idea hangs off which
  function mapText(nodes) {
    const kids = p => nodes.filter(n => n.p === p);
    const walk = (n, d) => [("  ".repeat(d) + "- " + n.label), ...kids(n.id).flatMap(k => walk(k, d + 1))];
    return nodes.filter(n => !n.p || !nodes.some(m => m.id === n.p)).flatMap(n => walk(n, 0)).join("\n");
  }
  function aiCheckHtml(st) {
    if (st.aiBusy) return `<div class="aifb">AI is checking what you covered… Until then the ticks are Ascent's keyword guess.</div>`;
    if (st.aiErr) return `<div class="calm">Couldn't check it with AI: ${esc(st.aiErr)} The ticks below are Ascent's keyword guess.</div>`;
    const r = st.ai; if (!r) return "";
    const list = (t, xs, cls) => xs.length ? `<div class="${cls}"><b>${t}</b><ul>${xs.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>` : "";
    return `<div class="aifb">${r.summary ? `<p style="margin:0 0 8px">${esc(r.summary)}</p>` : ""}${list("Recalled well", r.good, "ai-good")}${list("Missed", r.missed, "ai-miss")}${list("Not quite right", r.wrong, "ai-wrong")}</div>`;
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
      const done = () => {
        clearInterval(tick); bl.stage = "check"; bl.used = Math.round((Date.now() - bl.start) / 60000);
        const text = bl.nodes.map(n => n.label).join("\n"); bl.hits = matchPoints(text, points());
        aiCheck(bl, "blurt", mapText(bl.nodes), st => { if (bl === st && mode === "blurt") drawBlurt(); });
        drawBlurt();
      };
      $("blDone").onclick = done;
      const upd = () => { const left = bl.end - Date.now(), el = $("blClock"); if (!el) { clearInterval(tick); return; } el.textContent = fmtClock(left); el.classList.toggle("hurry", left < 60000); if (left <= 0) done(); };
      upd(); tick = setInterval(upd, 1000);
      return;
    }
    const pts = points(), saved = bl.saved;
    $("blBody").innerHTML = `<div class="panel" style="display:grid;gap:14px">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(topic)}: how much came back?</h2><span class="num score-big" id="blScore"></span></div>
      <div id="blMap"></div>${aiCheckHtml(bl)}${checkHtml(pts, bl.hits)}
      <div class="row">${saved ? "" : `<button class="btn" type="button" id="blSave">Save blurt</button>`}${gapBtn()}<button class="btn ghost" type="button" id="blCards">Make flashcards from what I missed</button>
        <button class="btn ghost" type="button" id="blNew">Blurt again</button><span class="mksg" id="blMsg"></span></div></div>`;
    mindMap($("blMap"), bl.nodes, false);
    const score = () => { const h = readHits($("blBody")); $("blScore").textContent = pts.length ? `${h.filter(Boolean).length} of ${pts.length}` : ""; return h; };
    $("blBody").querySelectorAll("[data-kp]").forEach(i => i.onchange = score); score();
    if ($("blSave")) $("blSave").onclick = () => {
      const h = score();
      P().blurts.push({ id: Study.uid(), at: bl.start, subject, topic, nodes: bl.nodes, hit: h.filter(Boolean).length, total: pts.length, used: bl.used });
      markCovered(pts, h);
      bl.saved = true; Study.save(); drawBlurt(); drawPast();
    };
    const bg = $("blBody").querySelector("[data-gaps]"); if (bg) bg.onclick = () => practiseGaps(bg, pts, score(), bl.ai);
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
        fy.stage = "check"; fy.hits = matchPoints(fy.text, points()); fy.ai = null;
        aiCheck(fy, "feynman", fy.text, st => { if (fy === st && mode === "feynman") drawFeynman(); });
        drawFeynman();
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
      <div><h3>Did you cover the key ideas?</h3>${aiCheckHtml(fy)}${checkHtml(pts, fy.hits)}</div>
      <div class="row"><button class="btn ghost" type="button" id="fyEdit">Rewrite it simpler</button>${fy.saved ? "" : `<button class="btn" type="button" id="fySave">Save explanation</button>`}
        ${gapBtn()}<button class="btn ghost" type="button" id="fyCards">Make flashcards from the gaps</button><span class="mksg" id="fyMsg"></span></div></div>`;
    const score = () => { const h = readHits($("fyBody")); $("fyScore").textContent = pts.length ? `${h.filter(Boolean).length} of ${pts.length}` : ""; return h; };
    $("fyBody").querySelectorAll("[data-kp]").forEach(i => i.onchange = score); score();
    $("fyEdit").onclick = () => { fy.stage = "write"; fy.saved = false; drawFeynman(); };
    if ($("fySave")) $("fySave").onclick = () => {
      const h = score();
      P().feynman.push({ id: Study.uid(), at: Date.now(), subject, topic, text: fy.text, hit: h.filter(Boolean).length, total: pts.length });
      markCovered(pts, h);
      fy.saved = true; Study.save(); drawFeynman(); drawPast();
    };
    const fg = $("fyBody").querySelector("[data-gaps]"); if (fg) fg.onclick = () => practiseGaps(fg, pts, score(), fy.ai);
    $("fyCards").onclick = () => { const n = cardsFromMissed(pts, score()); Study.msg($("fyMsg"), n ? `Added ${n} card${n === 1 ? "" : "s"} to Review.` : "Nothing new to add.", !n); };
  }

  // ---------- teach it: the Feynman technique as a conversation ----------
  // An AI student asks about one learning objective at a time and pushes back on vague answers.
  // Objectives you explain clearly are ticked; the rest become gaps to practise.
  let tc = null;
  function drawTeach() {
    lock();
    const box = $("tcBody");
    if (!topic) { box.innerHTML = `<div class="calm">Pick a topic to teach.</div>`; return; }
    if (!AscentAI.ready()) { box.innerHTML = `<div class="calm">Teach it needs a free AI key: add one in Settings → AI. Until then, Explain it simply works without one.</div>`; return; }
    if (tc && (tc.topic !== topic || tc.subject !== subject) && !(tc.stage === "chat" && tc.msgs.length > 1)) tc = null;
    if (!tc) {
      const pts = points();
      if (!pts.length) {
        box.innerHTML = `<div class="calm">There are no learning objectives for ${esc(topic)} yet, so there's nothing to teach towards. <button class="btn sm" type="button" id="tcObj">✦ Write them with AI</button></div>`;
        $("tcObj").onclick = () => { $("tcObj").disabled = true; $("tcObj").textContent = "Writing…"; genObjectives(() => drawTeach()); };
        return;
      }
      box.innerHTML = `<div class="panel" style="display:grid;gap:12px"><h2 style="margin:0">Teach ${esc(topic)}</h2>
        <p style="margin:0">A student who knows nothing about ${esc(topic)} will ask you questions, one learning objective at a time (${pts.length} in all). Explain in your own words, with examples. When you're vague, they'll say they're confused. Stop whenever you like: what you covered still counts.</p>
        <div class="row"><button class="btn red" type="button" id="tcStart">Start teaching</button></div></div>`;
      $("tcStart").onclick = () => { tc = { stage: "chat", subject, topic, pts, msgs: [], covered: [], cur: 0, start: Date.now() }; teachTurn(); };
      return;
    }
    const st = tc, pts = st.pts;
    if (st.stage === "chat") {
      const shown = st.msgs.filter(m => !m.hidden);
      box.innerHTML = `<div class="teach">
        <div class="panel tchat">
          <div class="tmsgs big" id="tcMsgs">${shown.map(m => `<div class="tmsg ${m.role === "model" ? "ai" : "me"}">${esc(m.text)}${m.rating ? `<span class="rate-${m.rating}">${{ great: "Clear", good: "OK", unclear: "Unclear", wrong: "Not right" }[m.rating]}</span>` : ""}</div>`).join("")}
            ${st.busy ? `<div class="tmsg ai muted">…</div>` : ""}${st.err ? `<div class="calm">Couldn't get a reply: ${esc(st.err)} <button class="x" type="button" id="tcRetry">Try again</button></div>` : ""}</div>
          ${st.ended ? `<div class="aifb">That's every objective covered${st.covered.length < pts.length ? " that the student could get from you" : ""}. Finish to see how it went.</div>` : ""}
          <textarea id="tcText" placeholder="Explain…" ${st.busy || st.ended ? "disabled" : ""}></textarea>
          <div class="row"><button class="btn${st.ended ? "" : " red"}" type="button" id="tcSend" ${st.busy || st.ended ? "disabled" : ""}>Send</button><span class="small muted">Return sends, Shift+Return for a new line</span>
            <span style="flex:1"></span><button class="btn${st.ended ? " red" : " ghost"}" type="button" id="tcEnd" ${st.busy ? "disabled" : ""}>Finish</button></div>
        </div>
        <div class="panel tobjs"><div class="small muted">Objectives · ${st.covered.length} of ${pts.length}</div>
          <ol>${pts.map(([c], i) => `<li class="${st.covered.includes(i) ? "done" : i === st.cur ? "now" : ""}">${esc(c)}</li>`).join("")}</ol></div>
      </div>`;
      const m = $("tcMsgs"); m.scrollTop = m.scrollHeight;
      const send = () => { const t = $("tcText").value.trim(); if (!t || st.busy) return; st.msgs.push({ role: "user", text: t }); teachTurn(); };
      $("tcSend").onclick = send;
      $("tcText").onkeydown = e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } };
      if (!st.busy && !st.ended) $("tcText").focus();
      if ($("tcRetry")) $("tcRetry").onclick = () => { st.err = ""; teachTurn(); };
      $("tcEnd").onclick = () => {
        const hits = pts.map((_, i) => st.covered.includes(i));
        st.stage = "done"; st.hits = hits;
        if (st.msgs.some(x => x.role === "user" && !x.hidden)) {
          P().teach = P().teach || [];
          P().teach.push({ id: Study.uid(), at: st.start, subject: st.subject, topic: st.topic, hit: hits.filter(Boolean).length, total: pts.length, turns: st.msgs.filter(x => x.role === "user" && !x.hidden).length });
          markCovered(pts, hits); Study.save(); Study.render();
        }
        drawTeach(); drawPast();
      };
      return;
    }
    // done: what you taught, what you didn't
    const hits = st.hits, missed = pts.filter((_, i) => !hits[i]);
    box.innerHTML = `<div class="panel" style="display:grid;gap:14px">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(st.topic)}: what you taught</h2><span class="num score-big">${hits.filter(Boolean).length} of ${pts.length}</span></div>
      <div class="mks kp">${pts.map(([c, p], i) => `<label class="${hits[i] ? "" : "ai-no"}"><input type="checkbox" disabled ${hits[i] ? "checked" : ""}><span><b>${esc(c)}</b>${c === p ? "" : ": " + esc(p)}</span></label>`).join("")}</div>
      <div class="row">${missed.length ? gapBtn() : ""}${missed.length ? `<button class="btn ghost" type="button" id="tcCards">Make flashcards from the gaps</button>` : ""}<button class="btn ghost" type="button" id="tcNew">Teach again</button><span class="mksg" id="tcMsg"></span></div></div>`;
    const g = box.querySelector("[data-gaps]"); if (g) g.onclick = () => practiseGaps(g, pts, hits, null);
    if ($("tcCards")) $("tcCards").onclick = () => { const n = cardsFromMissed(pts, hits); Study.msg($("tcMsg"), n ? `Added ${n} card${n === 1 ? "" : "s"} to Review.` : "Nothing new to add.", !n); };
    $("tcNew").onclick = () => { tc = null; drawTeach(); };
  }
  async function teachTurn() {
    const st = tc;
    if (!st.msgs.length) st.msgs.push({ role: "user", text: `I'm ready to teach you about ${st.topic}. Ask me your first question.`, hidden: true });
    st.busy = true; st.err = ""; drawTeach();
    try {
      const r = await AscentAI.teach({ subjectName: subjOf(st.subject).name, topic: st.topic, points: st.pts, current: st.cur }, st.msgs.map(m => ({ role: m.role, text: m.text })));
      const me = [...st.msgs].reverse().find(m => m.role === "user" && !m.hidden);
      if (me && !me.rating) me.rating = r.rating;
      st.covered = [...new Set([...st.covered, ...r.covered])];
      const left = st.pts.map((_, i) => i).filter(i => !st.covered.includes(i));
      st.cur = r.next !== null && !st.covered.includes(r.next) ? r.next : left[0] ?? st.cur;
      st.msgs.push({ role: "model", text: r.reply });
      if (r.done || !left.length) st.ended = true;
    } catch (e) { st.err = e.message; }
    st.busy = false;
    if (tc === st && mode === "teach") drawTeach();
  }

  // ---------- past papers ----------
  // Each paper: { id, subject, title, url, msUrl, res, added, results: [{ at, score, max, minutes, ranked, rows }] }.
  // Scoring question by question (with topics) feeds Topics and progress for just those topics.
  const PAPER_TYPES = ["Paper 1", "Paper 1A", "Paper 1B", "Paper 2", "Paper 3"];
  let ppSel = null, ppRows = null, ppByQ = true;
  function drawPapers() {
    const box = $("ppBody"); P().papers = P().papers || [];
    if (ppSel) { const p = P().papers.find(x => x.id === ppSel); if (p) return drawPaperScore(p); ppSel = null; }
    const list = P().papers.filter(p => p.subject === subject).sort((a, b) => String(b.title).localeCompare(String(a.title), undefined, { numeric: true }));
    const res = Study.S.resources.filter(r => r.subject === subject);
    const linked = new Set(list.map(p => p.res).filter(Boolean));
    const unl = res.filter(r => r.kind === "paper" && !linked.has(r.id));
    const msRes = res.filter(r => r.kind === "markscheme");
    const lastOf = p => (p.results || []).slice(-1)[0];
    box.innerHTML = `
      ${list.length ? `<div class="panel" style="padding:6px 14px"><table class="tbl pp"><tbody>${list.map(p => { const l = lastOf(p); return `<tr>
        <td><b>${esc(p.title)}</b></td>
        <td class="small">${p.url ? `<a href="${esc(p.url)}" target="_blank">Paper</a>` : ""}${p.msUrl ? ` · <a href="${esc(p.msUrl)}" target="_blank">Mark scheme</a>` : ""}</td>
        <td class="num">${l ? `${l.score}/${l.max} <span class="small muted">${Math.round(100 * l.score / l.max)}%, ${fmtDate(l.at)}</span>` : `<span class="small muted">Not done</span>`}</td>
        <td><button class="btn ghost sm" type="button" data-score="${esc(p.id)}">${l ? "Score again" : "Score it"}</button> <button class="x small" type="button" data-del="${esc(p.id)}">Remove</button></td></tr>`; }).join("")}</tbody></table></div>`
        : `<div class="calm">No papers yet. Add the ones from your Classroom and ManageBac files below, or any paper by name.</div>`}
      ${unl.length ? `<div class="panel" style="margin-top:14px"><h3 style="margin-top:0">From your files</h3><div class="ppsug">${unl.slice(0, 20).map(r => `<div class="row"><span style="flex:1">${esc(r.title)}</span><button class="btn ghost sm" type="button" data-add="${esc(r.id)}">Add</button></div>`).join("")}</div>
        ${unl.length > 1 ? `<button class="x small" type="button" id="ppAll">Add all ${unl.length}</button>` : ""}</div>` : ""}
      <details class="panel" style="margin-top:14px"><summary style="cursor:pointer;font-weight:600">Add a paper by hand</summary>
        <div class="grid2" style="margin-top:10px">
          <label class="f">Session<input id="ppSess" placeholder="May 2025 TZ1"></label>
          <label class="f">Paper<select id="ppType">${PAPER_TYPES.map(t => `<option>${t}</option>`).join("")}</select></label>
          <label class="f">Level<select id="ppLvl"><option${subjOf(subject).level === "HL" ? " selected" : ""}>HL</option><option${subjOf(subject).level === "SL" ? " selected" : ""}>SL</option></select></label>
          <label class="f">Link to the paper (optional)<input id="ppUrl" placeholder="https://…"></label>
          <label class="f">Mark scheme<select id="ppMs"><option value="">None</option>${msRes.map(r => `<option value="${esc(r.url)}">${esc(r.title)}</option>`).join("")}<option value="other">Paste a link…</option></select></label>
          <label class="f" id="ppMsUrlW" hidden>Mark scheme link<input id="ppMsUrl" placeholder="https://…"></label>
        </div>
        <div class="row" style="margin-top:8px"><button class="btn" type="button" id="ppAdd">Add paper</button><span class="msg" id="ppMsg"></span></div></details>`;
    const fromRes = r => ({ id: Study.uid(), subject, title: r.title, url: r.url, msUrl: r.markscheme || "", res: r.id, added: Date.now(), results: [] });
    box.querySelectorAll("[data-add]").forEach(b => b.onclick = () => { const r = res.find(x => x.id === b.dataset.add); P().papers.push(fromRes(r)); Study.save(); drawPapers(); });
    if ($("ppAll")) $("ppAll").onclick = () => { unl.forEach(r => P().papers.push(fromRes(r))); Study.save(); drawPapers(); };
    box.querySelectorAll("[data-score]").forEach(b => b.onclick = () => { ppSel = b.dataset.score; ppRows = null; drawPapers(); scrollTo(0, 0); });
    box.querySelectorAll("[data-del]").forEach(b => b.onclick = () => {
      if (!b.dataset.armed) { b.dataset.armed = 1; b.textContent = "Remove? Click again"; return; }
      P().papers = P().papers.filter(x => x.id !== b.dataset.del); Study.save(); drawPapers();
    });
    $("ppMs").onchange = () => $("ppMsUrlW").hidden = $("ppMs").value !== "other";
    $("ppAdd").onclick = () => {
      const sess = $("ppSess").value.trim();
      if (!sess) { Study.msg($("ppMsg"), "Write the session, like May 2025 TZ1.", true); return; }
      let url = $("ppUrl").value.trim(); const ms = $("ppMs").value === "other" ? $("ppMsUrl").value.trim() : $("ppMs").value;
      if (url && !/^https?:\/\//i.test(url)) url = "https://" + url;
      P().papers.push({ id: Study.uid(), subject, title: `${sess} ${$("ppType").value} ${$("ppLvl").value}`, url, msUrl: ms, res: "", added: Date.now(), results: [] });
      Study.save(); drawPapers();
    };
  }
  function drawPaperScore(p) {
    const box = $("ppBody"), names = topicsOf(subject), last = (p.results || []).slice(-1)[0];
    if (!ppRows) ppRows = last && last.rows ? JSON.parse(JSON.stringify(last.rows)) : Array.from({ length: 6 }, (_, i) => ({ n: String(i + 1), topic: "", got: "", of: "" }));
    const topicSel = (v, i) => `<select data-r="${i}" data-k="topic"><option value="">Topic…</option>${names.map(t => `<option ${t === v ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>`;
    box.innerHTML = `<div class="panel" style="display:grid;gap:14px">
      <div class="row" style="justify-content:space-between"><h2 style="margin:0">${esc(p.title)}</h2><button class="x" type="button" id="ppBack">← All papers</button></div>
      <div class="row small">${p.url ? `<a href="${esc(p.url)}" target="_blank">Open the paper</a>` : ""}${p.msUrl ? `<a href="${esc(p.msUrl)}" target="_blank">Open the mark scheme</a>` : ""}<span class="muted">Sit it under exam conditions first, then mark it with the mark scheme.</span></div>
      <div class="seg" id="ppMode"><button type="button" data-m="q" aria-pressed="${ppByQ}">Question by question</button><button type="button" data-m="t" aria-pressed="${!ppByQ}">Just the total</button></div>
      ${ppByQ ? `<div class="small muted">One row per question (or part). Pick its topic so your results show up in Topics and progress.</div>
        <table class="tbl pprows"><thead><tr><th>Question</th><th>Topic</th><th>Marks</th><th>Out of</th></tr></thead><tbody>${ppRows.map((r, i) => `<tr><td><input data-r="${i}" data-k="n" value="${esc(r.n)}" style="width:70px"></td><td>${topicSel(r.topic, i)}</td>
          <td><input type="number" min="0" data-r="${i}" data-k="got" value="${esc(r.got)}" style="width:70px"></td><td><input type="number" min="1" data-r="${i}" data-k="of" value="${esc(r.of)}" style="width:70px"></td></tr>`).join("")}</tbody></table>
        <div class="row"><button class="x small" type="button" id="ppRow">+ Add a row</button><button class="x small" type="button" id="ppRow5">+ 5 rows</button></div>`
      : `<div class="row"><label class="f">Score<input type="number" id="ppGot" min="0" style="width:100px"></label><label class="f">Out of<input type="number" id="ppOf" min="1" style="width:100px"></label></div>
        <div><div class="small muted">Topics on the paper</div><div class="row ppt">${names.map(t => `<label class="small"><input type="checkbox" value="${esc(t)}"> ${esc(t)}</label>`).join("")}</div></div>`}
      <div class="row"><label class="f">Minutes taken<input type="number" id="ppMin" min="1" style="width:100px"></label>
        <label class="row small"><input type="checkbox" id="ppRanked" checked> Ranked (sat under exam conditions)</label></div>
      <div class="row"><span class="num score-big" id="ppScore"></span><button class="btn red" type="button" id="ppLog">Log this paper</button><span class="msg" id="ppMsg2"></span></div></div>
      ${(p.results || []).length ? `<h2 style="margin-top:26px">Earlier attempts</h2><div class="panel" style="padding:6px 14px"><table class="tbl"><tbody>${p.results.slice().reverse().map(x => `<tr><td class="num small">${fmtDate(x.at)}</td><td class="num">${x.score}/${x.max} <span class="small muted">${Math.round(100 * x.score / x.max)}%</span></td><td class="small muted">${x.rows ? topicBreak(x.rows) : ""}</td></tr>`).join("")}</tbody></table></div>` : ""}`;
    const tally = () => {
      if (!ppByQ) return { got: +$("ppGot").value || 0, of: +$("ppOf").value || 0 };
      const rows = ppRows.filter(r => r.of !== "" && +r.of > 0);
      return { got: rows.reduce((a, r) => a + Math.min(+r.got || 0, +r.of), 0), of: rows.reduce((a, r) => a + +r.of, 0) };
    };
    const show = () => { const t = tally(); $("ppScore").textContent = t.of ? `${t.got}/${t.of}, ${Math.round(100 * t.got / t.of)}%` : ""; };
    box.querySelectorAll("[data-r]").forEach(el => el.oninput = el.onchange = () => { ppRows[+el.dataset.r][el.dataset.k] = el.value; show(); });
    if ($("ppGot")) { $("ppGot").oninput = show; $("ppOf").oninput = show; }
    show();
    $("ppMode").onclick = e => { const b = e.target.closest("[data-m]"); if (b) { ppByQ = b.dataset.m === "q"; drawPaperScore(p); } };
    $("ppBack").onclick = () => { ppSel = null; drawPapers(); };
    const add = n => { const k = ppRows.length; for (let i = 0; i < n; i++) ppRows.push({ n: String(k + i + 1), topic: "", got: "", of: "" }); drawPaperScore(p); };
    if ($("ppRow")) { $("ppRow").onclick = () => add(1); $("ppRow5").onclick = () => add(5); }
    $("ppLog").onclick = () => {
      const t = tally();
      if (!t.of) { Study.msg($("ppMsg2"), ppByQ ? "Fill in the marks for at least one question." : "Fill in the score and what it's out of.", true); return; }
      if (t.got > t.of) { Study.msg($("ppMsg2"), "The score is more than the total.", true); return; }
      const rows = ppByQ ? ppRows.filter(r => r.of !== "" && +r.of > 0).map(r => ({ n: r.n, topic: r.topic, got: Math.min(+r.got || 0, +r.of), of: +r.of })) : null;
      const topicScores = {};
      if (rows) for (const r of rows) if (r.topic) { topicScores[r.topic] = topicScores[r.topic] || [0, 0]; topicScores[r.topic][0] += r.got; topicScores[r.topic][1] += r.of; }
      const topics = rows ? Object.keys(topicScores) : [...box.querySelectorAll(".ppt input:checked")].map(i => i.value);
      const ranked = $("ppRanked").checked, minutes = parseInt($("ppMin").value) || null, now = Date.now();
      const s = Study.logSession({ subject, kind: ranked ? "ranked" : "unrated", source: "Past paper: " + p.title, score: t.got, max: t.of, markedBy: "self", minutes, topics, ...(rows && topics.length ? { topicScores } : {}), at: now, paper: p.id });
      p.results = p.results || []; p.results.push({ at: now, score: t.got, max: t.of, minutes, ranked, rows, session: s.id }); p.done = true;
      Study.save(); ppSel = null; ppRows = null; drawPapers();
      Study.setStatus(`Logged ${Math.round(100 * t.got / t.of)}% on ${p.title}${ranked ? ", ranked" : ""}.`);
    };
  }
  function topicBreak(rows) {
    const by = {};
    for (const r of rows) if (r.topic) { by[r.topic] = by[r.topic] || [0, 0]; by[r.topic][0] += r.got; by[r.topic][1] += r.of; }
    return Object.entries(by).sort((a, b) => a[1][0] / a[1][1] - b[1][0] / b[1][1]).map(([t, [g, o]]) => `${esc(t)} ${Math.round(100 * g / o)}%`).join(" · ");
  }

  // ---------- coursework feedback: IA, EE, TOK ----------
  let cw = null, cwBusy = false, cwView = null;
  const CW_STAGES = ["Early draft or outline", "Full draft", "Final check before submitting"];
  function drawCoursework() {
    const box = $("cwBody"), s = subjOf(subject); P().coursework = P().coursework || [];
    const types = [`IA: ${s.name}`, "Extended Essay", "TOK essay", "TOK exhibition"];
    cw = cw || { type: types[0], title: "", stage: CW_STAGES[1], criteria: "", text: "", file: null };
    if (!types.includes(cw.type) && cw.type.startsWith("IA")) cw.type = types[0];
    const past = P().coursework.slice().reverse();
    if (cwView) { const r = P().coursework.find(x => x.id === cwView); if (r) return drawCwReport(r); cwView = null; }
    if (!AscentAI.ready()) { box.innerHTML = `<div class="calm">Coursework feedback needs a free AI key: add one in Settings → AI.</div>${cwPastHtml(past)}`; wireCwPast(); return; }
    box.innerHTML = `<div class="panel" style="display:grid;gap:12px">
      <div class="grid2">
        <label class="f">What it is<select id="cwType">${types.map(t => `<option ${t === cw.type ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
        <label class="f">How far along<select id="cwStage">${CW_STAGES.map(t => `<option ${t === cw.stage ? "selected" : ""}>${t}</option>`).join("")}</select></label>
      </div>
      <label class="f">Title or research question<input id="cwTitle" value="${esc(cw.title)}" placeholder="To what extent…"></label>
      <div class="row"><label class="btn ghost">${cw.file ? "Change file" : "Upload PDF"}<input type="file" id="cwFile" accept="application/pdf,.pdf,.txt,image/*" hidden></label>
        ${cw.file ? `<span class="small">${esc(cw.file.name)} <button class="x small" type="button" id="cwFileX">Remove</button></span>` : `<span class="small muted">Word or Google Doc? Download it as a PDF first. Or paste the text below.</span>`}</div>
      ${cw.file ? "" : `<textarea id="cwText" class="long" placeholder="Paste your draft here…">${esc(cw.text)}</textarea>`}
      <details class="more"><summary>Paste the official criteria (recommended)</summary>
        <p class="small muted">From your subject guide or what your teacher gave you. Without them, the AI uses the criteria it knows, which may be out of date for your syllabus.</p>
        <textarea id="cwCrit" placeholder="Criterion A: … (0–6)…">${esc(cw.criteria)}</textarea></details>
      <p class="small muted" style="margin:0">On the free tier, Google may use what you send to improve its models. Only send a draft you're happy for that to happen to. The feedback is advice: it doesn't rewrite your work, and an AI's marks are a rough guide, not a prediction.</p>
      <div class="row"><button class="btn red" type="button" id="cwGo" ${cwBusy ? "disabled" : ""}>${cwBusy ? "Reading your draft… (up to a minute)" : "Get feedback"}</button><span class="msg" id="cwMsg"></span></div></div>
      ${cwPastHtml(past)}`;
    const keep = () => { cw.type = $("cwType").value; cw.stage = $("cwStage").value; cw.title = $("cwTitle").value; cw.criteria = $("cwCrit").value; if ($("cwText")) cw.text = $("cwText").value; };
    ["cwType", "cwStage", "cwTitle", "cwCrit", "cwText"].forEach(id => { if ($(id)) $(id).oninput = $(id).onchange = keep; });
    $("cwFile").onchange = async e => {
      const f = e.target.files[0]; if (!f) return; keep();
      if (f.size > 15e6) { Study.msg($("cwMsg"), "That file is over 15 MB. Try a smaller PDF (without big images).", true); return; }
      if (/\.txt$/i.test(f.name) || f.type === "text/plain") { cw.text = await f.text(); cw.file = null; drawCoursework(); return; }
      const url = await new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok(r.result); r.onerror = no; r.readAsDataURL(f); });
      cw.file = { name: f.name, type: f.type || "application/pdf", data: String(url).split(",")[1] }; drawCoursework();
    };
    if ($("cwFileX")) $("cwFileX").onclick = () => { keep(); cw.file = null; drawCoursework(); };
    $("cwGo").onclick = async () => {
      keep();
      if (!cw.file && cw.text.trim().split(/\s+/).length < 150) { Study.msg($("cwMsg"), "Upload the PDF or paste the draft (at least a few paragraphs).", true); return; }
      cwBusy = true; drawCoursework();
      const req = { ...cw }, sid = subject;
      try {
        const result = await AscentAI.coursework({ kind: req.type, subjectName: req.type.startsWith("IA") ? subjOf(sid).name : "", title: req.title, stage: req.stage, criteria: req.criteria, text: req.text }, req.file);
        const rep = { id: Study.uid(), at: Date.now(), subject: sid, type: req.type, title: req.title.trim(), stage: req.stage, file: req.file ? req.file.name : "", words: req.file ? null : req.text.trim().split(/\s+/).length, result };
        P().coursework.push(rep); Study.save(); cwBusy = false; cwView = rep.id;
        if (mode === "coursework") { drawCoursework(); scrollTo(0, 0); }
      } catch (e) { cwBusy = false; if (mode === "coursework") { drawCoursework(); Study.msg($("cwMsg"), e.message, true); } }
    };
    wireCwPast();
  }
  const cwPastHtml = past => past.length ? `<h2 style="margin-top:26px">Earlier feedback</h2><div class="past">${past.slice(0, 15).map(r => `<button type="button" class="pastrow" data-cw="${esc(r.id)}"><span class="num small muted">${fmtDate(r.at)}</span><span>${esc(r.type)}${r.title ? ": " + esc(r.title.slice(0, 60)) : ""}</span><span class="num">${r.result.total}/${r.result.max}</span></button>`).join("")}</div>` : "";
  function wireCwPast() { $("cwBody").querySelectorAll("[data-cw]").forEach(b => b.onclick = () => { cwView = b.dataset.cw; drawCoursework(); scrollTo(0, 0); }); }
  function drawCwReport(rep) {
    const r = rep.result, key = x => (x.type + "|" + x.title).toLowerCase();
    const prev = P().coursework.filter(x => x.id !== rep.id && key(x) === key(rep) && x.at < rep.at).sort((a, b) => b.at - a.at)[0];
    const before = name => prev && prev.result.criteria.find(c => c.name.toLowerCase() === name.toLowerCase());
    const delta = c => { const b = before(c.name); if (!b) return ""; const d = c.mark - b.mark; return d ? `<span class="${d > 0 ? "up" : "down"}">${d > 0 ? "+" : ""}${d} since last draft</span>` : `<span class="muted">same as last draft</span>`; };
    const list = (t, xs) => xs.length ? `<div><b>${t}</b><ul>${xs.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>` : "";
    $("cwBody").innerHTML = `<div class="panel" style="display:grid;gap:14px">
      <div class="row" style="justify-content:space-between"><div><h2 style="margin:0">${esc(rep.type)}</h2><div class="small muted">${esc(rep.title || "Untitled")} · ${esc(rep.stage)} · ${fmtDate(rep.at)}</div></div><span class="num score-big">${r.total}/${r.max}</span></div>
      <div class="aifb">${esc(r.summary)}${prev ? `<div class="small muted">Last draft: ${prev.result.total}/${prev.result.max} on ${fmtDate(prev.at)}.</div>` : ""}</div>
      ${r.top.length ? `<div class="aitip"><b>Do these first</b><ol>${r.top.map(x => `<li>${esc(x)}</li>`).join("")}</ol></div>` : ""}
      ${r.criteria.map(c => `<div class="crit"><div class="row" style="justify-content:space-between"><b>${esc(c.name)}</b><span class="num">${c.mark}/${c.max} ${delta(c)}</span></div>
        <div class="small">${esc(c.why)}</div>${list("Strong", c.strengths)}${list("To improve", c.improve)}</div>`).join("")}
      <p class="small muted" style="margin:0">${r.source === "pasted" ? "Marked against the criteria you pasted." : "Marked against the criteria the AI knows for this component. Paste the official ones next time for a closer match."} AI marks are a rough guide: your teacher's are what count.</p>
      <div class="row"><button class="btn" type="button" id="cwAgain">Check a new draft</button><button class="x small" type="button" id="cwDel">Delete this report</button></div></div>`;
    $("cwAgain").onclick = () => { cwView = null; cw = { ...(cw || {}), type: rep.type, title: rep.title, file: null, text: "" }; drawCoursework(); };
    $("cwDel").onclick = e => { if (!e.target.dataset.armed) { e.target.dataset.armed = 1; e.target.textContent = "Delete? Click again"; return; } P().coursework = P().coursework.filter(x => x.id !== rep.id); Study.save(); cwView = null; drawCoursework(); };
  }

  // ---------- history under each mode ----------
  function drawPast() {
    const subjName = Study.subName;
    if (mode === "teach") drawTeachPast();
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

  function drawTeachPast() {
    const list = (P().teach || []).filter(f => f.subject === subject).slice().reverse().slice(0, 12);
    $("tcPast").innerHTML = list.length ? `<h2 style="margin-top:26px">Past teaching</h2><div class="past">${list.map(f =>
      `<div class="pastrow"><span class="num small muted">${fmtDate(f.at)}</span><span>${esc(f.topic)}</span><span class="num">${f.hit} of ${f.total}</span></div>`).join("")}</div>` : "";
  }

  // ---------- public ----------
  let started = false, showClick = false;
  // clicking the subject you're already in takes you back to its page
  $("sideSubs").addEventListener("click", e => { const a = e.target.closest("[data-s]"); if (a && a.dataset.s === subject && location.hash.startsWith("#practice")) { if (!busy()) go("home"); } });
  window.Practice = {
    show(id, m, t) {
      refreshBank();
      // a link straight into a tool (from Today's plan): open it, then tidy the address
      if (m === "mistakes") { m = "questions"; t = ""; var src = "mistakes"; }
      if (m && MODES.includes(m)) {
        if (busy()) { Study.setStatus("Finish or abandon what you're doing first."); }
        else {
          if (id && Study.graded().some(s => s.id === id)) subject = id;
          started = true; tab = "tools"; go(m, t || "", "", src || ""); sidebar();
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
    open(m, sub, t, src) { if (sub) subject = sub; ensureSubject(); location.hash = "#practice/" + encodeURIComponent(subject); go(m, t || "", "", src); },
    // a task for Today when practice shows a weak topic
    drillTask() {
      refreshBank();
      // mistakes due for a redo come first: redoing them the next day is what makes them stick
      const due = Study.graded().map(s => ({ s, n: mistakeLog(all, P().attempts, flagged(), Date.now(), s.id).filter(x => x.due).length })).sort((a, b) => b.n - a.n)[0];
      if (due && due.n >= 3) return { kind: "drill", go: "practice", title: `Redo ${due.n} mistakes`, detail: `${due.s.name}: questions you lost marks on`, drill: { subject: due.s.id, topic: "", mistakes: true } };
      const w = weakestTopic(all, P().attempts, Study.graded(), flagged());
      return w ? { kind: "drill", go: "practice", title: "Drill: " + w.topic, detail: `${w.name}, ${w.pct}% on practice questions`, drill: { subject: w.subject, topic: w.topic } } : null;
    },
  };
  // ---------- Settings → AI: your free keys, kept with your study data so every device has them ----------
  function fillAi() { const k = Study.S?.extra?.ai || {}; $("aiGem").value = k.gemini || ""; $("aiGroq").value = k.groq || ""; }
  document.querySelector('#setTabs [data-pane="ai"]')?.addEventListener("click", fillAi);
  $("aiSave")?.addEventListener("click", async () => {
    const gemini = $("aiGem").value.trim(), groq = $("aiGroq").value.trim();
    if (gemini || groq) Study.S.extra.ai = { gemini, groq }; else delete Study.S.extra.ai;
    Study.save();
    if (!gemini && !groq) { Study.msg($("aiMsg"), "Keys removed. Marking is back to ticking it yourself."); return; }
    $("aiSave").disabled = true; Study.msg($("aiMsg"), "Saved. Testing…");
    const out = []; let bad = false;
    for (const [which, key, name] of [["gemini", gemini, "Gemini"], ["groq", groq, "Groq"]]) {
      if (!key) continue;
      try { await AscentAI.test(which, key); out.push(name + " works"); }
      catch (e) { bad = true; out.push(e.message.startsWith(name) ? e.message : name + ": " + e.message); }
    }
    $("aiSave").disabled = false;
    Study.msg($("aiMsg"), "Saved. " + out.join(". ") + (bad ? "" : "."), bad);
  });
  $("aiClear")?.addEventListener("click", () => { $("aiGem").value = ""; $("aiGroq").value = ""; $("aiSave").click(); });

  // the lobby may have loaded before this script did: catch up
  if (Study.S) { Study.render(); if ($("v-practice").classList.contains("on")) { const [, a, m, t] = location.hash.split("/"); Practice.show(decodeURIComponent(a || ""), m, t === undefined ? undefined : decodeURIComponent(t)); } }
})();
