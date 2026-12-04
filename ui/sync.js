// Sync with your Supabase project: signing in, sending and fetching changes, and a timer that
// does it every minute. Needs sync-logic.js first. Works in Ascent (requests go through the app,
// sync.rs) and in a plain browser such as the iPhone web app (requests use fetch).
const AscentCloud = (() => {
  const tauri = typeof window !== "undefined" ? window.__TAURI__ : null;
  const EVERY = 60000;
  const STORE_KEY = "ascent-sync";

  async function http(method, url, headers, body) {
    if (tauri) {
      const r = await tauri.core.invoke("sync_http", { method, url, headers, body: body ?? null });
      return { status: r.status, text: r.body };
    }
    const r = await fetch(url, { method, headers, body });
    return { status: r.status, text: await r.text() };
  }
  const parse = t => { try { return JSON.parse(t); } catch { return null; } };
  function problem(r) {
    const j = parse(r.text) || {};
    const m = j.msg || j.message || j.error_description || j.error || `the server answered ${r.status}`;
    if (/items|push_items/.test(m) && /does not exist|could not find|schema cache/i.test(m))
      return new Error("The sync table isn't set up yet: run supabase/schema.sql in your Supabase project's SQL Editor.");
    if (r.status === 401 || /JWT|invalid api key/i.test(m)) return new Error("Supabase didn't accept the sign-in: " + m);
    return new Error(m);
  }

  // ---------- this device's sync state: project, sign-in, bookkeeping ----------
  // In a browser it's kept in localStorage, unless the page provides a roomier store with
  // useStore({ get() → object, set(object) }) (the iPhone web app uses IndexedDB).
  let store = null, queue = Promise.resolve();
  function useStore(s) { store = s; }
  async function getState() {
    if (tauri) return (await tauri.core.invoke("sync_state", { patch: null })) || {};
    if (store) return (await store.get()) || {};
    try { return JSON.parse(localStorage.getItem(STORE_KEY) || "{}"); } catch { return {}; }
  }
  function patchState(p) {
    if (tauri) return tauri.core.invoke("sync_state", { patch: p });
    // one read-modify-write at a time
    const run = queue.then(async () => {
      const s = await getState();
      for (const k of Object.keys(p)) { if (p[k] === null) delete s[k]; else s[k] = p[k]; }
      if (store) await store.set(s); else localStorage.setItem(STORE_KEY, JSON.stringify(s));
      return s;
    });
    queue = run.catch(() => {});
    return run;
  }
  const deviceId = () => (tauri ? "app-" : "web-") + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const projectUrl = u => String(u || "").trim().replace(/\/+$/, "");

  // ---------- signing in ----------
  async function token(cfg, grant, body) {
    const r = await http("POST", `${cfg.url}/auth/v1/token?grant_type=${grant}`, { apikey: cfg.key, "Content-Type": "application/json" }, JSON.stringify(body));
    if (r.status !== 200) throw problem(r);
    const j = parse(r.text) || {};
    return { access: j.access_token, refresh: j.refresh_token, expires: Date.now() + (j.expires_in || 3600) * 1000, user: j.user && j.user.id, email: j.user && j.user.email };
  }
  async function keep(cfg, t, email) {
    const old = await getState();
    const fresh = old.user && old.user !== t.user; // a different account: start the bookkeeping over
    await patchState({
      url: cfg.url, key: cfg.key, email: t.email || email, access: t.access, refresh: t.refresh, expires: t.expires, user: t.user,
      device: old.device || deviceId(), lastError: null,
      ...(fresh ? { cursor: null, shadow: null, started: null, lastSync: null } : {}),
    });
  }
  async function signIn(url, key, email, password) {
    const cfg = { url: projectUrl(url), key: String(key || "").trim() };
    if (!/^https:\/\//.test(cfg.url) || !cfg.key) throw new Error("Fill in the project URL (https://….supabase.co) and the anon key.");
    await patchState({ url: cfg.url }); // lets the app send requests to a custom project address
    await keep(cfg, await token(cfg, "password", { email, password }), email);
  }
  /** Creates the account. Answers true if signed in, false if Supabase wants the email confirmed first. */
  async function signUp(url, key, email, password) {
    const cfg = { url: projectUrl(url), key: String(key || "").trim() };
    if (!/^https:\/\//.test(cfg.url) || !cfg.key) throw new Error("Fill in the project URL (https://….supabase.co) and the anon key.");
    await patchState({ url: cfg.url, key: cfg.key });
    const r = await http("POST", `${cfg.url}/auth/v1/signup`, { apikey: cfg.key, "Content-Type": "application/json" }, JSON.stringify({ email, password }));
    if (r.status !== 200) throw problem(r);
    const j = parse(r.text) || {};
    if (!j.access_token) return false;
    await keep(cfg, { access: j.access_token, refresh: j.refresh_token, expires: Date.now() + (j.expires_in || 3600) * 1000, user: j.user && j.user.id, email: j.user && j.user.email }, email);
    return true;
  }
  async function signOut() { await patchState({ access: null, refresh: null, expires: null }); }
  async function accessToken(st) {
    if (st.access && st.expires - 60000 > Date.now()) return st.access;
    if (!st.refresh) throw new Error("Not signed in");
    const t = await token(st, "refresh_token", { refresh_token: st.refresh });
    await patchState({ access: t.access, refresh: t.refresh, expires: t.expires });
    return t.access;
  }

  // ---------- one sync ----------
  function api(st, tok) {
    const h = { apikey: st.key, Authorization: "Bearer " + tok, "Content-Type": "application/json" };
    return {
      async pull(since, limit) {
        const r = await http("GET", `${st.url}/rest/v1/items?select=coll,id,data,ord,mtime,deleted,seq&seq=gt.${since}&order=seq.asc&limit=${limit}`, h);
        if (r.status !== 200) throw problem(r);
        return parse(r.text) || [];
      },
      // How far this device's clock is from the server's, in ms (0 if the project doesn't have
      // server_now yet: run supabase/schema.sql again to add it).
      async clockOffset() {
        const t0 = Date.now();
        const r = await http("POST", `${st.url}/rest/v1/rpc/server_now`, h, "{}");
        const t1 = Date.now(), server = Number(parse(r.text));
        if (r.status !== 200 || !Number.isFinite(server)) return 0;
        return Math.round(server - (t0 + t1) / 2);
      },
      async push(rows) {
        const r = await http("POST", `${st.url}/rest/v1/rpc/push_items`, h, JSON.stringify({ rows }));
        if (r.status !== 200 && r.status !== 204) throw problem(r);
      },
    };
  }
  /** AscentSync.run in a Web Worker (sync-worker.js), so the page stays responsive; falls back
   *  to running it here if workers aren't available. */
  let worker = null, runs = 0, noWorker = false;
  function runOffThread(io) {
    if (noWorker || typeof Worker === "undefined") return AscentSync.run(io);
    try { worker = worker || new Worker("sync-worker.js"); } catch { return AscentSync.run(io); }
    const w = worker, id = ++runs;
    return new Promise((resolve, reject) => {
      const onMsg = async e => {
        const m = e.data;
        if (m.done === id) { w.removeEventListener("message", onMsg); w.removeEventListener("error", onErr); m.error ? reject(new Error(m.error)) : resolve(m.value); return; }
        if (!m.name) return;
        try { w.postMessage({ reply: m.id, value: await io[m.name](...m.args) }); }
        catch (err) { w.postMessage({ reply: m.id, error: String((err && err.message) || err) }); }
      };
      // the worker couldn't load (some webviews refuse them): do it here instead, from now on
      const onErr = () => {
        w.removeEventListener("message", onMsg); w.removeEventListener("error", onErr);
        noWorker = true; worker = null;
        AscentSync.run(io).then(resolve, reject);
      };
      w.addEventListener("message", onMsg);
      w.addEventListener("error", onErr);
      w.postMessage({ start: id });
    });
  }

  let running = null;
  /** Syncs once. docIO: { load() → study data or null, save(data) }. Several calls at once share one run. */
  function syncNow(docIO) {
    if (running) return running;
    running = (async () => {
      const st = await getState();
      if (!st.url || !st.refresh) return { skipped: true };
      try {
        const a = api(st, await accessToken(st));
        const offset = await a.clockOffset().catch(() => 0);
        const res = await runOffThread({
          getState: async () => ({ cursor: st.cursor || 0, shadow: st.shadow || {}, started: !!st.started, device: st.device }),
          setState: async s => { await patchState({ cursor: s.cursor, shadow: s.shadow, started: true }); },
          loadDoc: docIO.load, saveDoc: docIO.save, pull: a.pull, push: a.push, now: () => Date.now() + offset,
        });
        await patchState({ lastSync: Date.now(), lastError: null, lastResult: res, clockOffset: offset });
        return res;
      } catch (e) {
        await patchState({ lastError: String((e && e.message) || e), lastErrorAt: Date.now() }).catch(() => {});
        throw e;
      }
    })().finally(() => { running = null; });
    return running;
  }

  /** In Ascent: the study data is study.json, and open pages are told when sync changed it. */
  const appDoc = tauri && {
    load: async () => (await tauri.core.invoke("study_load")).data,
    save: async d => { await tauri.core.invoke("study_save", { data: d }); await tauri.event.emit("study_synced"); },
  };

  /** Syncs a few seconds after start, then every minute. Answers { now(), soon() }. */
  function startLoop(docIO, onDone) {
    let timer = null, soonTimer = null;
    const go = async () => {
      clearTimeout(timer); clearTimeout(soonTimer);
      try { const r = await syncNow(docIO); onDone && onDone(null, r); } catch (e) { onDone && onDone(e); }
      timer = setTimeout(go, EVERY);
    };
    timer = setTimeout(go, 3000);
    return { now: go, soon: () => { clearTimeout(soonTimer); soonTimer = setTimeout(go, 4000); } };
  }

  return { useStore, getState, patchState, signIn, signUp, signOut, syncNow, startLoop, appDoc };
})();
