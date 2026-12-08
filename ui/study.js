// The Study lobby page: drawing, forms, saving. Needs syllabus.js, fsrs.js and study-logic.js first.
(function () {
  const { invoke } = window.__TAURI__.core;
  const { listen, emit } = window.__TAURI__.event;
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const VIEWS = ["lobby", "resources", "practice", "review", "log", "decks", "setup"];
  const GRADES = ["", "A", "B", "C", "D", "E"];
  const DEFAULT_TIERS = { 7: "Matterhorn", 6: "Eiger", 5: "Pilatus", 4: "Rigi", 3: "Jura", 2: "Base camp", 1: "Base camp" };
  const KINDS = { paper: "Past paper", markscheme: "Mark scheme", notes: "Notes", video: "Video", link: "Other" };

  let S = null, INBOX = [], CAL = null, resSubject = null, editingRes = null;

  // ---------- saving ----------
  // BASE is the study data as this page last read or wrote it. If the file changed since (the home
  // page ticked something, or sync brought changes from another device), the two are merged record
  // by record before saving, so neither side's changes are lost.
  let saveTimer = null, BASE = null;
  const clone = d => JSON.parse(JSON.stringify(d));
  // keys this page doesn't use itself (like the deadlines shared for the iPhone) are kept as they are
  const KNOWN = ["version", "profile", "sessions", "cards", "activity", "resources", "revlog", "classMap", "classesConfirmed", "classes", "pending", "dismissed", "lastSync", "practice", "projects"];
  const extraOf = d => Object.fromEntries(Object.entries(d || {}).filter(([k]) => !KNOWN.includes(k)));
  const docOf = () => ({ ...S.extra, version: 3, profile: S.profile, sessions: S.sessions, cards: S.cards, activity: S.activity, resources: S.resources,
    revlog: S.revlog, classMap: S.classMap, classesConfirmed: S.classesConfirmed, classes: S.classes, pending: S.pending, dismissed: S.dismissed, lastSync: S.lastSync, practice: S.practice, projects: S.projects });
  function fromDoc(d) {
    return { profile: d.profile || starterProfile(), sessions: d.sessions || [], cards: d.cards || [], activity: d.activity || { reviews: {} }, resources: d.resources || [], revlog: d.revlog || [],
      classMap: d.classMap || {}, classesConfirmed: d.classesConfirmed || [], classes: d.classes || [], pending: d.pending || [], dismissed: d.dismissed || [], lastSync: d.lastSync || 0,
      practice: Object.assign({ attempts: [], flagged: [], mocks: [], blurts: [], feynman: [], points: {}, own: [], confidence: {}, objectives: {}, covered: {}, teach: [], papers: [], coursework: [] }, d.practice || {}), projects: d.projects || [], extra: extraOf(d) };
  }
  function adopt(d) {
    Object.assign(S, fromDoc(d));
    if (!S.activity.reviews) S.activity.reviews = {};
    fillEmptyTopics();
    S.cards.forEach(c => migrateCard(c, Date.now()));
  }
  // merges in whatever changed in the file since BASE; true if anything did
  function mergeFromDisk(disk) {
    if (!disk || !BASE || AscentSync.hash(disk) === AscentSync.hash(BASE)) return false;
    adopt(AscentSync.merge3(BASE, docOf(), disk));
    return true;
  }
  function save() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      try {
        let merged = false;
        try { merged = mergeFromDisk((await invoke("study_load")).data); } catch {}
        const doc = docOf();
        await invoke("study_save", { data: doc });
        BASE = clone(doc);
        setStatus("Saved on this Mac");
        saveTimer = null;
        if (merged) render();
        emit("study_changed").catch(() => {});
      } catch (err) { setStatus("Couldn't save: " + err, true); }
    }, 250);
  }
  function setStatus(t, bad) { $("status").textContent = t; $("status").classList.toggle("err", !!bad); }

  // ---------- Focus: a study timer whose minutes count as proof for today's plan ----------
  // While it runs the gate stays shut, so the time goes on studying. It survives closing the page:
  // the start and end are kept in localStorage, and a timer that ended meanwhile is counted.
  const Focus = (() => {
    const KEY = "ascent-focus";
    let cur = null, offerSub = null, offerMin = 25, tick = null;
    try { cur = JSON.parse(localStorage.getItem(KEY) || "null"); } catch {}
    const keep = () => { try { cur ? localStorage.setItem(KEY, JSON.stringify(cur)) : localStorage.removeItem(KEY); } catch {} };
    const clock = ms => { const t = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, "0")}`; };
    function log(minutes) {
      if (minutes < 1) return;
      S.activity.focus = S.activity.focus || [];
      S.activity.focus.push({ id: uid(), subject: cur.subject, minutes, at: cur.start });
      setStatus(`${minutes} minutes of ${subName(cur.subject)} counted for today`);
      save(); render();
    }
    function finish(early) {
      if (!cur) return;
      const minutes = early ? Math.floor((Math.min(Date.now(), cur.end) - cur.start) / 60000) : cur.minutes;
      log(minutes); cur = null; keep(); draw();
    }
    function draw() {
      clearInterval(tick);
      const bar = $("focusBar");
      if (!bar) return;
      if (cur && Date.now() >= cur.end) { finish(false); return; }
      if (cur) {
        bar.hidden = false;
        bar.innerHTML = `<b>${esc(subName(cur.subject))}</b><span class="fclock" id="fClock">${clock(cur.end - Date.now())}</span>
          <button class="btn sm" type="button" id="fDone">Finish now</button><button class="btn ghost sm" type="button" id="fStop">Cancel</button>`;
        $("fDone").onclick = () => finish(true);
        $("fStop").onclick = () => { cur = null; keep(); draw(); };
        tick = setInterval(() => {
          if (!cur) return clearInterval(tick);
          if (Date.now() >= cur.end) { finish(false); return; }
          const c = $("fClock"); if (c) c.textContent = clock(cur.end - Date.now());
        }, 1000);
      } else if (offerSub) {
        bar.hidden = false;
        const mins = [...new Set([10, 15, 25, 45, 60, offerMin])].sort((a, b) => a - b);
        bar.innerHTML = `<span>Focus timer</span><select id="fSub">${graded().map(x => `<option value="${esc(x.id)}" ${x.id === offerSub ? "selected" : ""}>${esc(x.name)}</option>`).join("")}</select>
          <select id="fMin">${mins.map(m => `<option value="${m}" ${m === offerMin ? "selected" : ""}>${m} min</option>`).join("")}</select>
          <button class="btn sm" type="button" id="fGo">Start</button><button class="btn ghost sm" type="button" id="fNo">Close</button>`;
        $("fGo").onclick = () => { const m = +$("fMin").value || 25; cur = { subject: $("fSub").value, minutes: m, start: Date.now(), end: Date.now() + m * 60000 }; offerSub = null; keep(); draw(); };
        $("fNo").onclick = () => { offerSub = null; draw(); };
      } else bar.hidden = true;
    }
    return {
      offer(subject, minutes) { if (cur) return draw(); offerSub = subject || graded()[0]?.id; offerMin = Math.min(120, Math.max(5, minutes || 25)); draw(); },
      draw,
    };
  })();

  // ---------- routing ----------
  function route() {
    const [h, arg, pmode, ptopic] = location.hash.slice(1).split("/");
    if (h === "focus") { Focus.offer(arg && decodeURIComponent(arg), +pmode || 25); history.replaceState(null, "", "#lobby"); }
    const v = VIEWS.includes(h) ? h : "lobby";
    for (const x of VIEWS) $("v-" + x).classList.toggle("on", x === v);
    // pages reached from inside another one keep that one highlighted
    const tab = { log: "practice", decks: "review" }[v] || v;
    document.querySelectorAll("aside.side a[data-v]:not([data-s])").forEach(a => a.dataset.v === tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
    if (v === "review") startReview();
    if (v === "practice" && window.Practice) Practice.show(arg && decodeURIComponent(arg), pmode, ptopic === undefined ? undefined : decodeURIComponent(ptopic));
    else if (window.Practice) Practice.sidebar();
  }
  addEventListener("hashchange", route);

  const subjects = () => S.profile.subjects;            // everything, TOK, EE and CAS included (resources, decks)
  const graded = () => S.profile.subjects.filter(s => !s.core); // the six graded 1-7 (ranks, ridge, sessions)
  const subName = id => subjects().find(s => s.id === id)?.name || id;
  const tierName = g => (S.profile.tiers || DEFAULT_TIERS)[g] || DEFAULT_TIERS[g];
  function fillSubjects(sel, withAll, gradedOnly) {
    const cur = sel.value;
    sel.innerHTML = (withAll ? '<option value="">All subjects</option>' : "") + (gradedOnly ? graded() : subjects()).map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("");
    if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
  }

  function render() {
    for (const id of ["qSub", "cSub", "iSub"]) fillSubjects($(id), false);
    fillSubjects($("lSub"), false, true);
    for (const id of ["rvSub", "dSub"]) fillSubjects($(id), true);
    if (!resSubject || !subjects().some(s => s.id === resSubject)) resSubject = subjects()[0]?.id || null;
    drawStarter(); renderLobby(); renderResources(); renderLogTopics(); renderLogResources(); renderHistory(); renderCardTopics(); renderDeck(); renderReviewCount();
    if (!setupDirty) renderSetup();
    renderClasses();
    if (window.Practice) Practice.render();
    const n = INBOX.length + S.pending.length; $("inboxBadge").hidden = !n; $("inboxBadge").textContent = n;
  }

  // ---------- lobby ----------
  function renderLobby() {
    const now = Date.now(), p = projectedTotal(S.profile, S.sessions, now);
    $("total").innerHTML = `${p.ranked ? p.total : "–"}<small> / 45</small>`;
    const parts = [p.ranked ? `Projected from ${p.ranked} of ${p.subjects} subjects` : "Projected IB total"];
    if (p.placement) parts.push(`${p.placement} still in placement`);
    parts.push(p.core ? `core +${p.core.points}${p.core.failing ? " (an E is a failing condition)" : ""}` : "core not set");
    $("totalNote").textContent = parts.join(", ");
    drawRidge(now);

    const wk = weekProgress(S.profile, S.sessions, S.activity, now);
    $("wkR").textContent = `${wk.rankedDone} of ${wk.rankedTarget}`;
    $("wkD").textContent = `${wk.reviewDays} of ${wk.reviewTarget}`;
    $("wkRb").style.width = Math.min(100, wk.rankedTarget ? 100 * wk.rankedDone / wk.rankedTarget : 100) + "%";
    $("wkDb").style.width = Math.min(100, wk.reviewTarget ? 100 * wk.reviewDays / wk.reviewTarget : 100) + "%";
    $("unlock").hidden = !wk.complete;
    if (wk.complete) $("unlock").textContent = "Week done. Weekend unlocked" + (S.profile.weekendPlan ? ": " + S.profile.weekendPlan : ".");

    renderPlan(now);
    renderWeek(now);
    renderProjects(now);
    // the plan covers what to study; this list is just deadlines in the next two days
    const tasks = lobbyTasks(S, CAL, now).filter(t => t.kind === "deadline" || t.kind === "milestone");
    $("dueHead").hidden = !tasks.length;
    $("tasks").innerHTML = tasks.length ? tasks.map((t, i) => {
      const href = t.href ? esc(t.href) : t.go ? "#" + t.go : "#lobby";
      const go = t.kind === "deadline" ? (t.href ? "Open" : "") : t.kind === "milestone" ? "Open" : t.kind === "review" || t.kind === "drill" ? "Start" : "Log it";
      return `<a class="task ${t.kind}" href="${href}" ${t.href ? 'target="_blank"' : ""} data-i="${i}"><span><b>${esc(t.title)}</b><span class="d">${esc(t.detail)}</span></span><span class="go">${go}</span></a>`;
    }).join("") : "";
    $("tasks").querySelectorAll("a.task").forEach(a => a.addEventListener("click", () => {
      const t = tasks[+a.dataset.i];
      if (t.kind === "milestone") { setTimeout(() => $("projBox").scrollIntoView({ behavior: "smooth", block: "center" }), 0); return; }
      if (t.drill) { Practice.open("questions", t.drill.subject, t.drill.topic, t.drill.mistakes ? "mistakes" : ""); return; }
      if (t.subject) { $("lSub").value = t.subject; renderLogTopics(); renderLogResources(); if (t.res) { $("lRes").value = t.res; pickLogResource(); } }
    }));

    // coming up: the next 7 days of deadlines
    const done = new Set(CAL?.done || []);
    const feeds = Object.fromEntries((CAL?.feeds || []).map(f => [f.id, f]));
    const up = (CAL?.events || []).filter(e => { const d = dueOf(e).at.getTime(); return d > now - DAY && d - now < 7 * DAY && !done.has(e.uid) && !e.completed; })
      .sort((a, b) => dueOf(a).at - dueOf(b).at).slice(0, 7);
    $("soon").innerHTML = !CAL?.feeds?.length ? `<div class="calm" style="display:block">Connect ManageBac and Classroom on the <a href="calendars.html">Calendars</a> page to see deadlines here.</div>`
      : up.length ? up.map(e => {
        const d = dueOf(e), late = d.at.getTime() < now;
        const when = late ? "Overdue" : localDateKey(d.at) === localDateKey(now) ? "Today" : d.at.toLocaleDateString(undefined, { weekday: "short", day: "numeric" });
        const inner = `<span class="when">${when}</span><span class="t"><i style="background:${esc(feeds[e.feed]?.color || "#888")}"></i>${esc(e.title)}</span>`;
        const link = eventLink(e, feeds[e.feed]);
        return link ? `<a class="${late ? "late" : ""}" href="${esc(link)}" target="_blank">${inner}</a>` : `<div class="${late ? "late" : ""}">${inner}</div>`;
      }).join("") : `<div class="calm" style="display:block">Nothing due in the next 7 days.</div>`;
  }

  // ---------- the weekly check-in: minutes of real work per day against the daily goal ----------
  function renderWeek(now) {
    const w = weekSummary(S, now), top = Math.max(w.goal * 1.5, ...w.days.map(d => d.total), 1);
    const names = ["M", "T", "W", "T", "F", "S", "S"];
    const diff = w.total - w.lastTotal;
    const untouched = w.bySubject.filter(x => !x.minutes).map(x => x.name);
    $("weekBox").innerHTML = `<div class="wkbars" role="img" aria-label="Minutes studied each day this week">${w.days.map((d, i) =>
        `<div class="wkday ${d.today ? "today" : ""} ${d.future ? "future" : ""}" title="${d.total} min"><i style="height:${Math.round(92 * Math.min(d.total, top) / top)}px" class="${d.total >= w.goal ? "hit" : ""}"></i><span>${names[i]}</span></div>`).join("")}
        <div class="wkgoal" style="bottom:${18 + Math.round(92 * w.goal / top)}px" title="${w.goal} min a day"></div></div>
      <p class="small"><b>${fmtMinutes(w.total)}</b> so far, ${w.atGoal} of ${w.daysSoFar} day${w.daysSoFar === 1 ? "" : "s"} at ${w.goal} min.
      Last week: ${fmtMinutes(w.lastTotal)}${w.lastTotal ? (diff >= 0 ? ` (${fmtMinutes(diff)} ahead)` : ` (${fmtMinutes(-diff)} behind)`) : ""}.</p>
      <p class="small muted">${w.bySubject.filter(x => x.minutes).map(x => `${esc(x.name)} ${fmtMinutes(x.minutes)}`).join(" · ") || "Nothing logged yet this week."}${untouched.length && w.daysSoFar >= 3 ? `<br>Not touched yet: ${esc(untouched.join(", "))}` : ""}</p>`;
  }

  // ---------- long projects: IA, EE and TOK, with their own milestones ----------
  function renderProjects(now) {
    const ps = (S.projects || []).filter(p => !p.archived), day = ms => new Date(ms).toLocaleDateString(undefined, { day: "numeric", month: "short" });
    const iso = ms => localDateKey(ms);
    $("projBox").innerHTML = ps.map(p => {
      const next = p.steps.find(s => !s.done), n = p.steps.filter(s => s.done).length;
      const late = next && dayStartLocal(next.due) < dayStartLocal(now);
      return `<details class="proj" data-p="${esc(p.id)}"><summary><b>${esc(p.title)}</b> <span class="small muted">${n} of ${p.steps.length}</span><br>
        <span class="small ${late ? "late" : "muted"}">${next ? `Next: ${esc(next.name)}, ${late ? "was due" : "due"} ${day(next.due)}` : "All done"}</span></summary>
        <div class="steps">${p.steps.map((s, i) => `<label class="step"><input type="checkbox" data-step="${i}" ${s.done ? "checked" : ""}><span>${esc(s.name)}</span><input type="date" data-due="${i}" value="${iso(s.due)}"></label>`).join("")}
        <div class="row" style="margin-top:6px"><button class="btn ghost sm" type="button" data-archive>Remove project</button></div></div></details>`;
    }).join("") + `<details class="proj add"><summary class="small">+ Add an IA, EE or TOK project</summary><div class="steps">
        <label class="f">Kind<select id="pjKind">${Object.entries(PROJECT_KINDS).map(([k, v]) => `<option value="${k}">${esc(v.name)}</option>`).join("")}</select></label>
        <label class="f">Subject<select id="pjSub"><option value="">None (TOK)</option>${graded().map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join("")}</select></label>
        <label class="f">Name<input id="pjTitle" placeholder="Physics IA"></label>
        <label class="f">Final deadline<input type="date" id="pjDue"></label>
        <div class="row"><button class="btn sm" type="button" id="pjAdd">Add with milestones</button><span class="msg" id="pjMsg"></span></div>
        <p class="small muted">The steps are spread evenly up to the deadline. Change any date to match what your teacher set.</p></div></details>`;
    const find = el => S.projects.find(p => p.id === el.closest("[data-p]").dataset.p);
    $("projBox").querySelectorAll("[data-step]").forEach(cb => cb.onchange = () => { const p = find(cb); p.steps[+cb.dataset.step].done = cb.checked ? Date.now() : 0; save(); renderLobby(); });
    $("projBox").querySelectorAll("[data-due]").forEach(inp => inp.onchange = () => {
      if (!inp.value) return; const [y, m, d] = inp.value.split("-").map(Number);
      find(inp).steps[+inp.dataset.due].due = new Date(y, m - 1, d).getTime(); save(); renderLobby();
    });
    $("projBox").querySelectorAll("[data-archive]").forEach(b => b.onclick = () => { const p = find(b); if (confirm(`Remove ${p.title}?`)) { p.archived = Date.now(); save(); renderLobby(); } });
    $("pjKind").onchange = () => { if (!$("pjTitle").value) $("pjTitle").placeholder = PROJECT_KINDS[$("pjKind").value].name; };
    $("pjAdd").onclick = () => {
      const v = $("pjDue").value; if (!v) { msg($("pjMsg"), "Pick the final deadline.", true); return; }
      const [y, m, d] = v.split("-").map(Number), due = new Date(y, m - 1, d).getTime();
      if (due <= Date.now()) { msg($("pjMsg"), "The deadline has to be in the future.", true); return; }
      const kind = $("pjKind").value, sub = $("pjSub").value;
      const title = $("pjTitle").value.trim() || (sub ? `${subName(sub)} ${kind === "ee" ? "EE" : kind === "ia" ? "IA" : PROJECT_KINDS[kind].name}` : PROJECT_KINDS[kind].name);
      S.projects = S.projects || [];
      S.projects.push(newProject(kind, sub, title, due, Date.now()));
      save(); renderLobby();
    };
  }

  // Today's plan: the same plan as the new-tab page, ticked off in the same place
  function renderPlan(now) {
    let p; try { p = planDay(S, CAL, now); } catch (err) { $("lobPlan").innerHTML = ""; return; }
    // blocks tick themselves once today's work covers them (study-logic.js, "proof")
    if (applyEarnedTicks(S, p, now)) { save(); p = planDay(S, CAL, now); }
    invoke("gate_plan", { day: localDateKey(now), items: gatePlanItems(p) }).catch(() => {});
    const left = (p.cards.done ? 0 : p.cards.minutes) + p.blocks.filter(b => !b.done).reduce((n, b) => n + b.minutes, 0);
    $("planTotal").textContent = left ? `${p.minutes} min, ${left} to go` : `${p.minutes} min, all done`;
    const tick = (key, done) => {
      if (done) return `<span class="tick ok">✓ Done</span>`;
      const g = blockProgress(S, p, key, now);
      return `<span class="tick" title="Ticks itself once the work is there: Focus timer, practice questions, blurts, logged sessions or flashcard reviews from today">${g.got} of ${g.need} ${g.unit}</span>`;
    };
    const timer = b => b.done ? "" : `<a class="btn ghost sm" href="#focus/${esc(encodeURIComponent(b.subject))}/${b.minutes}">Timer</a>`;
    const cards = p.cards.minutes ? `<div class="pcard cards ${p.cards.done ? "done" : ""}"><div class="ptop"><b>Flashcards</b><span class="pmin">${p.cards.minutes} min</span></div>
      <div class="pwhy good">${p.cards.due} due today</div><div class="pfocus">Warm up first: quick recall gets you going.</div>
      <div class="pacts"><a class="btn sm" href="#review">Start</a>${tick("cards", p.cards.done)}</div></div>` : "";
    $("lobPlan").innerHTML = cards + p.blocks.map(b => `<div class="pcard ${b.done ? "done" : ""}">
      <div class="ptop"><a class="pname" href="#practice/${esc(encodeURIComponent(b.subject))}">${esc(b.name)}</a>${b.need ? `<span class="need ${b.need}">${b.need === "required" ? "Required" : "Recommended"}</span>` : ""}<span class="pmin">${b.minutes} min</span></div>
      <div class="pwhy">${esc(b.reasons.join(", ") || "keeps it fresh")}</div>
      <div class="pfocus">${esc(b.focus)}</div>
      <div class="pacts"><a class="btn sm" href="${esc(planLink(b).replace("study.html", ""))}">Start</a>${timer(b)}${b.resource ? `<a class="btn ghost sm" href="${esc(b.resource.url)}" target="_blank">Open paper</a>` : ""}${tick(b.subject, b.done)}</div></div>`).join("")
      || `<div class="calm">Nothing planned. Add your subjects in Settings.</div>`;
    $("lobPlan").insertAdjacentHTML("beforeend", p.boost ? `<div class="boostrow">${p.boost.on ? "30 extra minutes for tomorrow's tests" : "Tests tomorrow: want 30 more minutes for them?"} <a href="#" data-boost="${p.boost.on ? 0 : 1}">${p.boost.on ? "Undo" : "Add 30 min"}</a></div>` : "");
    $("lobPlan").querySelectorAll("[data-boost]").forEach(a => a.onclick = ev => {
      ev.preventDefault();
      const day = localDateKey(Date.now());
      S.activity.boost = S.activity.boost || {};
      if (a.dataset.boost === "1") S.activity.boost[day] = true; else delete S.activity.boost[day];
      save(); renderLobby();
    });
  }

  // Each subject is a peak, as tall as its grade. Placement subjects are dashed outlines.
  function drawRidge(now) {
    const W = 1040, H = 330, base = H, top = 60, n = graded().length;
    if (!n) { $("ridgeSvg").innerHTML = ""; return; }
    const step = W / n;
    const peaks = graded().map((sub, i) => {
      const r = subjectRank(sub, S.sessions, now);
      const g = r.placement ? 0 : r.grade;
      const h = r.placement ? 70 : 60 + (g / 7) * (H - top - 60);
      return { sub, r, g, x: step * (i + 0.5), y: base - h };
    });
    // back range: an irregular, softer silhouette for depth
    let back = `M0 ${base}`;
    const steps = n * 4;
    for (let k = 0; k <= steps; k++) {
      const y = base - 120 - 55 * Math.abs(Math.sin(k * 1.73 + 0.4)) - 22 * Math.abs(Math.sin(k * 0.61 + 1.2));
      back += ` L${(k * W) / steps} ${y.toFixed(1)}`;
    }
    back += ` L${W} ${base} Z`;
    // front ridge: each summit with an uneven left and right shoulder, valleys between
    const foot = base - 46, pts = [[0, foot]], shoulders = [];
    peaks.forEach((p, i) => {
      const L = [p.x - step * 0.21, p.y + (foot - p.y) * 0.42], R = [p.x + step * 0.17, p.y + (foot - p.y) * 0.33];
      shoulders.push([L, R]);
      pts.push([p.x - step * 0.36, p.y + (foot - p.y) * 0.78], L, [p.x, p.y], R);
      const next = peaks[i + 1];
      pts.push(next ? [p.x + step / 2, foot - 14 - Math.min(foot - p.y, foot - next.y) * 0.18] : [W, foot]);
    });
    const front = `M0 ${base} ` + pts.map(([x, y]) => `L${x.toFixed(1)} ${y.toFixed(1)}`).join(" ") + ` L${W} ${base} Z`;
    const lerp = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    const caps = peaks.map((p, i) => {
      if (p.g < 6) return "";
      const S0 = [p.x, p.y], f = p.g === 7 ? 0.5 : 0.32;
      const A = lerp(S0, shoulders[i][0], f), B = lerp(S0, shoulders[i][1], f);
      const C = lerp(A, B, 0.35), Dd = lerp(A, B, 0.7);
      return `<path class="cap" d="M${p.x} ${p.y} L${B[0].toFixed(1)} ${B[1].toFixed(1)} L${Dd[0].toFixed(1)} ${(Dd[1] - 9).toFixed(1)} L${C[0].toFixed(1)} ${(C[1] + 5).toFixed(1)} L${A[0].toFixed(1)} ${A[1].toFixed(1)} Z"/>`;
    }).join("");
    const labels = peaks.map(p => {
      const name = `<text class="sub" x="${p.x}" y="${base - 34}">${esc(p.sub.name)}</text>`;
      if (p.r.placement) return `<a href="#log" data-sub="${esc(p.sub.id)}" aria-label="${esc(p.sub.name)}: placement, ${p.r.count} of 2 ranked sessions">
        <path class="ghost" d="M${p.x - step * 0.34} ${base - 46} L${p.x - step * 0.12} ${base - 150} L${p.x} ${base - 175} L${p.x + step * 0.3} ${base - 46}"/>
        <text class="plc" x="${p.x}" y="${base - 186}">Placement ${p.r.count}/2</text>${name}
        <text class="tier" x="${p.x}" y="${base - 17}">log 2 ranked sessions</text></a>`;
      return `<a href="#log" data-sub="${esc(p.sub.id)}" aria-label="${esc(p.sub.name)}: grade ${p.g}, ${esc(tierName(p.g))}">
        <line class="flag" x1="${p.x}" y1="${p.y}" x2="${p.x}" y2="${p.y - 26}"/><path class="flag-cloth" d="M${p.x} ${p.y - 26} L${p.x + 16} ${p.y - 21} L${p.x} ${p.y - 16} Z"/>
        <text class="g" x="${p.x - 10}" y="${p.y - 32}">${p.g}</text>${name}
        <text class="tier" x="${p.x}" y="${base - 17}">${esc(tierName(p.g))}, ${Math.round(p.r.rating)}%</text></a>`;
    }).join("");
    $("ridgeSvg").innerHTML = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Subject ranks drawn as mountains"><path class="back" d="${back}"/><path class="front" d="${front}"/>${caps}${labels}</svg>`;
    $("ridgeSvg").querySelectorAll("a[data-sub]").forEach(a => a.addEventListener("click", () => { $("lSub").value = a.dataset.sub; renderLogTopics(); renderLogResources(); }));
  }

  // ---------- resources ----------
  function renderResources() {
    $("resSubs").innerHTML = subjects().map((s, i, all) => {
      const n = S.resources.filter(r => r.subject === s.id).length;
      return `${s.core && !all[i - 1]?.core ? '<span class="corelabel">Core</span>' : ""}<button type="button" data-s="${esc(s.id)}" aria-pressed="${s.id === resSubject}"><span>${esc(s.name)}</span><span class="n">${n || ""}</span></button>`;
    }).join("");
    $("resSubs").querySelectorAll("button").forEach(b => b.onclick = () => { resSubject = b.dataset.s; renderResources(); });
    const sub = subjects().find(s => s.id === resSubject);
    $("resTitle").textContent = sub ? sub.name : "Resources";
    const curTopic = $("rTopic").value;
    $("rTopic").innerHTML = topicOptions(resSubject, "");
    if ([...$("rTopic").options].some(o => o.value === curTopic)) $("rTopic").value = curTopic;
    $("rMsWrap").hidden = $("rKind").value !== "paper";

    // inbox: things Ascent collected or you saved, that it couldn't sort with confidence
    const box = inboxItems();
    $("inbox").hidden = !box.length;
    $("inbox").innerHTML = box.length ? `<h3>To sort (${box.length}) <span class="small muted" style="font-weight:400">Ascent's best guess is filled in. Check it and file.</span></h3>` + box.map((e, i) => {
      const g = sortResource(e, subjects(), S.classMap);
      const subj = g.subject || resSubject;
      return `<div class="it">
      <span style="min-width:0"><a href="${esc(e.url)}" target="_blank" title="${esc(e.url)}">${esc(e.title || e.url)}</a>${e.from || e.course ? `<span class="sub2">from ${esc(e.course || e.from)}</span>` : ""}</span>
      <select data-is="${i}" aria-label="Subject">${subjectOptions(subj)}</select>
      <select data-it="${i}" aria-label="Topic">${topicOptions(subj, g.topic)}</select>
      <button class="btn sm" data-file="${i}">File it</button><button class="x" data-drop="${i}" aria-label="Discard">✕</button></div>`;
    }).join("") : "";
    $("inbox").querySelectorAll("[data-is]").forEach(sel => sel.onchange = () => { $("inbox").querySelector(`[data-it="${sel.dataset.is}"]`).innerHTML = topicOptions(sel.value, ""); });
    $("inbox").querySelectorAll("[data-file]").forEach(b => b.onclick = async () => {
      const i = +b.dataset.file, e = box[i];
      const subject = $("inbox").querySelector(`[data-is="${i}"]`).value, topic = $("inbox").querySelector(`[data-it="${i}"]`).value;
      learnClass(e.course || e.from, subject);
      addResource(e, subject, topic, false);
      await removeFromInbox(e);
    });
    $("inbox").querySelectorAll("[data-drop]").forEach(b => b.onclick = () => removeFromInbox(box[+b.dataset.drop], true));

    // filed by Ascent on its own in the last 7 days, so you can check them
    const autos = S.resources.filter(r => r.auto && Date.now() - r.added < 7 * DAY).sort((a, b) => b.added - a.added);
    $("autoNote").hidden = !autos.length;
    $("autoNote").innerHTML = autos.length ? `<summary>Ascent filed ${autos.length} resource${autos.length === 1 ? "" : "s"} by itself this week</summary>` +
      autos.slice(0, 40).map(r => `<div class="autorow"><a href="${esc(r.url)}" target="_blank">${esc(r.title)}</a><span class="muted">${esc(subName(r.subject))}${r.topic ? ", " + esc(r.topic) : ""}</span><button class="x" data-edit-r="${esc(r.id)}">Change</button></div>`).join("") : "";
    $("autoNote").querySelectorAll("[data-edit-r]").forEach(b => b.onclick = () => { const r = S.resources.find(x => x.id === b.dataset.editR); resSubject = r.subject; editingRes = r.id; renderResources(); });

    const q = $("resSearch").value.trim().toLowerCase();
    const list = S.resources.filter(r => r.subject === resSubject && (!q || (r.title + " " + r.topic + " " + r.url).toLowerCase().includes(q)));
    if (!list.length) {
      $("resList").innerHTML = `<div class="calm" style="margin-top:22px">${q ? "Nothing matches that search." : `No ${esc(sub?.name || "")} resources yet. Paste a link above, or press <kbd>⇧⌘S</kbd> on any page.`}</div>`;
      return;
    }
    const order0 = sub ? topicsFor(sub).map(t => t.name) : [];
    const topics = [...new Set(list.map(r => r.topic || ""))].sort((a, b) => (a === "") - (b === "") || order0.indexOf(a) - order0.indexOf(b));
    const order = { paper: 0, markscheme: 1, notes: 2, video: 3, link: 4 };
    $("resList").innerHTML = topics.map(t => {
      const items = list.filter(r => (r.topic || "") === t).sort((a, b) => order[a.kind] - order[b.kind] || b.added - a.added);
      return `<div class="topicgroup"><h3><span>${esc(t || "General")}</span><span class="small muted num">${items.length}</span></h3>${items.map(itemHtml).join("")}</div>`;
    }).join("");
    $("resList").querySelectorAll("[data-log]").forEach(b => b.onclick = () => {
      const r = S.resources.find(x => x.id === b.dataset.log);
      $("lSub").value = r.subject; renderLogTopics(); renderLogResources(); $("lRes").value = r.id; pickLogResource(); location.hash = "#log";
    });
    $("resList").querySelectorAll("[data-rdel]").forEach(b => b.onclick = () => armDelete(b, () => { S.resources = S.resources.filter(x => x.id !== b.dataset.rdel); save(); render(); }));
    wireEditing();
  }
  function itemHtml(r) {
    if (editingRes === r.id) return `<div class="item editing">
      <select data-ek aria-label="Kind">${Object.entries(KINDS).map(([k, v]) => `<option value="${k}" ${k === r.kind ? "selected" : ""}>${v}</option>`).join("")}</select>
      <span class="row" style="gap:8px;min-width:0"><input data-et value="${esc(r.title)}" aria-label="Name" style="flex:2;min-width:140px">
        <select data-es aria-label="Subject" style="flex:1;min-width:120px">${subjectOptions(r.subject)}</select>
        <select data-etp aria-label="Topic" style="flex:1;min-width:120px">${topicOptions(r.subject, r.topic)}</select></span>
      <button class="btn sm" data-esave="${esc(r.id)}">Save</button><button class="x" data-ecancel>Cancel</button></div>`;
    const tries = (r.attempts || []).map(id => S.sessions.find(s => s.id === id)).filter(Boolean);
    const best = tries.length ? Math.max(...tries.map(pct)) : null;
    const score = r.kind !== "paper" ? "" : best === null ? `<span class="score muted">Not tried</span>`
      : `<span class="score ${best >= 70 ? "good" : best >= 50 ? "mid" : "low"}">Best ${Math.round(best)}%${tries.length > 1 ? `, ${tries.length} tries` : ""}</span>`;
    const ms = r.markscheme ? `<a href="${esc(r.markscheme)}" target="_blank">Mark scheme</a>` : "";
    const where = [ms, r.course || r.from ? "from " + esc(r.course || r.from) : ""].filter(Boolean).join(", ");
    return `<div class="item ${esc(r.kind)}"><span class="kind">${KINDS[r.kind] || "Other"}</span>
      <span style="min-width:0"><a class="ti" href="${esc(r.url)}" target="_blank" title="${esc(r.url)}">${esc(r.title)}</a>${where ? `<span class="sub2">${where}</span>` : ""}</span>
      <span class="row" style="gap:10px">${score}${r.kind === "paper" ? `<button class="btn ghost sm" data-log="${esc(r.id)}">Log a try</button>` : ""}<button class="x" data-edit-r="${esc(r.id)}">Edit</button></span>
      <button class="x" data-rdel="${esc(r.id)}" aria-label="Delete ${esc(r.title)}">✕</button></div>`;
  }
  function wireEditing() {
    $("resList").querySelectorAll("[data-edit-r]").forEach(b => b.onclick = () => { editingRes = b.dataset.editR; renderResources(); });
    $("resList").querySelectorAll("[data-ecancel]").forEach(b => b.onclick = () => { editingRes = null; renderResources(); });
    $("resList").querySelectorAll("[data-es]").forEach(sel => sel.onchange = () => { sel.closest(".item").querySelector("[data-etp]").innerHTML = topicOptions(sel.value, ""); });
    $("resList").querySelectorAll("[data-esave]").forEach(b => b.onclick = () => {
      const r = S.resources.find(x => x.id === b.dataset.esave), row = b.closest(".item");
      const subject = row.querySelector("[data-es]").value;
      if (subject !== r.subject) learnClass(r.course || r.from, subject);
      Object.assign(r, { kind: row.querySelector("[data-ek]").value, title: row.querySelector("[data-et]").value.trim() || r.title, subject, topic: row.querySelector("[data-etp]").value, auto: false });
      editingRes = null; save(); render();
    });
  }
  function subjectOptions(sel) { return subjects().map(s => `<option value="${esc(s.id)}" ${s.id === sel ? "selected" : ""}>${esc(s.name)}</option>`).join(""); }
  function topicOptions(subjectId, sel) {
    const sub = subjects().find(s => s.id === subjectId);
    const names = sub ? topicsFor(sub).map(t => t.name) : [];
    if (sel && !names.includes(sel)) names.push(sel);
    return `<option value="">General</option>` + names.map(n => `<option ${n === sel ? "selected" : ""}>${esc(n)}</option>`).join("");
  }
  function guessKind(e) {
    const s = (e.title + " " + e.url).toLowerCase();
    if (e.type === "video" || /youtube|youtu\.be|vimeo/.test(s)) return "video";
    if (/markscheme|mark scheme|\bms\b|mark-scheme/.test(s)) return "markscheme";
    if (/paper|\bp[123]\b|past|specimen/.test(s)) return "paper";
    if (/notes|revision|summary|docs\.google|presentation|slides/.test(s)) return "notes";
    return "link";
  }
  const keyOf = e => e.key || (e.driveId ? "g:" + e.driveId : "u:" + e.url);
  const haveKey = k => S.resources.some(r => (r.key || "u:" + r.url) === k || r.key === k);
  // everything waiting to be sorted: pages Ascent collected, plus Classroom files it wasn't sure about
  function inboxItems() { return [...INBOX.map(e => ({ ...e, source: "ascent" })), ...S.pending.map(e => ({ ...e, source: "classroom" }))]; }
  function addResource(e, subject, topic, auto) {
    if (haveKey(keyOf(e))) return;
    S.resources.push({ id: uid(), key: keyOf(e), subject, topic: topic || "", kind: guessKind(e), title: String(e.title || e.url).slice(0, 160), url: e.url,
      markscheme: "", added: Date.now(), attempts: [], auto: !!auto, from: e.from || "", course: e.course || "" });
  }
  async function removeFromInbox(e, discard) {
    if (e.source === "classroom") {
      S.pending = S.pending.filter(x => x.key !== e.key);
      if (discard) S.dismissed.push(e.key);
      save(); render(); return;
    }
    try { await invoke("study_inbox_remove", { url: e.url }); } catch {}
    INBOX = INBOX.filter(x => x.url !== e.url); render();
  }
  // Remember which subject a class belongs to; forget it if the same class gets two subjects
  function learnClass(name, subject) {
    const k = sortNorm(name).trim();
    if (!k || /^(managebac|classroom|google classroom|home|dashboard|tasks?)( managebac)?$/.test(k)) return;
    if (S.classMap[k] && S.classMap[k] !== subject && !S.classesConfirmed.includes(k)) delete S.classMap[k];
    else S.classMap[k] = subject;
  }
  // Sort what's waiting: anything Ascent is sure about gets filed; the rest stays to check
  async function autoSort() {
    let filed = 0;
    for (const e of [...INBOX]) {
      if (haveKey(keyOf(e))) { await removeFromInbox({ ...e, source: "ascent" }); continue; }
      const g = sortResource(e, subjects(), S.classMap);
      if (g.sure && g.subject) { addResource(e, g.subject, g.topic, true); filed++; await removeFromInbox({ ...e, source: "ascent" }); }
    }
    // Classroom items waiting from before: file the ones Ascent is now sure about (new sections, learned classes)
    for (const e of [...S.pending]) {
      const g = sortResource(e, subjects(), S.classMap);
      if (g.sure && g.subject) { addResource(e, g.subject, g.topic, true); S.pending = S.pending.filter(x => x.key !== e.key); filed++; }
    }
    if (filed) { save(); setStatus(`Filed ${filed} new resource${filed === 1 ? "" : "s"} by itself`); render(); }
  }
  let syncing = false;
  async function syncClassroom(manual) {
    if (syncing) return; syncing = true;
    if (manual) setStatus("Checking Classroom…");
    try {
      const res = await invoke("classroom_resources");
      for (const c of res.courses || []) if (!S.classes.includes(c.name)) S.classes.push(c.name);
      let filed = 0, waiting = 0;
      for (const it of res.items || []) {
        const e = { key: it.driveId ? "g:" + it.driveId : "u:" + it.url, title: it.title, url: it.url, course: it.course, topic: it.topic, type: it.type, from: it.course };
        if (haveKey(e.key) || S.dismissed.includes(e.key) || S.pending.some(p => p.key === e.key)) continue;
        const g = sortResource(e, subjects(), S.classMap);
        if (g.sure && g.subject) { addResource(e, g.subject, g.topic, true); filed++; }
        else { S.pending.push(e); waiting++; }
      }
      S.lastSync = Date.now(); save(); render();
      setStatus(filed || waiting ? `Classroom: ${filed} filed${waiting ? `, ${waiting} to check` : ""}` : "Classroom: nothing new");
    } catch (err) {
      // Never show the script link (it holds your token). A network blip isn't worth a red error:
      // say it quietly and try again in a few minutes.
      const text = String(err).replace(/https?:\/\/\S+/g, "").replace(/\s+/g, " ").trim();
      if (/dns|resolve|connect|timed? ?out|network|offline|unreachable|nodename|servname/i.test(text)) {
        setStatus(manual ? "Classroom: can't reach Google right now. Check your internet and try again." : "Classroom: offline, will try again in a few minutes");
        clearTimeout(syncClassroom.retry); syncClassroom.retry = setTimeout(() => syncClassroom(false), 3 * 60000);
      } else if (manual || !/no Classroom script/.test(text)) setStatus("Classroom: " + text.replace(/^Classroom:\s*/i, "").replace(/^:\s*/, "").slice(0, 140), true);
    }
    syncing = false;
  }
  $("rKind").addEventListener("change", () => $("rMsWrap").hidden = $("rKind").value !== "paper");
  $("resSearch").addEventListener("input", renderResources);
  $("resForm").addEventListener("submit", e => {
    e.preventDefault();
    let url = $("rUrl").value.trim();
    if (!/^https?:\/\//i.test(url)) { if (/^[\w-]+(\.[\w-]+)+/.test(url)) url = "https://" + url; else { msg($("rMsg"), "Paste a full link, starting with https://", true); return; } }
    let title = $("rTitle").value.trim();
    if (!title) { try { const u = new URL(url); title = u.hostname.replace(/^www\./, "") + u.pathname.replace(/\/$/, ""); } catch { title = url; } }
    S.resources.push({ id: uid(), key: "u:" + url, subject: resSubject, topic: $("rTopic").value, kind: $("rKind").value, title: title.slice(0, 140), url,
      markscheme: $("rKind").value === "paper" ? $("rMs").value.trim() : "", added: Date.now(), attempts: [] });
    save(); $("rUrl").value = ""; $("rTitle").value = ""; $("rMs").value = ""; msg($("rMsg"), "Added.");
    renderResources(); $("rUrl").focus();
  });

  // ---------- review (FSRS, like Anki) ----------
  let current = null, revealed = false, undo = null, nextAt = 0;
  const retention = () => S.profile.srs?.retention ?? 0.9;
  $("rvSub").addEventListener("change", () => { current = null; startReview(); });
  function renderReviewCount() {
    const now = Date.now(), subj = $("rvSub").value, q = dueCards(S.cards, now, subj, S);
    const lrn = q.filter(c => c.state === "learning" || c.state === "relearning").length, rev = q.filter(c => c.state === "review").length, nw = q.length - lrn - rev;
    $("rvCount").textContent = `${nw} new, ${lrn} learning, ${rev} to review`;
    const all = dueCards(S.cards, now, null, S).length;
    $("dueBadge").hidden = !all; $("dueBadge").textContent = all;
    // true retention: share of mature reviews (not learning) you got right, last 30 days
    const recent = (S.revlog || []).filter(l => l.s === "review" && now - l.at < 30 * DAY);
    $("rvStats").textContent = recent.length >= 20 ? `Remembered ${Math.round(100 * recent.filter(l => l.r > 1).length / recent.length)}% of reviews in the last 30 days (aiming for ${Math.round(retention() * 100)}%).` : "";
    if (!current && $("v-review").classList.contains("on")) startReview();
  }
  function startReview() {
    const now = Date.now(), q = dueCards(S.cards, now, $("rvSub").value, S);
    current = q[0] || null; revealed = false;
    // nothing due now: the soonest learning card, so you can come back for it
    const soon = S.cards.filter(c => !c.flagged && !c.suspended && (c.state === "learning" || c.state === "relearning") && c.due > now).sort((a, b) => a.due - b.due)[0];
    nextAt = soon ? soon.due : 0;
    drawCard();
  }
  // The card is two faces on a 3D flipper: the question, and the question with its answer.
  // Click it or press space to flip. A new card starts face up without animating.
  let shownId = null;
  function drawCard() {
    const has = !!current;
    $("rate").hidden = !(has && revealed); $("showBtn").hidden = !has || revealed; $("flagBtn").hidden = !has; $("undoBtn").hidden = !undo;
    if (!has) {
      shownId = null;
      const wait = nextAt ? ` The next learning card is back in ${fmtIvl(nextAt - Date.now())}.` : "";
      $("flash").innerHTML = `<div class="face only"><div><div class="front">All caught up.</div><p class="muted">${newLeft(S, Date.now()) <= 0 ? "That's today's new cards done." : "Add cards below or in Decks."}${wait}</p></div></div>`;
      clearTimeout(drawCard.t); if (nextAt) drawCard.t = setTimeout(startReview, Math.max(1000, nextAt - Date.now()));
      return;
    }
    if (revealed) { const p = preview(current, Date.now(), retention()); for (const k in p) $("rate").querySelector(`[data-l="${k}"]`).textContent = p[k].label; }
    if (shownId !== current.id + ":" + (current.reps || 0)) {
      shownId = current.id + ":" + (current.reps || 0);
      const tag = current.state === "new" ? "New" : current.state === "review" ? "" : "Learning";
      const where = `<div class="where">${esc(subName(current.subject))}${current.topic ? ", " + esc(current.topic) : ""}${tag ? ` <span class="tag">${tag}</span>` : ""}</div>`;
      const q = `<div class="front" style="margin-top:12px">${esc(current.front)}</div>`;
      $("flash").innerHTML = `<div class="flipper instant" role="button" tabindex="-1" aria-label="Flip card">
        <div class="face"><div>${where}${q}<p class="hint">Click or press space to flip</p></div></div>
        <div class="face back-face"><div>${where}${q}<div class="back">${esc(current.back)}</div></div></div></div>`;
    }
    const f = $("flash").querySelector(".flipper");
    f.classList.toggle("flipped", revealed);
    requestAnimationFrame(() => f.classList.remove("instant"));
  }
  function reveal() { if (!current || revealed) return; revealed = true; drawCard(); }
  $("flash").addEventListener("click", reveal);
  $("showBtn").addEventListener("click", reveal);
  $("rate").addEventListener("click", e => {
    const b = e.target.closest("[data-r]"); if (!b || !current) return;
    const now = Date.now(), g = RATINGS[b.dataset.r], c = current;
    const res = rate(c, g, now, retention());
    undo = { id: c.id, before: { ...c }, logs: (S.revlog || []).length, activity: JSON.parse(JSON.stringify(S.activity)) };
    S.revlog = S.revlog || [];
    S.revlog.push({ c: c.id, r: g, at: now, s: c.state || "new", el: c.last ? Math.round((now - c.last) / DAY) : 0 });
    if (S.revlog.length > 50000) S.revlog.splice(0, S.revlog.length - 50000);
    if ((c.state || "new") === "new") { const k = localDateKey(dayStart(now)); S.activity.newDays = S.activity.newDays || {}; S.activity.newDays[k] = (S.activity.newDays[k] || 0) + 1; }
    Object.assign(c, res.card);
    S.activity.reviews = S.activity.reviews || {}; S.activity.reviews[localDateKey(now)] = 1;
    if (res.card.leech) setStatus(`"${c.front.slice(0, 40)}" keeps slipping, so it's suspended. Try rewriting it in Decks.`);
    current = null; save(); renderLobby(); startReview(); renderReviewCount(); renderDeck();
  });
  $("undoBtn").addEventListener("click", () => {
    if (!undo) return;
    const c = S.cards.find(x => x.id === undo.id);
    if (c) { for (const k of Object.keys(c)) delete c[k]; Object.assign(c, undo.before); }
    S.revlog.length = undo.logs; S.activity = undo.activity;
    current = c; revealed = true; undo = null; save(); drawCard(); renderReviewCount(); renderLobby();
  });
  $("flagBtn").addEventListener("click", () => { if (!current) return; current.flagged = true; current = null; save(); startReview(); renderDeck(); });
  // In Review, space and 1-4 always mean the card: space flips it, then (like Anki) means Good.
  // They never "press" whatever button you clicked last.
  const ownKey = e => $("v-review").classList.contains("on") && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !e.metaKey && !e.ctrlKey;
  document.addEventListener("keydown", e => {
    if (!ownKey(e)) return;
    const map = { "1": "again", "2": "hard", "3": "good", "4": "easy" };
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
      if (e.repeat) return;
      if (!revealed) reveal(); else if (current) $("rate").querySelector('[data-r="good"]').click();
    } else if (e.key === "z" && undo) $("undoBtn").click();
    else if (revealed && map[e.key]) { e.preventDefault(); $("rate").querySelector(`[data-r="${map[e.key]}"]`).click(); }
  }, true);
  document.addEventListener("keyup", e => { if (ownKey(e) && (e.key === " " || e.key === "Enter")) e.preventDefault(); }, true);
  function addCard(c, el) {
    if (!c.front || !c.back) return;
    S.cards.push({ id: uid(), ...c, state: "new", due: Date.now(), reps: 0, lapses: 0, flagged: false, created: Date.now() });
    save(); msg(el, "Added. It comes up as a new card."); renderDeck(); renderReviewCount(); renderLobby();
  }
  $("quick").addEventListener("submit", e => {
    e.preventDefault();
    addCard({ subject: $("qSub").value, topic: "", front: $("qFront").value.trim(), back: $("qBack").value.trim() }, $("qMsg"));
    $("qFront").value = ""; $("qBack").value = ""; $("qFront").focus();
  });

  // ---------- log ----------
  let kind = "ranked";
  document.querySelectorAll(".seg [data-k]").forEach(b => b.addEventListener("click", () => {
    kind = b.dataset.k;
    document.querySelectorAll(".seg [data-k]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
    $("kindNote").textContent = kind === "ranked" ? "Timed, exam conditions, marked against the mark scheme. Moves your rank." : "Practice and drills. Tracks your progress without moving your rank.";
  }));
  $("lSub").addEventListener("change", () => { renderLogTopics(); renderLogResources(); });
  $("lRes").addEventListener("change", pickLogResource);
  function renderLogTopics() {
    const sub = subjects().find(s => s.id === $("lSub").value);
    const checked = new Set([...$("lTopics").querySelectorAll("input:checked")].map(i => i.value));
    $("lTopics").innerHTML = (sub?.topics || []).map(t => `<label><input type="checkbox" value="${esc(t)}" ${checked.has(t) ? "checked" : ""}>${esc(t)}</label>`).join("") || '<span class="small muted">No topics for this subject yet. Add them in Settings → Subjects.</span>';
    if (sub?.requireTeacher) $("lMark").value = "teacher";
  }
  function renderLogResources() {
    const papers = S.resources.filter(r => r.subject === $("lSub").value && r.kind === "paper");
    const cur = $("lRes").value;
    $("lRes").innerHTML = '<option value="">None</option>' + papers.map(r => `<option value="${esc(r.id)}">${esc(r.title)}${(r.attempts || []).length ? " (tried)" : ""}</option>`).join("");
    if ([...$("lRes").options].some(o => o.value === cur)) $("lRes").value = cur;
  }
  function pickLogResource() {
    const r = S.resources.find(x => x.id === $("lRes").value);
    if (r) { $("lSrc").value = r.title; if (r.topic) $("lTopics").querySelectorAll("input").forEach(i => { if (i.value === r.topic) i.checked = true; }); }
  }
  $("logForm").addEventListener("submit", e => {
    e.preventDefault();
    const score = parseFloat($("lScore").value), max = parseFloat($("lMax").value);
    if (!(max > 0) || !(score >= 0) || score > max) { msg($("lMsg"), "The score must be between 0 and the maximum.", true); return; }
    const s = { id: uid(), subject: $("lSub").value, kind, source: $("lSrc").value.trim(), score, max, markedBy: $("lMark").value,
      minutes: parseInt($("lMin").value) || null, topics: [...$("lTopics").querySelectorAll("input:checked")].map(i => i.value), at: Date.now() };
    S.sessions.push(s);
    const r = S.resources.find(x => x.id === $("lRes").value);
    if (r) r.attempts = [...(r.attempts || []), s.id];
    save();
    const sub = subjects().find(x => x.id === s.subject);
    const note = kind === "ranked" && sub?.requireTeacher && s.markedBy !== "teacher" ? " Self-marked, so it won't move this subject's rank." : "";
    msg($("lMsg"), `Logged ${Math.round(100 * score / max)}%.` + note);
    for (const id of ["lScore", "lMax", "lSrc", "lMin"]) $(id).value = "";
    $("lRes").value = ""; $("lTopics").querySelectorAll("input").forEach(i => i.checked = false);
    render();
  });
  function renderHistory() {
    const rows = S.sessions.slice().sort((a, b) => b.at - a.at).slice(0, 60);
    $("hist").innerHTML = `<thead><tr><th>Date</th><th>Subject</th><th>Type</th><th>Source</th><th>Score</th><th>Topics</th><th></th></tr></thead><tbody>` +
      (rows.length ? rows.map(s => `<tr><td class="num small">${new Date(s.at).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</td>
        <td>${esc(subName(s.subject))}</td><td><span class="tag ${s.kind === "ranked" ? "r" : ""}">${s.kind === "ranked" ? "Ranked" : "Unrated"}</span>${s.markedBy === "teacher" ? ' <span class="small muted">teacher</span>' : ""}</td>
        <td class="small">${esc(s.source)}</td><td class="num">${s.score}/${s.max} <span class="muted small">${Math.round(pct(s))}%</span></td>
        <td class="small muted">${esc((s.topics || []).join(", "))}</td><td><button class="x" data-sdel="${esc(s.id)}" aria-label="Delete session">✕</button></td></tr>`).join("")
        : `<tr><td colspan="7" class="muted">No sessions yet. Two ranked sessions in a subject set its first peak.</td></tr>`) + "</tbody>";
    $("hist").querySelectorAll("[data-sdel]").forEach(b => b.onclick = () => armDelete(b, () => {
      S.sessions = S.sessions.filter(x => x.id !== b.dataset.sdel);
      for (const r of S.resources) r.attempts = (r.attempts || []).filter(id => id !== b.dataset.sdel);
      save(); render();
    }));
  }

  // ---------- decks ----------
  function renderCardTopics() {
    const sub = subjects().find(s => s.id === $("cSub").value), cur = $("cTopic").value;
    $("cTopic").innerHTML = '<option value="">No topic</option>' + (sub?.topics || []).map(t => `<option>${esc(t)}</option>`).join("");
    if ([...$("cTopic").options].some(o => o.value === cur)) $("cTopic").value = cur;
  }
  $("cSub").addEventListener("change", renderCardTopics);
  $("dSub").addEventListener("change", renderDeck);
  let editing = null;
  $("cardForm").addEventListener("submit", e => {
    e.preventDefault();
    const c = { subject: $("cSub").value, topic: $("cTopic").value, front: $("cFront").value.trim(), back: $("cBack").value.trim() };
    if (editing) { Object.assign(S.cards.find(x => x.id === editing) || {}, c, { flagged: false, suspended: false, leech: false, lapses: 0 }); save(); msg($("cMsg"), "Saved."); stopEdit(); renderDeck(); }
    else { addCard(c, $("cMsg")); $("cFront").value = ""; $("cBack").value = ""; }
  });
  function stopEdit() { editing = null; $("cfTitle").textContent = "New card"; $("cSave").textContent = "Add card"; $("cCancel").hidden = true; $("cFront").value = ""; $("cBack").value = ""; }
  $("cCancel").addEventListener("click", stopEdit);
  // Paste many cards: "front | back | topic" or tab-separated (Anki, Quizlet exports)
  $("iBtn").addEventListener("click", () => {
    const subject = $("iSub").value, sub = subjects().find(s => s.id === subject);
    const topics = sub ? topicsFor(sub).map(t => t.name) : [];
    let added = 0, skipped = 0;
    for (const raw of $("iText").value.split("\n")) {
      const line = raw.trim();
      if (!line || line.startsWith("#")) continue;
      const parts = (line.includes("\t") ? line.split("\t") : line.split("|")).map(x => x.trim());
      const [front, back, topic = ""] = parts;
      if (!front || !back) { skipped++; continue; }
      if (S.cards.some(c => c.subject === subject && c.front === front)) { skipped++; continue; }
      const t = topics.find(n => n.toLowerCase() === topic.toLowerCase()) || "";
      S.cards.push({ id: uid(), subject, topic: t, front, back, state: "new", due: Date.now(), reps: 0, lapses: 0, flagged: false, created: Date.now() + added });
      added++;
    }
    if (!added) { msg($("iMsg"), skipped ? `Nothing new: ${skipped} line${skipped === 1 ? " was" : "s were"} already there or missing a back.` : "Paste some cards first.", true); return; }
    save(); $("iText").value = ""; renderDeck(); renderReviewCount(); renderLobby();
    msg($("iMsg"), `Imported ${added} card${added === 1 ? "" : "s"}${skipped ? `, skipped ${skipped}` : ""}. They're in Review as new cards.`);
  });

  // A starter deck for the subject picked above, if there is one (starter-decks.js): fills the box,
  // then Import adds only the cards you don't have yet.
  function starterFor(subjectId) {
    if (typeof STARTER_DECKS === "undefined") return null;
    const sub = subjects().find(s => s.id === subjectId); if (!sub) return null;
    const lib = syllabusFor(sub);
    const key = Object.keys(STARTER_DECKS).find(k => k === sub.id || (lib && SYLLABUS[k] === lib));
    return key ? STARTER_DECKS[key] : null;
  }
  function drawStarter() {
    const d = starterFor($("iSub").value), b = $("iStarter");
    b.hidden = !d; if (d) b.textContent = `Use the starter deck: ${d.name}`;
  }
  $("iSub").addEventListener("change", drawStarter);
  $("iStarter").addEventListener("click", () => {
    const d = starterFor($("iSub").value); if (!d) return;
    $("iText").value = d.lines.trim();
    msg($("iMsg"), `${d.lines.trim().split("\n").length} cards ready. Check them, then Import.`);
  });

  function renderDeck() {
    const f = $("dSub").value, now = Date.now();
    const list = S.cards.filter(c => !f || c.subject === f).sort((a, b) => (b.flagged - a.flagged) || (a.due - b.due));
    $("deck").innerHTML = `<thead><tr><th>Front</th><th>Back</th><th>Subject</th><th>Due</th><th></th></tr></thead><tbody>` +
      (list.length ? list.map(c => `<tr><td>${c.flagged ? '<span class="tag r">wrong</span> ' : ""}${esc(c.front)}</td><td>${esc(c.back)}</td><td class="small muted">${esc(subName(c.subject))}${c.topic ? ", " + esc(c.topic) : ""}</td>
      <td class="small num">${c.suspended ? '<span class="tag r">suspended</span>' : (c.state || "new") === "new" ? "new" : c.due <= now ? "now" : new Date(c.due).toLocaleDateString(undefined, { day: "numeric", month: "short" })}</td>
      <td style="white-space:nowrap"><button class="x" data-edit="${esc(c.id)}">Edit</button><button class="x" data-del="${esc(c.id)}" aria-label="Delete card">✕</button></td></tr>`).join("")
        : `<tr><td colspan="5" class="muted">No cards here yet. Add one above.</td></tr>`) + "</tbody>";
    $("deck").querySelectorAll("[data-edit]").forEach(b => b.onclick = () => {
      const c = S.cards.find(x => x.id === b.dataset.edit); if (!c) return;
      editing = c.id; $("cSub").value = c.subject; renderCardTopics(); $("cTopic").value = c.topic || "";
      $("cFront").value = c.front; $("cBack").value = c.back;
      $("cfTitle").textContent = "Edit card"; $("cSave").textContent = "Save card"; $("cCancel").hidden = false; $("cFront").focus();
    });
    $("deck").querySelectorAll("[data-del]").forEach(b => b.onclick = () => armDelete(b, () => { S.cards = S.cards.filter(x => x.id !== b.dataset.del); save(); renderDeck(); renderReviewCount(); }));
  }

  // ---------- setup ----------
  let setupDirty = false;
  const setDirty = d => { setupDirty = d; $("saveBar").hidden = !d; };
  $("setupForm").addEventListener("input", () => { setDirty(true); $("sMsg").textContent = ""; });
  $("setTabs").querySelectorAll("[data-pane]").forEach(b => b.onclick = () => {
    $("setTabs").querySelectorAll("[data-pane]").forEach(x => x.setAttribute("aria-selected", x === b));
    document.querySelectorAll("#v-setup .stack[data-pane]").forEach(p => p.hidden = p.dataset.pane !== b.dataset.pane);
  });
  function renderSetup() {
    const p = S.profile;
    $("sRet").innerHTML = [0.8, 0.85, 0.9, 0.93, 0.95, 0.97].map(r => `<option value="${r}">${Math.round(r * 100)}%</option>`).join("");
    $("sRet").value = String(p.srs?.retention ?? 0.9); $("sNew").value = p.srs?.newPerDay ?? 20;
    $("sPm").value = p.plan?.minutes ?? 90; $("sPs").value = p.plan?.subjects ?? 2; $("sSe").value = p.plan?.schoolEnd || "15:30";
    $("sR").value = p.target?.ranked ?? 3; $("sD").value = p.target?.reviewDays ?? 5; $("sPlan").value = p.weekendPlan || "";
    for (const [id, v] of [["sTok", p.core?.tok], ["sEe", p.core?.ee]]) { $(id).innerHTML = GRADES.map(g => `<option value="${g}">${g || "Not set"}</option>`).join(""); $(id).value = v || ""; }
    const tiers = p.tiers || DEFAULT_TIERS;
    $("sTiers").innerHTML = [7, 6, 5, 4, 3, 2].map(g => `<label class="f">Grade ${g}<input id="tier${g}" value="${esc(tiers[g] || "")}"></label>`).join("");
    const open = new Set([...$("sSubs").querySelectorAll("details[open]")].map(d => d.dataset.i));
    const box = (s, i, body) => `<details class="subj" data-i="${i}" ${open.has(String(i)) ? "open" : ""}><summary><b>${esc(s.name)}</b> <span class="muted">${esc(s.core ? "Core" : s.level)} · ${s.topics.length} topics</span></summary>${body}</details>`;
    $("sSubs").innerHTML = p.subjects.map((s, i) => s.core ? box(s, i, `
      <label class="f">Topics, one per line<textarea id="sx${i}">${esc(s.topics.join("\n"))}</textarea></label>`) : box(s, i, `
      <div class="grid2"><label class="f">Name<input id="sn${i}" value="${esc(s.name)}"></label>
      <label class="f">Level<select id="sl${i}"><option${s.level === "HL" ? " selected" : ""}>HL</option><option${s.level === "SL" ? " selected" : ""}>SL</option></select></label></div>
      <label class="f">Topics, one per line<textarea id="sx${i}">${esc(s.topics.join("\n"))}</textarea></label>
      <details class="more"><summary>Grading</summary>
        <label class="f" style="margin-top:10px">Count a session toward your grade when it's marked by<select id="st${i}"><option value="any"${!s.requireTeacher ? " selected" : ""}>Me or a teacher</option><option value="teacher"${s.requireTeacher ? " selected" : ""}>A teacher only</option></select></label>
        <p class="small muted" style="margin:10px 0 4px">Lowest percentage for each grade:</p>
        <div class="bounds">${[2, 3, 4, 5, 6, 7].map((g, j) => `<label>Grade ${g}<input id="sb${i}_${j}" type="number" min="0" max="100" value="${s.boundaries[j]}"></label>`).join("")}</div>
      </details>`)).join("");
  }
  $("setupForm").addEventListener("submit", e => {
    e.preventDefault();
    const p = S.profile;
    const subs = p.subjects.map((s, i) => s.core ? { ...s, topics: $("sx" + i).value.split("\n").map(t => t.trim()).filter(Boolean) } : ({ ...s, name: $("sn" + i).value.trim() || s.name, level: $("sl" + i).value, requireTeacher: $("st" + i).value === "teacher",
      boundaries: [0, 1, 2, 3, 4, 5].map(j => Number($(`sb${i}_${j}`).value) || 0), topics: $("sx" + i).value.split("\n").map(t => t.trim()).filter(Boolean) }));
    const bad = subs.find(s => !s.core && s.boundaries.some((b, j) => j && b < s.boundaries[j - 1]));
    if (bad) { msg($("sMsg"), `${bad.name}: boundaries must go up from grade 2 to grade 7.`, true); return; }
    const tiers = {}; for (const g of [7, 6, 5, 4, 3, 2]) tiers[g] = $("tier" + g).value.trim() || DEFAULT_TIERS[g]; tiers[1] = tiers[2];
    S.profile = { ...p, subjects: subs, tiers, weekendPlan: $("sPlan").value.trim(),
      target: { ranked: Math.max(0, parseInt($("sR").value) || 0), reviewDays: Math.min(7, Math.max(0, parseInt($("sD").value) || 0)) },
      core: { tok: $("sTok").value, ee: $("sEe").value },
      plan: { minutes: Math.max(15, parseInt($("sPm").value) || 90), subjects: Math.min(4, Math.max(1, parseInt($("sPs").value) || 2)), schoolEnd: /^\d{2}:\d{2}$/.test($("sSe").value) ? $("sSe").value : "15:30" },
      srs: { retention: Number($("sRet").value) || 0.9, newPerDay: Math.max(0, parseInt($("sNew").value) || 0) } };
    setDirty(false); save(); render();
  });
  $("impBtn").addEventListener("click", () => {
    let d;
    try { d = JSON.parse($("impText").value); } catch { msg($("impMsg"), "That isn't the copied data. Click \"Copy all data\" in v0 and paste the whole thing.", true); return; }
    if (!d || !d.profile || !Array.isArray(d.profile.subjects)) { msg($("impMsg"), "No setup found in that text. Copy it from v0's Setup page.", true); return; }
    S.profile = d.profile;
    S.sessions = (d.sessions || []).map(s => ({ ...s, id: s.id || uid() }));
    S.cards = (d.cards || []).map(c => ({ ...c, id: c.id || uid() }));
    S.activity = d.activity || { reviews: {} };
    S.cards.forEach(c => migrateCard(c, Date.now()));
    setDirty(false); save(); render();
    msg($("impMsg"), `Imported ${S.sessions.length} sessions and ${S.cards.length} cards.`);
    $("impText").value = "";
  });
  $("exportBtn").addEventListener("click", async () => {
    const data = JSON.stringify({ exported: new Date().toISOString(), profile: S.profile, sessions: S.sessions, cards: S.cards, activity: S.activity, resources: S.resources, practice: S.practice }, null, 2);
    try { await navigator.clipboard.writeText(data); msg($("xMsg"), `Copied ${S.sessions.length} sessions, ${S.cards.length} cards and ${S.resources.length} resources.`); }
    catch (err) { msg($("xMsg"), "Couldn't copy: " + err, true); }
  });

  // ---------- classes ----------
  function renderClasses() {
    const names = [...new Set([...S.classes, ...S.resources.map(r => r.course || r.from).filter(Boolean), ...Object.keys(S.classMap)])];
    const seen = new Set(), rows = [];
    for (const n of names) {
      const k = sortNorm(n).trim(); if (!k || seen.has(k)) continue; seen.add(k);
      const guess = S.classMap[k] ?? sortResource({ title: "", course: n, url: "" }, subjects(), {}).subject ?? "";
      rows.push(`<div class="classrow"><span>${esc(n)}</span><select data-class="${esc(k)}" aria-label="Subject for ${esc(n)}">
        <option value="">Not a subject class</option>${subjects().map(s => `<option value="${esc(s.id)}" ${s.id === guess ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select>
        <span class="small ${S.classMap[k] !== undefined ? "muted" : "warn"}">${S.classMap[k] !== undefined ? "Set" : "Guess"}</span></div>`);
    }
    $("classList").innerHTML = rows.join("") || `<div class="calm">No classes yet. They appear after Ascent checks Classroom, or when you open files from a ManageBac class.</div>`;
    $("classList").querySelectorAll("[data-class]").forEach(sel => sel.onchange = () => {
      const k = sel.dataset.class;
      if (sel.value) S.classMap[k] = sel.value; else S.classMap[k] = "";
      if (!S.classesConfirmed.includes(k)) S.classesConfirmed.push(k);
      // move resources from that class that Ascent filed by itself
      for (const r of S.resources) if (r.auto && sortNorm(r.course || r.from).trim() === k && sel.value) { r.subject = sel.value; }
      save(); render();
    });
  }
  $("syncBtn").addEventListener("click", () => syncClassroom(true));
  $("sylBtn").addEventListener("click", () => {
    let n = 0;
    for (const sub of S.profile.subjects) { const lib = syllabusFor(sub); if (lib) { sub.topics = lib.topics.map(t => t.name); n++; } }
    setDirty(false); save(); render(); msg($("sylMsg"), `Topics set for ${n} subjects.`);
  });
  // first run: subjects with no topics get the IB syllabus ones
  function ensureCore() {
    for (const [id, name] of [["tok", "TOK"], ["ee", "Extended Essay"], ["cas", "CAS"]]) {
      if (!S.profile.subjects.some(s => s.id === id)) S.profile.subjects.push({ id, name, core: true, level: "Core", requireTeacher: false, boundaries: [], topics: [] });
    }
  }
  function fillEmptyTopics() {
    ensureCore();
    // CAS topics from the first version (before CAS became a planning space) move to the new ones
    const cas = S.profile.subjects.find(s => s.id === "cas");
    if (cas && cas.topics.join("|") === "Experiences|CAS project|Reflections|Learning outcomes|Portfolio and forms") cas.topics = [];
    for (const sub of S.profile.subjects) { if (!sub.topics?.length) { const lib = syllabusFor(sub); if (lib) sub.topics = lib.topics.map(t => t.name); } }
  }

  // ---------- helpers ----------
  function msg(el, text, bad) { el.className = "msg " + (bad ? "err" : "ok"); el.textContent = text; clearTimeout(el._t); el._t = setTimeout(() => { el.textContent = ""; }, 6000); }
  function armDelete(b, fn) {
    if (b.dataset.armed) { fn(); return; }
    b.dataset.armed = "1"; const old = b.textContent; b.textContent = "Delete?";
    setTimeout(() => { b.textContent = old; delete b.dataset.armed; }, 3000);
  }
  function starterProfile() {
    const b = [20, 32, 44, 56, 68, 80];
    return {
      version: 1, target: { ranked: 3, reviewDays: 5 }, weekendPlan: "", core: { tok: "", ee: "" }, tiers: DEFAULT_TIERS,
      subjects: [
        { id: "math", name: "Math AI", level: "HL", requireTeacher: false, boundaries: b, topics: [] },
        { id: "physics", name: "Physics", level: "HL", requireTeacher: false, boundaries: b, topics: [] },
        { id: "cs", name: "Computer Science", level: "HL", requireTeacher: false, boundaries: b, topics: [] },
        { id: "geo", name: "Geography", level: "SL", requireTeacher: false, boundaries: b, topics: [] },
        { id: "french", name: "French ab initio", level: "SL", requireTeacher: false, boundaries: b, topics: [] },
        { id: "english", name: "English A Lang Lit", level: "SL", requireTeacher: true, boundaries: b, topics: [] }
      ]
    };
  }

  // What practice.js needs from this page
  window.Study = {
    get S() { return S; }, get CAL() { return CAL; }, save, render, setStatus, msg, esc, uid, subjects, graded, subName,
    // new flashcards, skipping any already in the deck; returns how many were added
    addCards(list) {
      let n = 0;
      for (const c of list) {
        if (!c.front || !c.back || S.cards.some(x => x.subject === c.subject && x.front === c.front)) continue;
        S.cards.push({ id: uid(), subject: c.subject, topic: c.topic || "", front: c.front, back: c.back, state: "new", due: Date.now(), reps: 0, lapses: 0, flagged: false, created: Date.now() + n });
        n++;
      }
      if (n) { save(); renderDeck(); renderReviewCount(); renderLobby(); }
      return n;
    },
    openResources(id) { resSubject = id; editingRes = null; location.hash = "#resources"; renderResources(); },
    openLog(id) { $("lSub").value = id; renderLogTopics(); renderLogResources(); location.hash = "#log"; },
    openReview(id) { $("rvSub").value = id; current = null; location.hash = "#review"; startReview(); renderReviewCount(); },
    logSession(s) { s.id = uid(); S.sessions.push(s); save(); render(); return s; },
  };

  $("prepOpen").addEventListener("click", () => window.Practice && Practice.open("prep", null, ""));

  // ---------- boot ----------
  async function boot() {
    try {
      const home = await invoke("home_data");
      if (home.accent) document.documentElement.style.setProperty("--accent", home.accent);
    } catch {}
    let loaded;
    try { loaded = await invoke("study_load"); } catch (err) { setStatus("Couldn't load your study data: " + err, true); return; }
    const d = loaded.data || {};
    S = fromDoc(d);
    fillEmptyTopics();
    S.cards.forEach(c => migrateCard(c, Date.now()));
    // a new lobby counts as unchanged starter data, so data synced from another device replaces it
    // (it isn't saved until you change something, so the starter subjects never get synced)
    BASE = clone(loaded.data || docOf());
    INBOX = loaded.inbox || [];
    if (!loaded.data) location.hash = location.hash || "#setup";
    setStatus(loaded.data ? "Saved on this Mac" : "New lobby. Import your v0 data in Setup.");
    try { CAL = await invoke("calendar_data"); } catch {}
    route(); render(); Focus.draw();
    await autoSort();
    syncClassroom(false);
    setInterval(() => syncClassroom(false), 30 * 60000);
    // refresh after the tab comes back into view, and when a page is saved with Shift+Cmd+S
    document.addEventListener("visibilitychange", async () => {
      if (document.hidden) return;
      try {
        CAL = await invoke("calendar_data");
        const loaded = await invoke("study_load");
        INBOX = loaded.inbox || [];
        // pick up changes saved elsewhere (ticks on the home page's plan) unless a save is pending here
        if (!saveTimer && loaded.data && loaded.data.activity) S.activity = loaded.data.activity;
        await autoSort(); render();
      } catch {}
    });
    listen("study_inbox", async () => { try { INBOX = (await invoke("study_load")).inbox || []; await autoSort(); render(); } catch {} });
    listen("calendar", async () => { try { CAL = await invoke("calendar_data"); renderLobby(); } catch {} });
    // another device's changes arrived (sync runs in the main window)
    listen("study_synced", async () => {
      if (saveTimer) return; // the pending save merges them in
      try {
        const disk = (await invoke("study_load")).data;
        if (mergeFromDisk(disk)) { BASE = clone(disk); render(); setStatus("Synced with your other devices"); }
      } catch {}
    });
  }
  boot();
})();
