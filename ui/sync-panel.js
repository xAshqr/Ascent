// Setup → Sync across devices: sign in to your Supabase project and see how sync is going.
// The syncing itself runs in Ascent's main window (index.html); this page asks it to sync now.
(function () {
  const { emit, listen } = window.__TAURI__.event;
  const $ = id => document.getElementById(id);
  const show = (text, bad) => { $("syMsg").className = "msg " + (bad ? "err" : "ok"); $("syMsg").textContent = text; };
  const ago = t => { const s = Math.round((Date.now() - t) / 1000); return s < 60 ? "just now" : s < 3600 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`; };

  async function refresh() {
    const st = await AscentCloud.getState().catch(() => ({}));
    const signedIn = !!st.refresh;
    if (!$("syUrl").value) $("syUrl").value = st.url || "";
    if (!$("syKey").value) $("syKey").value = st.key || "";
    if (!$("syEmail").value) $("syEmail").value = st.email || "";
    $("syPass").closest("label").hidden = signedIn;
    $("syIn").hidden = $("syUp").hidden = signedIn;
    $("syNow").hidden = $("syOut").hidden = !signedIn;
    for (const id of ["syUrl", "syKey", "syEmail"]) $(id).disabled = signedIn;
    if (!signedIn) return;
    if (st.lastError && (!st.lastSync || st.lastErrorAt > st.lastSync)) show("Sync problem: " + st.lastError, true);
    else if (st.lastSync) show(`Signed in as ${st.email}. Last synced ${ago(st.lastSync)}.`);
    else show(`Signed in as ${st.email}. First sync starting…`);
  }

  async function act(btn, fn) {
    btn.disabled = true;
    try { await fn(); } catch (e) { show(String((e && e.message) || e), true); } finally { btn.disabled = false; }
  }
  const fields = () => [$("syUrl").value, $("syKey").value, $("syEmail").value.trim(), $("syPass").value];

  $("syIn").addEventListener("click", () => act($("syIn"), async () => {
    await AscentCloud.signIn(...fields());
    $("syPass").value = "";
    show("Signed in. Syncing…");
    await emit("sync_now");
    await refresh();
  }));
  $("syUp").addEventListener("click", () => act($("syUp"), async () => {
    const [, , email, pass] = fields();
    if (!email || pass.length < 8) throw new Error("Use your email and a password of at least 8 characters.");
    const inNow = await AscentCloud.signUp(...fields());
    if (inNow) { $("syPass").value = ""; await emit("sync_now"); await refresh(); show("Account created and signed in. Syncing…"); }
    else show("Account created. Click the link Supabase emailed you, then Sign in here.");
  }));
  $("syNow").addEventListener("click", () => act($("syNow"), async () => { show("Syncing…"); await emit("sync_now"); }));
  $("syOut").addEventListener("click", () => act($("syOut"), async () => {
    await AscentCloud.signOut(); await refresh(); show("Signed out. Your data stays on this Mac.");
  }));

  listen("sync_status", () => refresh());
  refresh();
})();
