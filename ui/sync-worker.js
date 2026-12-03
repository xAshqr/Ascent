// Runs a sync (AscentSync.run, sync-logic.js) off the page's main thread, so splitting and
// comparing every record doesn't freeze the toolbar. Reading and saving the study data, and
// talking to Supabase, still happen on the page: each io call is a message there and back.
importScripts("sync-logic.js");

let next = 0;
const waiting = new Map();
const call = (name, ...args) => new Promise((resolve, reject) => {
  const id = ++next;
  waiting.set(id, { resolve, reject });
  postMessage({ id, name, args });
});

onmessage = async e => {
  const m = e.data;
  if (m.reply) {
    const w = waiting.get(m.reply);
    waiting.delete(m.reply);
    if (w) m.error ? w.reject(new Error(m.error)) : w.resolve(m.value);
    return;
  }
  if (m.start) {
    try {
      const value = await AscentSync.run({
        getState: () => call("getState"),
        setState: s => call("setState", s),
        loadDoc: () => call("loadDoc"),
        saveDoc: d => call("saveDoc", d),
        pull: (since, limit) => call("pull", since, limit),
        push: rows => call("push", rows),
        now: () => Date.now(),
      });
      postMessage({ done: m.start, value });
    } catch (err) {
      postMessage({ done: m.start, error: String((err && err.message) || err) });
    }
  }
};
