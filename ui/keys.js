// Shortcut hints: ⌘ keys on the Mac, Ctrl keys on Windows. Rewrites "⇧⌘1" as "Ctrl+Shift+1" in
// text and tooltips, including anything a page adds later.
(function () {
  if (!/Windows/.test(navigator.userAgent)) return;
  const RE = /([⌃⌥⇧⌘]+)([^\s⌃⌥⇧⌘·,.;:)]+)/g;
  const fix = s => s.replace(RE, (_, m, key) =>
    (m.includes("⌘") || m.includes("⌃") ? "Ctrl+" : "") + (m.includes("⌥") ? "Alt+" : "") + (m.includes("⇧") ? "Shift+" : "") + key);
  const ATTRS = ["title", "aria-label", "placeholder"];
  function walk(root) {
    if (root.nodeType === 3) { if (RE.test(root.data)) root.data = fix(root.data); RE.lastIndex = 0; return; }
    if (root.nodeType !== 1) return;
    for (const a of ATTRS) { const v = root.getAttribute(a); if (v && /[⌥⇧⌘⌃]/.test(v)) root.setAttribute(a, fix(v)); }
    for (const c of root.childNodes) walk(c);
  }
  walk(document.body);
  new MutationObserver(list => {
    for (const r of list) {
      if (r.type === "childList") r.addedNodes.forEach(walk);
      else walk(r.target);
    }
  }).observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
})();
