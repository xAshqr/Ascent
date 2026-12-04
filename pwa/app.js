// Ascent on the iPhone: Today (top 3, the plan, what's due), Review, Practice, Blurt and Focus.
// The same study data as the Mac, kept on the phone in IndexedDB and synced through Supabase
// (sync.js). All the rules come from the shared files in ui/; this file only draws and saves.
(() => {
  const $ = id => document.getElementById(id);
  const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  const fmtClock = ms => { const s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ":" + String(s % 60).padStart(2, "0"); };
  const ago = t => { const m = Math.round((Date.now() - t) / 60000); return m < 1 ? "just now" : m < 60 ? `${m} min ago` : m < 1440 ? `${Math.round(m / 60)} h ago` : `${Math.round(m / 1440)} days ago`; };
  function toast(text) { const t = $("toast"); t.textContent = text; t.classList.add("on"); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove("on"), 2400); }
  function msg(el, text, bad) { el.className = "msg " + (bad ? "err" : "ok"); el.textContent = text; }

  // ---------- storage on the phone: IndexedDB (localStorage is too small for a big revlog) ----------
  const idb = (() => {
    let dbp = null;
    const db = () => dbp || (dbp = new Promise((ok, no) => {
      const r = indexedDB.open("ascent", 1);
      r.onupgradeneeded = () => r.result.createObjectStore("kv");
      r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error);
    }));
    const tx = async (mode, fn) => { const d = await db(); return new Promise((ok, no) => { const t = d.transaction("kv", mode); const r = fn(t.objectStore("kv")); t.oncomplete = () => ok(r && r.result); t.onerror = () => no(t.error); }); };
    return { get: k => tx("readonly", s => s.get(k)), set: (k, v) => tx("readwrite", s => s.put(v, k)) };
  })();
  AscentCloud.useStore({ get: () => idb.get("sync"), set: s => idb.set("sync", s) });
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});

  // ---------- the study document ----------
  let D = null;           // the whole study data, same shape as study.json on the Mac
  let saveTimer = null;
  const clone = v => (typeof structuredClone === "function" ? structuredClone(v) : JSON.parse(JSON.stringify(v)));
  function ensure() {
    D.cards = D.cards || []; D.sessions = D.sessions || []; D.resources = D.resources || []; D.revlog = D.revlog || [];
    D.activity = D.activity || {}; D.activity.reviews = D.activity.reviews || {};
    D.practice = D.practice || {};
    for (const k of ["attempts", "flagged", "blurts", "own"]) D.practice[k] = D.practice[k] || [];
    D.practice.points = D.practice.points || {};
  }
  // a view of D in the shape study-logic.js expects
  const S = () => ({ profile: D.profile, sessions: D.sessions || [], cards: D.cards || [], activity: D.activity || { reviews: {} }, resources: D.resources || [], revlog: D.revlog || [], practice: D.practice || {}, projects: D.projects || [] });
  const CAL = () => calendarFromDoc(D);
  const subjects = () => (D && D.profile && D.profile.subjects) || [];
  const graded = () => subjects().filter(s => !s.core);
  const subName = id => (subjects().find(s => s.id === id) || {}).name || id;
  const topicsOf = id => { const s = subjects().find(x => x.id === id); return s ? topicsFor(s).map(t => t.name) : []; };
  const retention = () => (D.profile.srs && D.profile.srs.retention) || 0.9;

  /** Change the data: fn(D), then save on the phone and sync soon. */
  function change(fn) {
    ensure();
    fn(D);
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 200);
    loop && loop.soon();
    badge();
  }
  async function flush() { clearTimeout(saveTimer); saveTimer = null; if (D) await idb.set("doc", D).catch(e => toast("Couldn't save on this phone: " + e)); }

  // ---------- sync ----------
  let loop = null, syncing = false;
  const docIO = {
    load: async () => (D ? clone(D) : null),
    save: async d => { D = d; await idb.set("doc", D); afterSync(); },
  };
  async function drawSync(err) {
    const st = await AscentCloud.getState().catch(() => ({}));
    const chip = $("syncChip");
    chip.classList.toggle("busy", syncing);
    const bad = err || (st.lastError && (!st.lastSync || st.lastErrorAt > st.lastSync));
    chip.classList.toggle("bad", !!bad && !syncing);
    $("syncTxt").textContent = syncing ? "Syncing…" : bad ? "Offline" : st.lastSync ? "Synced " + ago(st.lastSync) : "Not synced";
    if (VIEW === "settings") drawSettings();
  }
  function startSync() {
    if (loop) return;
    loop = AscentCloud.startLoop(docIO, err => { syncing = false; drawSync(err); });
    const now = loop.now; // "Sync now" shows as running until it's done
    loop.now = () => { syncing = true; drawSync(); return now(); };
  }
  function afterSync() {
    badge();
    // redraw only what can't be mid-way through something
    if (VIEW === "today") drawToday();
    if (VIEW === "review" && !curId) startReview();
    if (VIEW === "practice" && stage === "answer" && !($("qAns") && $("qAns").value)) drawPractice();
  }

  // ---------- views ----------
  const VIEWS = ["setup", "loading", "today", "review", "practice", "blurt", "focus", "settings"];
  let VIEW = "";
  function route() {
    let v = location.hash.slice(1).split("/")[0] || "today";
    if (!VIEWS.includes(v) || v === "setup" || v === "loading") v = "today";
    show(v);
  }
  function show(v) {
    VIEW = v;
    for (const x of VIEWS) $("v-" + x).classList.toggle("on", x === v);
    const inApp = !["setup", "loading"].includes(v);
    $("tabs").hidden = !inApp;
    document.querySelectorAll("#tabs a").forEach(a => { if (a.dataset.v === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); });
    if (v === "today") drawToday();
    if (v === "review") { fillSubjects($("rvSub"), true); startReview(); }
    if (v === "practice") drawPractice();
    if (v === "blurt") drawBlurt();
    if (v === "focus") drawFocus();
    if (v === "settings") drawSettings();
    window.scrollTo(0, 0);
  }
  window.addEventListener("hashchange", () => { if (D) route(); });
  function fillSubjects(sel, withAll) {
    const cur = sel.value;
    sel.innerHTML = (withAll ? '<option value="">All subjects</option>' : "") + graded().map(s => `<option value="${esc(s.id)}">${esc(s.name)}</option>`).join("");
    if ([...sel.options].some(o => o.value === cur)) sel.value = cur;
  }
  function badge() {
    if (!D || !D.profile) return;
    const n = dueCards(D.cards || [], Date.now(), null, S()).length;
    $("dueBadge").hidden = !n; $("dueBadge").textContent = n > 99 ? "99+" : n;
  }

  // ---------- Today ----------
  const todayKey = () => localDateKey(Date.now());
  // minutes of real work today (Focus timer, questions, blurts, sessions, flashcards): study-logic.js
  function studiedToday() { return Object.values(workToday(S(), Date.now()).mins).reduce((n, m) => n + m, 0); }
  function drawToday() {
    if (!D || !D.profile) return;
    const now = Date.now(), cal = CAL(), s = S();
    $("tDate").textContent = new Date().toLocaleDateString(undefined, { weekday: "long", day: "numeric", month: "long" });
    let plan = planDay(s, cal, now);
    // blocks tick themselves once today's work covers them (study-logic.js, "proof")
    if (earnedTicks(s, plan, now).length) { change(d => { applyEarnedTicks(d, plan, now); }); plan = planDay(S(), cal, now); }
    const done = studiedToday(), goal = plan.minutes || (D.profile.plan && D.profile.plan.minutes) || 90;
    const wk = weekSummary(s, now);
    $("tProgress").innerHTML = `<div class="card progress"><div class="row" style="justify-content:space-between"><b>${done} of ${goal} minutes</b><span class="small muted">${done >= goal ? "Goal done" : goal - done + " to go"}</span></div>
      <div class="bar"><i style="width:${Math.min(100, (100 * done) / Math.max(1, goal))}%"></i></div>
      <div class="small muted" style="margin-top:6px">This week ${fmtMinutes(wk.total)}, ${wk.atGoal} of ${wk.daysSoFar} days at goal · last week ${fmtMinutes(wk.lastTotal)}</div></div>`;

    // top 3
    const tasks = lobbyTasks(s, cal, now);
    const icon = { deadline: "⏰", review: "🃏", ranked: "📝", stale: "↻", milestone: "🎯" };
    $("tTasks").innerHTML = tasks.length ? tasks.map((t, i) => {
      const href = t.kind === "deadline" ? t.href : t.kind === "milestone" ? "" : t.kind === "review" ? "#review" : "#practice/" + encodeURIComponent(t.subject || "");
      const ext = t.kind === "deadline" && href ? ' target="_blank" rel="noopener"' : "";
      return `<a class="card task" ${href ? `href="${esc(href)}"${ext}` : ""} data-i="${i}"><span class="ic">${icon[t.kind] || "•"}</span><span class="tx"><b>${esc(t.title)}</b><span class="small muted">${esc(t.detail || "")}</span></span>${href ? '<span class="chev">›</span>' : ""}</a>`;
    }).join("") : `<div class="card muted">Nothing urgent. Nice.</div>`;

    // the plan
    const left = (plan.cards.done ? 0 : plan.cards.minutes) + plan.blocks.filter(b => !b.done).reduce((n, b) => n + b.minutes, 0);
    $("planHead").innerHTML = `Today's plan <span style="text-transform:none;letter-spacing:0;font-weight:400"> · ${plan.minutes} min${left ? `, ${left} to go` : ", all done"}</span>`;
    const tick = (key, on) => {
      if (on) return `<span class="tick ok">✓ Done</span>`;
      const g = blockProgress(S(), plan, key, now);
      return `<span class="tick">${g.got} of ${g.need} ${g.unit}</span>`;
    };
    const cards = plan.cards.minutes ? `<div class="card pblock ${plan.cards.done ? "done" : ""}"><div class="tp"><b>Flashcards</b><span class="small muted">${plan.cards.minutes} min</span></div>
      <div class="why">${plan.cards.due} due today · warm up with quick recall</div>
      <div class="acts"><a class="btn" href="#review">Start</a>${tick("cards", plan.cards.done)}</div></div>` : "";
    $("tPlan").innerHTML = cards + plan.blocks.map(b => `<div class="card pblock ${b.done ? "done" : ""}">
      <div class="tp"><b>${esc(b.name)}${b.need ? `<span class="need ${b.need}">${b.need === "required" ? "Required" : "Recommended"}</span>` : ""}</b><span class="small muted">${b.minutes} min</span></div>
      <div class="why">${esc(b.reasons.join(", ") || "keeps it fresh")}</div>
      <div>${esc(b.focus)}</div>
      <div class="acts"><a class="btn" href="${esc(blockLink(b))}">Start</a><a class="btn ghost" href="#focus/${encodeURIComponent(b.subject)}/${b.minutes}">Timer</a>${tick(b.subject, b.done)}</div></div>`).join("");
    const p = plan;
    $("tPlan").insertAdjacentHTML("beforeend", p.boost ? `<div class="boostrow">${p.boost.on ? "30 extra minutes for tomorrow's tests" : "Tests tomorrow: want 30 more minutes for them?"} <a href="#" data-boost="${p.boost.on ? 0 : 1}">${p.boost.on ? "Undo" : "Add 30 min"}</a></div>` : "");
    $("tPlan").querySelectorAll("[data-boost]").forEach(a => a.onclick = ev => {
      ev.preventDefault();
      change(d => { d.activity.boost = d.activity.boost || {}; if (a.dataset.boost === "1") d.activity.boost[todayKey()] = true; else delete d.activity.boost[todayKey()]; });
      drawToday();
    });
    drawDue(cal, now);
  }
  // where a plan block's Start goes on the phone
  function blockLink(b) {
    const a = b.action || {};
    if (a.mode === "questions") return "#practice/" + encodeURIComponent(b.subject) + "/" + encodeURIComponent(a.topic || "");
    return "#practice/" + encodeURIComponent(b.subject);
  }
  function drawDue(cal, now) {
    if (!D.calendar) {
      $("tDue").innerHTML = `<div class="card small muted">Deadlines show up here once Ascent on your Mac has updated and synced (it shares the next five weeks of ManageBac and Classroom).</div>`;
      return;
    }
    const feeds = Object.fromEntries(cal.feeds.map(f => [f.id, f])), done = new Set(cal.done);
    const dayKey = d => localDateKey(d.getTime());
    const today = dayKey(new Date()), horizon = now + 7 * DAY;
    const late = cal.events.filter(e => { const t = dueOf(e).at.getTime(); return t < now && now - t < 72 * 3600e3 && !done.has(e.uid) && !e.completed && dayKey(dueOf(e).at) < today && !e.uid.startsWith("sheet:"); });
    const soon = cal.events.filter(e => { const t = dueOf(e).at.getTime(); return dayKey(dueOf(e).at) >= today && t <= horizon; }).sort((a, b) => dueOf(a).at - dueOf(b).at);
    const item = (e, isLate) => {
      const f = feeds[e.feed] || { color: "", name: "" }, d = dueOf(e), on = done.has(e.uid) || e.completed, link = eventLink(e, f);
      const time = d.allDay ? (e.uid.startsWith("sheet:") ? "May come up in class" : "All day") : d.at.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
      const when = isLate ? d.at.toLocaleDateString(undefined, { weekday: "short" }) + " " + d.at.getDate() + " · " : "";
      const title = link ? `<a class="ti" href="${esc(link)}" target="_blank" rel="noopener">${esc(e.title)}</a>` : `<span class="ti">${esc(e.title)}</span>`;
      return `<div class="item ${on ? "done" : ""} ${isLate ? "late" : ""}" style="--c:${esc(f.color || "var(--scree)")}">
        <input type="checkbox" data-uid="${esc(e.uid)}" ${on ? "checked" : ""} ${e.completed ? "disabled" : ""} aria-label="Done: ${esc(e.title)}">
        <div>${title}${isTestEvent(e) ? '<span class="testtag">Test</span>' : ""}<div class="meta">${esc(when + time + (f.name ? " · " + f.name : ""))}</div></div></div>`;
    };
    const byDay = new Map();
    for (const e of soon) { const k = dayKey(dueOf(e).at); if (!byDay.has(k)) byDay.set(k, []); byDay.get(k).push(e); }
    const label = k => { const d = new Date(k + "T12:00"); return k === today ? "Today" : k === localDateKey(now + DAY) ? "Tomorrow" : d.toLocaleDateString(undefined, { weekday: "long" }); };
    $("tDue").innerHTML = (late.length ? `<div class="dayhead" style="color:var(--accent)">Overdue</div>${late.map(e => item(e, true)).join("")}` : "") +
      ([...byDay].map(([k, list]) => `<div class="dayhead">${label(k)} <span class="muted small">${new Date(k + "T12:00").toLocaleDateString(undefined, { day: "numeric", month: "short" })}</span></div>${list.map(e => item(e, false)).join("")}`).join("")
        || (late.length ? "" : `<div class="card muted">Nothing due in the next 7 days.</div>`)) +
      `<p class="note">From your Mac's calendars${cal.updated ? ", updated " + ago(cal.updated) : ""}.</p>`;
    $("tDue").querySelectorAll("[data-uid]").forEach(cb => cb.onchange = () => {
      change(d => { d.calendar.done = Object.assign({}, d.calendar.done, { [cb.dataset.uid]: cb.checked }); });
      drawToday();
    });
  }

  // ---------- Review (FSRS, the same scheduler as the Mac) ----------
  let curId = null, revealed = false, undo = null, nextAt = 0, shownKey = null;
  const curCard = () => (curId && (D.cards || []).find(c => c.id === curId)) || null;
  $("rvSub").addEventListener("change", () => { curId = null; startReview(); });
  function startReview() {
    if (!D || !D.profile) return;
    const now = Date.now(), cards = D.cards || [], q = dueCards(cards, now, $("rvSub").value, S());
    curId = q[0] ? q[0].id : null; revealed = false;
    const soon = cards.filter(c => !c.flagged && !c.suspended && (c.state === "learning" || c.state === "relearning") && c.due > now).sort((a, b) => a.due - b.due)[0];
    nextAt = soon ? soon.due : 0;
    countText(q);
    drawCard();
  }
  function countText(q) {
    q = q || dueCards(D.cards || [], Date.now(), $("rvSub").value, S());
    const lrn = q.filter(c => c.state === "learning" || c.state === "relearning").length, rev = q.filter(c => c.state === "review").length;
    $("rvCount").textContent = `${q.length - lrn - rev} new, ${lrn} learning, ${rev} to review`;
  }
  function drawCard() {
    const c = curCard();
    $("rate").hidden = !(c && revealed); $("showBtn").hidden = !c || revealed; $("flagBtn").hidden = !c; $("undoBtn").hidden = !undo;
    clearTimeout(drawCard.t);
    if (!c) {
      shownKey = null;
      const wait = nextAt ? ` The next learning card is back in ${fmtIvl(nextAt - Date.now())}.` : "";
      $("flash").innerHTML = `<div class="face only"><div><div class="front">All caught up.</div><p class="muted">${newLeft(S(), Date.now()) <= 0 ? "That's today's new cards done." : "Nothing else is due."}${wait}</p></div></div>`;
      if (nextAt) drawCard.t = setTimeout(startReview, Math.max(1000, nextAt - Date.now()));
      return;
    }
    if (revealed) { const p = preview(c, Date.now(), retention()); for (const k in p) $("rate").querySelector(`[data-l="${k}"]`).textContent = p[k].label; }
    const key = c.id + ":" + (c.reps || 0);
    if (shownKey !== key) {
      shownKey = key;
      const tag = (c.state || "new") === "new" ? "New" : c.state === "review" ? "" : "Learning";
      const where = `<div class="where">${esc(subName(c.subject))}${c.topic ? ", " + esc(c.topic) : ""}${tag ? `<span class="tag">${tag}</span>` : ""}</div>`;
      const q = `<div class="front" style="margin-top:12px">${esc(c.front)}</div>`;
      $("flash").innerHTML = `<div class="flipper instant" role="button" aria-label="Flip card">
        <div class="face"><div>${where}${q}<p class="hint">Tap to see the answer</p></div></div>
        <div class="face back-face"><div>${where}${q}<div class="back">${esc(c.back)}</div></div></div></div>`;
    }
    const f = $("flash").querySelector(".flipper");
    f.classList.toggle("flipped", revealed);
    requestAnimationFrame(() => f.classList.remove("instant"));
  }
  const reveal = () => { if (curCard() && !revealed) { revealed = true; drawCard(); } };
  $("flash").addEventListener("click", reveal);
  $("showBtn").addEventListener("click", reveal);
  $("rate").addEventListener("click", e => {
    const b = e.target.closest("[data-r]"), c = curCard(); if (!b || !c) return;
    const now = Date.now(), g = RATINGS[b.dataset.r];
    change(d => {
      migrateCard(c, now);
      const res = rate(c, g, now, retention());
      undo = { id: c.id, before: { ...c }, logs: d.revlog.length, activity: clone(d.activity) };
      d.revlog.push({ c: c.id, r: g, at: now, s: c.state || "new", el: c.last ? Math.round((now - c.last) / DAY) : 0 });
      if (d.revlog.length > 50000) d.revlog.splice(0, d.revlog.length - 50000);
      if ((c.state || "new") === "new") { const k = localDateKey(dayStart(now)); d.activity.newDays = d.activity.newDays || {}; d.activity.newDays[k] = (d.activity.newDays[k] || 0) + 1; }
      Object.assign(c, res.card);
      d.activity.reviews[localDateKey(now)] = 1;
      if (res.card.leech) toast("That card keeps slipping, so it's suspended. Rewrite it in Decks on the Mac.");
    });
    curId = null; startReview();
  });
  $("undoBtn").addEventListener("click", () => {
    if (!undo) return;
    const u = undo;
    change(d => {
      const c = d.cards.find(x => x.id === u.id);
      if (c) { for (const k of Object.keys(c)) delete c[k]; Object.assign(c, u.before); }
      d.revlog.length = Math.min(d.revlog.length, u.logs); d.activity = u.activity;
    });
    undo = null; curId = u.id; revealed = true; shownKey = null; countText(); drawCard();
  });
  $("flagBtn").addEventListener("click", () => {
    const c = curCard(); if (!c) return;
    change(() => { c.flagged = true; });
    toast("Flagged. Fix it in Decks on the Mac."); curId = null; startReview();
  });

  // ---------- Practice: the question bank, a question at a time ----------
  let prSub = null, prTopic = "", cur = null, stage = "answer", skip = [], answer = "";
  const bank = () => practiceQuestions(QUESTIONS, (D.practice || {}).own).map(q => ({ ...q, sub: subtopicOf(q, (SUBTOPICS[q.subject] || {})[q.topic] || []) }));
  function drawPractice() {
    if (!D || !D.profile) return;
    ensure();
    const parts = location.hash.slice(1).split("/");
    if (parts[0] === "practice" && parts[1]) {
      const id = decodeURIComponent(parts[1]);
      if (graded().some(s => s.id === id)) { prSub = id; prTopic = parts.length > 2 ? decodeURIComponent(parts[2]) : ""; cur = null; }
      history.replaceState(null, "", "#practice");
    }
    const all = bank();
    if (!prSub || !graded().some(s => s.id === prSub)) prSub = (graded().find(s => all.some(q => q.subject === s.id)) || graded()[0] || {}).id;
    $("prSubs").innerHTML = graded().map(s => `<button type="button" data-s="${esc(s.id)}" aria-pressed="${s.id === prSub}">${esc(s.name)}</button>`).join("");
    $("prSubs").querySelectorAll("[data-s]").forEach(b => b.onclick = () => { prSub = b.dataset.s; prTopic = ""; cur = null; drawPractice(); });
    const flagged = D.practice.flagged, here = all.filter(q => q.subject === prSub && !flagged.includes(q.id));
    const topics = topicsOf(prSub).filter(t => here.some(q => q.topic === t));
    if (prTopic && !topics.includes(prTopic)) prTopic = "";
    $("prTopic").innerHTML = `<option value="">All topics (${here.length})</option>` + topics.map(t => `<option value="${esc(t)}">${esc(t)} (${here.filter(q => q.topic === t).length})</option>`).join("");
    $("prTopic").value = prTopic;
    $("prTopic").onchange = () => { prTopic = $("prTopic").value; cur = null; drawPractice(); };
    const weak = weakestTopic(all, D.practice.attempts, graded().filter(s => s.id === prSub), flagged);
    $("prHint").innerHTML = weak && !prTopic ? `Weakest so far: <a href="#practice/${encodeURIComponent(prSub)}/${encodeURIComponent(weak.topic)}">${esc(weak.topic)}</a> (${weak.pct}%)` : "";
    drawQuestion(all);
  }
  function drawQuestion(all) {
    const flagged = D.practice.flagged;
    if (!cur || cur.subject !== prSub || (prTopic && cur.topic !== prTopic)) { cur = nextQuestion(all, D.practice.attempts, { subject: prSub, topic: prTopic, flagged, skip }); stage = "answer"; answer = ""; }
    if (!cur) { $("prQ").innerHTML = `<div class="card muted">No questions ${prTopic ? "on " + esc(prTopic) : "for this subject"} yet.</div>`; return; }
    const last = latestAttempts(D.practice.attempts)[cur.id];
    const head = `<div class="qmeta"><span class="tag">${esc(cur.command)}</span><span>${esc(cur.topic)}</span><span class="num marks">[${cur.marks} mark${cur.marks === 1 ? "" : "s"}]</span></div>
      <div class="qtext">${esc(cur.text)}</div>${last ? `<div class="small muted">Last time: ${last.got}/${last.of}</div>` : ""}`;
    if (stage === "answer") {
      $("prQ").innerHTML = `<div class="card qcard">${head}
        <textarea id="qAns" placeholder="Work it out here or on paper. Marks are for steps, not just the answer."></textarea>
        <div class="row"><button class="btn" type="button" id="qShow">Mark it</button><button class="btn ghost" type="button" id="qSkip">Skip</button></div></div>`;
      $("qAns").value = answer;
      $("qAns").oninput = () => { answer = $("qAns").value; };
      $("qShow").onclick = () => { answer = $("qAns").value; stage = "mark"; drawQuestion(all); };
      $("qSkip").onclick = () => { skip = [...skip.slice(-5), cur.id]; cur = null; drawQuestion(all); };
      return;
    }
    $("prQ").innerHTML = `<div class="card qcard">${head}
      ${answer.trim() ? `<div class="yours"><div class="small muted">Your answer</div>${esc(answer)}</div>` : ""}
      <div class="small muted">Tick each mark you earned. M = method, A = answer, R = reasoning.</div>
      <div class="mks">${cur.points.map((p, i) => `<label><input type="checkbox" data-i="${i}"><span>${esc(p)}</span></label>`).join("")}</div>
      <div class="row"><span class="score-big num" id="qScore">0/${cur.marks}</span><button class="btn" type="button" id="qSave" style="margin-left:auto">Save and next</button></div>
      <div class="row"><button class="link" type="button" id="qFlag">${cur.own ? "" : "This question is wrong"}</button></div></div>`;
    const sum = () => $("prQ").querySelectorAll(".mks input:checked").length;
    $("prQ").querySelectorAll(".mks input").forEach(i => i.onchange = () => { $("qScore").textContent = `${sum()}/${cur.marks}`; });
    $("qSave").onclick = () => {
      const got = sum(), q = cur;
      change(d => {
        d.practice.attempts.push({ q: q.id, got, of: q.marks, at: Date.now() });
        d.activity.practice = d.activity.practice || {}; d.activity.practice[todayKey()] = 1;
      });
      toast(`Saved ${got}/${q.marks}`);
      skip = [...skip.slice(-5), q.id]; cur = null; drawPractice();
    };
    if (cur.own) $("qFlag").hidden = true;
    else $("qFlag").onclick = () => { const id = cur.id; change(d => { if (!d.practice.flagged.includes(id)) d.practice.flagged.push(id); }); toast("Flagged. It's hidden until it's fixed."); cur = null; drawPractice(); };
  }

  // ---------- Blurt: everything you remember, one idea per line, then check it ----------
  let bl = JSON.parse(localStorage.getItem("ascent-blurt") || "null"), blSub = null, blTopic = "", blMin = 5, blTick = null;
  const keepBlurt = () => { if (bl) localStorage.setItem("ascent-blurt", JSON.stringify(bl)); else localStorage.removeItem("ascent-blurt"); };
  const points = (sub, topic) => keyPointsFor(KEY_POINTS, (D.practice || {}).points, sub, topic);
  function drawBlurt() {
    if (!D || !D.profile) return;
    clearInterval(blTick);
    const body = $("blBody");
    if (!bl) {
      if (!blSub || !graded().some(s => s.id === blSub)) blSub = (graded()[0] || {}).id;
      const topics = topicsOf(blSub);
      if (!topics.includes(blTopic)) blTopic = topics.find(t => points(blSub, t).length) || topics[0] || "";
      const n = points(blSub, blTopic).length;
      body.innerHTML = `<div class="card stack">
        <p style="margin:0">Close your notes. Write everything you remember about a topic, one idea per line: definitions, equations, examples, links. Then check it against the key points.</p>
        <select id="blS" class="sel" aria-label="Subject">${graded().map(s => `<option value="${esc(s.id)}" ${s.id === blSub ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select>
        <select id="blT" class="sel" aria-label="Topic">${topics.map(t => `<option ${t === blTopic ? "selected" : ""}>${esc(t)}</option>`).join("")}</select>
        <div class="row"><span class="small muted">Time</span><div class="seg" id="blLen">${[3, 5, 10].map(m => `<button type="button" data-l="${m}" aria-pressed="${m === blMin}">${m} min</button>`).join("")}</div></div>
        <button class="btn wide" type="button" id="blGo" ${blTopic ? "" : "disabled"}>Start</button>
        <span class="small muted">${n ? `${n} key points to check against afterwards` : "No key points for this topic yet: add them on the Mac (Practice → Blurt) to get a score."}</span></div>`;
      $("blS").onchange = () => { blSub = $("blS").value; blTopic = ""; drawBlurt(); };
      $("blT").onchange = () => { blTopic = $("blT").value; drawBlurt(); };
      $("blLen").onclick = e => { const b = e.target.closest("[data-l]"); if (b) { blMin = +b.dataset.l; drawBlurt(); } };
      $("blGo").onclick = () => { bl = { stage: "write", subject: blSub, topic: blTopic, start: Date.now(), end: Date.now() + blMin * 60000, text: "" }; keepBlurt(); drawBlurt(); setTimeout(() => $("blText") && $("blText").focus(), 50); };
      return;
    }
    if (bl.stage === "write") {
      body.innerHTML = `<div class="blurtbar"><span><b>${esc(bl.topic)}</b></span><span class="clock" id="blClock"></span><button class="btn" type="button" id="blDone">Done</button></div>
        <textarea id="blText" placeholder="One idea per line…" autocapitalize="sentences"></textarea>
        <div class="row" style="margin-top:8px"><button class="link" type="button" id="blQuit">Give up</button></div>`;
      $("blText").value = bl.text;
      $("blText").oninput = () => { bl.text = $("blText").value; keepBlurt(); };
      const done = () => {
        clearInterval(blTick);
        bl.text = $("blText") ? $("blText").value : bl.text;
        bl.used = Math.max(1, Math.round((Math.min(Date.now(), bl.end) - bl.start) / 60000));
        bl.hits = matchPoints(bl.text, points(bl.subject, bl.topic)); bl.stage = "check"; keepBlurt(); drawBlurt();
      };
      $("blDone").onclick = done;
      $("blQuit").onclick = () => { bl = null; keepBlurt(); drawBlurt(); };
      const upd = () => { const left = bl.end - Date.now(), el = $("blClock"); if (!el) { clearInterval(blTick); return; } el.textContent = fmtClock(left); el.classList.toggle("hurry", left < 60000); if (left <= 0) done(); };
      upd(); blTick = setInterval(upd, 1000);
      return;
    }
    const pts = points(bl.subject, bl.topic);
    body.innerHTML = `<div class="card stack">
      <div class="row" style="justify-content:space-between"><b>${esc(bl.topic)}: how much came back?</b><span class="score-big num" id="blScore"></span></div>
      ${pts.length ? `<div class="small muted">Ascent ticked what it thinks you covered. Untick anything you only half got, tick anything it missed.</div>
        <div class="mks">${pts.map(([c, p], i) => `<label><input type="checkbox" data-kp="${i}" ${bl.hits[i] ? "checked" : ""}><span><b>${esc(c)}</b>${c === p ? "" : ": " + esc(p)}</span></label>`).join("")}</div>`
        : `<div class="muted">No key points for this topic yet, so there's nothing to check against.</div>`}
      <details><summary class="small muted">What you wrote</summary><div class="yours" style="margin-top:8px">${esc(bl.text) || "(nothing)"}</div></details>
      ${bl.saved ? "" : `<button class="btn wide" type="button" id="blSave">Save blurt</button>`}
      ${pts.length ? `<button class="btn ghost wide" type="button" id="blCards">Make flashcards from what I missed</button>` : ""}
      <button class="btn ghost wide" type="button" id="blNew">New blurt</button><p class="msg" id="blMsg"></p></div>`;
    const read = () => [...body.querySelectorAll("[data-kp]")].map(i => i.checked);
    const score = () => { const h = read(); $("blScore").textContent = pts.length ? `${h.filter(Boolean).length} of ${pts.length}` : ""; bl.hits = h; keepBlurt(); return h; };
    body.querySelectorAll("[data-kp]").forEach(i => i.onchange = score); score();
    if ($("blSave")) $("blSave").onclick = () => {
      const h = score(), b = bl;
      change(d => {
        d.practice.blurts.push({ id: uid(), at: b.start, subject: b.subject, topic: b.topic, nodes: blurtNodes(b.topic, b.text), hit: h.filter(Boolean).length, total: pts.length, used: b.used });
        d.activity.practice = d.activity.practice || {}; d.activity.practice[todayKey()] = 1;
      });
      bl.saved = true; keepBlurt(); drawBlurt(); toast("Blurt saved");
    };
    if ($("blCards")) $("blCards").onclick = () => {
      const h = score(), missed = pts.filter((_, i) => !h[i] && pts[i][0] !== pts[i][1]);
      let n = 0;
      change(d => {
        for (const [c, p] of missed) {
          const front = `${bl.topic}: ${c}`;
          if (d.cards.some(x => x.subject === bl.subject && x.front === front)) continue;
          d.cards.push({ id: uid(), subject: bl.subject, topic: bl.topic, front, back: p, state: "new", due: Date.now(), reps: 0, lapses: 0, flagged: false, created: Date.now() + n });
          n++;
        }
      });
      msg($("blMsg"), n ? `Added ${n} card${n === 1 ? "" : "s"} to Review.` : "Nothing new to add.", !n);
    };
    $("blNew").onclick = () => { blSub = bl.subject; blTopic = bl.topic; bl = null; keepBlurt(); drawBlurt(); };
  }
  // the lines as a mind map the Mac can draw: the topic in the middle, each idea around it
  function blurtNodes(topic, text) {
    const lines = String(text).split("\n").map(l => l.replace(/^[-•*\s]+/, "").trim()).filter(Boolean).slice(0, 60);
    const nodes = [{ id: "r", label: topic, x: 0, y: 0, p: null }];
    lines.forEach((l, i) => {
      const ring = 1 + Math.floor(i / 12), a = (i % 12) / 12 * 2 * Math.PI + ring * 0.3;
      nodes.push({ id: "n" + i, label: l.slice(0, 200), x: Math.round(Math.cos(a) * 190 * ring), y: Math.round(Math.sin(a) * 120 * ring), p: "r" });
    });
    return nodes;
  }

  // ---------- Focus: a study timer that counts toward today's minutes ----------
  let fc = JSON.parse(localStorage.getItem("ascent-focus") || "null"), fcSub = null, fcMin = 25, fcTick = null;
  const keepFocus = () => { if (fc) localStorage.setItem("ascent-focus", JSON.stringify(fc)); else localStorage.removeItem("ascent-focus"); };
  function drawFocus() {
    if (!D || !D.profile) return;
    clearInterval(fcTick);
    const parts = location.hash.slice(1).split("/");
    if (parts[0] === "focus" && parts[1] && !fc) { fcSub = decodeURIComponent(parts[1]); if (+parts[2]) fcMin = Math.min(120, +parts[2]); history.replaceState(null, "", "#focus"); }
    const body = $("fcBody"), done = studiedToday();
    if (!fc) {
      if (!fcSub) { const p = planDay(S(), CAL(), Date.now()).blocks.find(b => !b.done); fcSub = p ? p.subject : (graded()[0] || {}).id; }
      const mins = [10, 15, 25, 45, 60]; if (!mins.includes(fcMin)) mins.push(fcMin);
      body.innerHTML = `<div class="card stack">
        <p style="margin:0">Pick a subject and go. When the time's up it counts as proof for today's plan (${done} minutes of work so far): a block ticks itself at two thirds of its minutes.</p>
        <select id="fcS" class="sel" aria-label="Subject">${graded().map(s => `<option value="${esc(s.id)}" ${s.id === fcSub ? "selected" : ""}>${esc(s.name)}</option>`).join("")}</select>
        <div class="seg" id="fcLen" style="justify-self:start;flex-wrap:wrap">${mins.sort((a, b) => a - b).map(m => `<button type="button" data-l="${m}" aria-pressed="${m === fcMin}">${m}</button>`).join("")}</div>
        <button class="btn wide" type="button" id="fcGo">Start ${fcMin} minutes</button></div>`;
      $("fcS").onchange = () => { fcSub = $("fcS").value; };
      $("fcLen").onclick = e => { const b = e.target.closest("[data-l]"); if (b) { fcMin = +b.dataset.l; drawFocus(); } };
      $("fcGo").onclick = () => { fc = { subject: fcSub, start: Date.now(), end: Date.now() + fcMin * 60000, minutes: fcMin }; keepFocus(); drawFocus(); };
      return;
    }
    const R = 54, C = 2 * Math.PI * R;
    body.innerHTML = `<div class="ring"><svg viewBox="0 0 120 120"><circle class="bgc" cx="60" cy="60" r="${R}"/><circle class="fg" id="fcArc" cx="60" cy="60" r="${R}" stroke-dasharray="${C}"/></svg>
      <div class="mid"><div><div class="big" id="fcClock"></div><div class="muted">${esc(subName(fc.subject))}</div></div></div></div>
      <div class="stack"><button class="btn wide" type="button" id="fcEnd">Finish now</button><button class="link" type="button" id="fcQuit">Cancel, don't count it</button></div>`;
    const finish = early => {
      clearInterval(fcTick);
      const mins = early ? Math.round((Date.now() - fc.start) / 60000) : fc.minutes, sub = fc.subject;
      fc = null; keepFocus();
      if (mins >= 1) {
        const at = Date.now() - mins * 60000;
        change(d => {
          d.activity = d.activity || { reviews: {} };
          d.activity.focus = d.activity.focus || [];
          d.activity.focus.push({ id: uid(), subject: sub, minutes: mins, at });
        });
        toast(`${mins} minutes of ${subName(sub)} added to today`);
      }
      drawFocus();
    };
    $("fcEnd").onclick = () => finish(true);
    $("fcQuit").onclick = () => { clearInterval(fcTick); fc = null; keepFocus(); drawFocus(); };
    const upd = () => {
      if (!fc || !$("fcClock")) { clearInterval(fcTick); return; }
      const left = fc.end - Date.now();
      $("fcClock").textContent = fmtClock(left);
      $("fcArc").style.strokeDashoffset = C * (1 - Math.max(0, left) / (fc.end - fc.start));
      if (left <= 0) { if (navigator.vibrate) navigator.vibrate(300); finish(false); }
    };
    upd(); fcTick = setInterval(upd, 1000);
  }

  // ---------- Sync settings ----------
  async function drawSettings() {
    const st = await AscentCloud.getState().catch(() => ({}));
    const err = st.lastError && (!st.lastSync || st.lastErrorAt > st.lastSync) ? st.lastError : "";
    $("stBody").innerHTML = `<div class="stack">
      <div>Signed in as <b>${esc(st.email || "")}</b></div>
      <div class="small muted">${st.lastSync ? "Last synced " + ago(st.lastSync) : "Not synced yet"}${err ? `<br><span style="color:var(--accent)">${esc(err)}</span>` : ""}</div>
      <div class="small muted">${(D.cards || []).length} cards, ${(D.sessions || []).length} sessions, ${(D.calendar && D.calendar.events || []).length} upcoming deadlines on this phone.</div>
      <button class="btn wide" type="button" id="stNow">Sync now</button>
      <button class="btn ghost wide" type="button" id="stOut">Sign out</button>
      <p class="small muted">Everything is kept on this phone too, so it works offline and catches up when you're back online.</p></div>`;
    $("stNow").onclick = () => { loop.now(); toast("Syncing…"); };
    $("stOut").onclick = async e => {
      if (!e.target.dataset.armed) { e.target.dataset.armed = 1; e.target.textContent = "Sign out? Tap again"; return; }
      await flush(); await AscentCloud.signOut(); location.reload();
    };
  }

  // ---------- signing in, first sync, start ----------
  $("setupForm").addEventListener("submit", async e => {
    e.preventDefault();
    const btn = $("suGo"); btn.disabled = true; msg($("suMsg"), "Signing in…");
    try {
      await AscentCloud.signIn($("suUrl").value, $("suKey").value, $("suEmail").value.trim(), $("suPass").value);
      $("suPass").value = "";
      await firstSync();
    } catch (err) { msg($("suMsg"), String((err && err.message) || err), true); }
    finally { btn.disabled = false; }
  });
  async function firstSync() {
    show("loading"); $("loadMsg").textContent = "Getting your data from your Mac's last sync…";
    try { await AscentCloud.syncNow(docIO); }
    catch (err) { $("loadMsg").textContent = "Couldn't sync: " + ((err && err.message) || err); return; }
    if (!D || !D.profile) { $("loadMsg").innerHTML = "Signed in, but there's no study data yet.<br>Open Ascent on your Mac, sign in to sync there (Study lobby → Setup → Sync across devices), then reopen this."; startSync(); return; }
    begin();
  }
  function begin() {
    ensure();
    startSync();
    drawSync();
    badge();
    route();
  }
  async function boot() {
    const st = await AscentCloud.getState().catch(() => ({}));
    if (!st.refresh) {
      if (st.url) $("suUrl").value = st.url;
      if (st.key) $("suKey").value = st.key;
      if (st.email) $("suEmail").value = st.email;
      show("setup"); return;
    }
    D = await idb.get("doc").catch(() => null) || null;
    if (D && D.profile) begin(); else firstSync();
  }

  // back from the background: catch up, redraw the clock-based screens
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { flush(); if (loop) loop.soon(); return; }
    if (!D) return;
    if (loop) loop.now();
    if (VIEW === "today") drawToday();
    if (VIEW === "focus") drawFocus();
    if (VIEW === "blurt" && bl && bl.stage === "write") drawBlurt();
    if (VIEW === "review" && !revealed) startReview();
  });
  setInterval(() => { if (!document.hidden && D) drawSync(); }, 30000);

  if ("serviceWorker" in navigator && location.protocol === "https:") navigator.serviceWorker.register("sw.js").catch(() => {});
  boot();
})();
