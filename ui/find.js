// Find in page (⌘F). Ascent runs this inside the current tab: it adds a small find bar in the
// top-right corner, highlights every match, and steps through them with Enter / ⌘G.
// Written without innerHTML or <style> tags so it works on strict sites like Google's.
// Running it again just refocuses the bar. window.__ascentFind.next(1 | -1) steps from the menu.
(function () {
  if (window.__ascentFind) { window.__ascentFind.open(); return; }
  const MAX = 1000, SKIP = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEMPLATE: 1, TEXTAREA: 0 };
  let ranges = [], idx = -1, timer = null;

  const host = document.createElement("div");
  host.setAttribute("data-ascent-find", "");
  host.style.cssText = "all:initial;position:fixed;top:10px;right:14px;z-index:2147483647";
  const root = host.attachShadow({ mode: "closed" });
  const dark = matchMedia("(prefers-color-scheme: dark)").matches;
  const C = dark ? { bg: "#1d242b", ink: "#e7eaec", line: "#38424b", muted: "#9aa3ad" } : { bg: "#ffffff", ink: "#15191d", line: "#d6dad6", muted: "#5a636d" };

  const bar = el("div", "display:flex;align-items:center;gap:6px;padding:6px 6px 6px 10px;border-radius:10px;background:" + C.bg +
    ";border:1px solid " + C.line + ";box-shadow:0 6px 24px rgba(0,0,0,.18);font:13px -apple-system,system-ui,sans-serif;color:" + C.ink);
  const input = el("input", "width:200px;height:26px;border:1px solid " + C.line + ";border-radius:6px;padding:0 8px;font:13px -apple-system,system-ui,sans-serif;background:transparent;color:" + C.ink + ";outline:none");
  input.placeholder = "Find on page"; input.setAttribute("aria-label", "Find on page"); input.spellcheck = false;
  const count = el("span", "min-width:64px;text-align:right;color:" + C.muted + ";font-variant-numeric:tabular-nums");
  count.setAttribute("aria-live", "polite");
  const win = /Windows/.test(navigator.userAgent);
  const prev = button("‹", win ? "Previous match (Ctrl+Shift+G)" : "Previous match (⇧⌘G)"), next = button("›", win ? "Next match (Ctrl+G)" : "Next match (⌘G)"), close = button("✕", "Close (Esc)");
  bar.append(input, count, prev, next, close); root.append(bar);

  function el(tag, css) { const e = document.createElement(tag); e.style.cssText = css; return e; }
  function button(text, title) {
    const b = el("button", "border:0;background:transparent;color:" + C.ink + ";font:15px -apple-system,system-ui,sans-serif;width:26px;height:26px;border-radius:6px;cursor:pointer");
    b.textContent = text; b.title = title; b.setAttribute("aria-label", title); return b;
  }

  // highlights: every match softly, the current one strongly (CSS Custom Highlights where available)
  let sheetOk = false;
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync("::highlight(ascent-find){background-color:rgba(255,200,0,.45);color:inherit}::highlight(ascent-find-now){background-color:#ff9632;color:#000}");
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    sheetOk = !!(window.CSS && CSS.highlights && window.Highlight);
  } catch (e) { sheetOk = false; }

  function search(q) {
    ranges = []; idx = -1;
    if (!q) return paint();
    const needle = q.toLowerCase();
    const walker = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT, {
      acceptNode(n) {
        const p = n.parentElement;
        if (!p || SKIP[p.tagName] || p.closest("[data-ascent-find]")) return NodeFilter.FILTER_REJECT;
        return n.nodeValue && n.nodeValue.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });
    let n;
    while ((n = walker.nextNode()) && ranges.length < MAX) {
      const text = n.nodeValue.toLowerCase();
      let at = text.indexOf(needle);
      while (at !== -1 && ranges.length < MAX) {
        const r = document.createRange(); r.setStart(n, at); r.setEnd(n, at + needle.length);
        if (r.getClientRects().length) ranges.push(r); // skip hidden text
        at = text.indexOf(needle, at + needle.length);
      }
    }
    // start from the first match below the top of the screen, like Safari
    idx = ranges.length ? Math.max(0, ranges.findIndex(r => r.getBoundingClientRect().bottom > 0)) : -1;
    paint();
  }

  function paint() {
    if (sheetOk) {
      CSS.highlights.delete("ascent-find"); CSS.highlights.delete("ascent-find-now");
      if (ranges.length) {
        CSS.highlights.set("ascent-find", new Highlight(...ranges));
        if (idx >= 0) CSS.highlights.set("ascent-find-now", new Highlight(ranges[idx]));
      }
    }
    const q = input.value;
    count.textContent = !q ? "" : ranges.length ? (idx + 1) + " of " + ranges.length + (ranges.length >= MAX ? "+" : "") : "Not found";
    count.style.color = q && !ranges.length ? "#d52b1e" : C.muted;
    if (idx >= 0) {
      const r = ranges[idx], box = r.getBoundingClientRect();
      if (box.top < 60 || box.bottom > innerHeight - 20) {
        const target = r.startContainer.parentElement;
        if (target) target.scrollIntoView({ block: "center" });
      }
      if (!sheetOk) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r); }
    }
  }

  function step(d) {
    if (!ranges.length) { if (input.value) search(input.value); return; }
    idx = (idx + d + ranges.length) % ranges.length; paint();
  }

  function open() {
    if (!host.isConnected) (document.body || document.documentElement).append(host);
    const s = getSelection && String(getSelection());
    if (s && s.length < 80 && !s.includes("\n") && s !== input.value) { input.value = s; search(s); }
    input.focus(); input.select();
  }
  function shut() {
    if (sheetOk) { CSS.highlights.delete("ascent-find"); CSS.highlights.delete("ascent-find-now"); }
    const cur = idx >= 0 ? ranges[idx] : null;
    ranges = []; idx = -1; host.remove();
    if (cur) { const sel = getSelection(); sel.removeAllRanges(); sel.addRange(cur); } // leave the match selected, like Safari
  }

  input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(() => search(input.value), 120); });
  input.addEventListener("keydown", e => {
    e.stopPropagation(); // keep the page's own shortcuts out of the way while typing
    if (e.key === "Enter") { e.preventDefault(); clearTimeout(timer); if (!ranges.length) search(input.value); else step(e.shiftKey ? -1 : 1); }
    else if (e.key === "Escape") { e.preventDefault(); shut(); }
  }, true);
  ["keyup", "keypress"].forEach(t => input.addEventListener(t, e => e.stopPropagation(), true));
  prev.onclick = () => step(-1); next.onclick = () => step(1); close.onclick = shut;
  addEventListener("keydown", e => { if (e.key === "Escape" && host.isConnected && !e.defaultPrevented) shut(); });

  window.__ascentFind = { open, next: d => { if (!host.isConnected) open(); else step(d); }, close: shut };
  open();
})();
