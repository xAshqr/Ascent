// Paste and Match Style (⇧⌘V on the Mac). Ascent reads the clipboard as plain text and runs
// this in every open web view with the text as its argument: only the one that has the keyboard
// focus types it in, as if typed, so the text takes on the formatting around it.
// Same-origin frames are followed (Google Docs types into one). Returns true when it pasted.
// On Windows, WebView2 already does Ctrl+Shift+V itself, so this isn't used there.
(function (text) {
  if (typeof text !== "string" || !text || !document.hasFocus()) return false;
  let doc = document, el = doc.activeElement;
  while (el && (el.tagName === "IFRAME" || el.tagName === "FRAME")) {
    let inner = null;
    try { inner = el.contentDocument; } catch (e) { inner = null; }
    if (!inner) return false; // another site's frame: out of reach
    doc = inner; el = doc.activeElement;
  }
  if (!el) return false;
  const field = (el.tagName === "TEXTAREA" || (el.tagName === "INPUT" && /^(text|search|url|email|tel|password|)$/i.test(el.type || "")))
    && !el.readOnly && !el.disabled;
  if (!field && !el.isContentEditable) return false;
  // one-line fields would squash line breaks together; spaces read better
  const t = el.tagName === "INPUT" ? text.replace(/\r?\n/g, " ") : text.replace(/\r\n?/g, "\n");
  let ok = false;
  try { ok = doc.execCommand("insertText", false, t); } catch (e) { ok = false; }
  if (!ok && field) {
    // fallback for fields where insertText is refused
    const s = el.selectionStart ?? el.value.length, e = el.selectionEnd ?? s;
    el.setRangeText(t, s, e, "end");
    el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertFromPaste", data: t }));
    ok = true;
  }
  return ok;
})
