// Tells the freeze recorder (diag.rs) when this page's JavaScript was busy for over 1.5 seconds.
(function () {
  try {
    const invoke = window.__TAURI__.core.invoke;
    const page = location.pathname.split("/").pop() || "page";
    new PerformanceObserver(list => {
      for (const e of list.getEntries()) {
        if (e.duration > 1500) invoke("diag_page_stall", { page, ms: e.duration, what: e.name || "script" }).catch(() => {});
      }
    }).observe({ type: "longtask" });
  } catch {}
})();
