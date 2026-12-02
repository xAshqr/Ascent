// Sync between devices: turns the study data into small records, works out what changed, and
// merges changes from other devices. No network code here (that's sync.js), so it runs in the
// Mac app, the Windows app, the iPhone web app and the tests alike.
//
// The study document is split into records:
//   - each element of a list is one record   (coll "cards[]", id "i:<card id>")
//   - each key of an object, two levels deep  (coll "activity/reviews", id "2026-12-03")
//   - other values at the top level           (coll "", id "version")
// Lists of things without ids (like the review log) use a hash of the element as its id.
// Each record syncs on its own, so editing a card on the phone and logging a session on the Mac
// never overwrite each other. If the same record changes on two devices, the later edit wins.
const AscentSync = (() => {
  const DEPTH = 2;                         // objects are split this many levels deep
  const LOCAL_ONLY = new Set(["lastSync"]); // per-device keys, never synced
  const OVERLAP = 200;                      // re-read the last few server changes, in case one committed late
  const BATCH = 400;

  const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);

  // JSON with sorted keys, so the same data always gives the same text (the server reorders keys)
  function stable(v) {
    if (Array.isArray(v)) return "[" + v.map(x => x === undefined ? "null" : stable(x)).join(",") + "]";
    if (isObj(v)) return "{" + Object.keys(v).filter(k => v[k] !== undefined).sort().map(k => JSON.stringify(k) + ":" + stable(v[k])).join(",") + "}";
    return JSON.stringify(v === undefined ? null : v);
  }
  // cyrb53: a fast 53-bit string hash
  function hash(v) {
    const s = typeof v === "string" ? v : stable(v);
    let h1 = 0xdeadbeef, h2 = 0x41c6ce57;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); h1 = Math.imul(h1 ^ c, 2654435761); h2 = Math.imul(h2 ^ c, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
  }

  const segOut = s => encodeURIComponent(s);
  const segIn = s => decodeURIComponent(s);
  const keyOf = (coll, id) => coll + "\t" + id;

  /** Splits a document into records: Map key → { coll, id, data, ord }. data is not copied. */
  function flatten(doc) {
    const out = new Map();
    const put = (coll, id, data, ord) => out.set(keyOf(coll, id), { coll, id, data, ord });
    const walk = (obj, path, depth) => {
      for (const k of Object.keys(obj)) {
        const v = obj[k];
        if (v === undefined || (depth === 0 && LOCAL_ONLY.has(k))) continue;
        if (Array.isArray(v)) {
          const coll = [...path, k].map(segOut).join("/") + "[]";
          const seen = new Map();
          v.forEach((el, i) => {
            let id = isObj(el) && (typeof el.id === "string" || typeof el.id === "number") ? "i:" + el.id
              : isObj(el) && typeof el.uid === "string" ? "u:" + el.uid : "h:" + hash(el);
            const n = (seen.get(id) || 0) + 1; seen.set(id, n);
            if (n > 1) id += "#" + n;
            put(coll, id, el, i);
          });
        } else if (isObj(v) && depth < DEPTH) {
          walk(v, [...path, k], depth + 1);
        } else {
          put(path.map(segOut).join("/"), k, v, 0);
        }
      }
    };
    if (isObj(doc)) walk(doc, [], 0);
    return out;
  }

  /** The shape of a document (its lists emptied, its split objects kept) plus its device-only keys. */
  function skeleton(doc) {
    const walk = (obj, depth) => {
      const out = {};
      for (const k of Object.keys(obj)) {
        const v = obj[k];
        if (depth === 0 && LOCAL_ONLY.has(k)) out[k] = v;
        else if (Array.isArray(v)) out[k] = [];
        else if (isObj(v) && depth < DEPTH) out[k] = walk(v, depth + 1);
      }
      return out;
    };
    return isObj(doc) ? walk(doc, 0) : {};
  }

  /** Rebuilds a document from records, in the shape of `shapeFrom`. */
  function unflatten(records, shapeFrom) {
    const doc = skeleton(shapeFrom);
    const lists = new Map();
    for (const r of records.values ? records.values() : records) {
      const segs = r.coll === "" ? [] : r.coll.split("/");
      let isList = false;
      if (segs.length && segs[segs.length - 1].endsWith("[]")) { isList = true; segs[segs.length - 1] = segs[segs.length - 1].slice(0, -2); }
      const names = segs.map(segIn);
      let o = doc;
      const upto = isList ? names.length - 1 : names.length;
      for (let i = 0; i < upto; i++) { if (!isObj(o[names[i]])) o[names[i]] = {}; o = o[names[i]]; }
      if (isList) {
        const name = names[names.length - 1];
        if (!Array.isArray(o[name])) o[name] = [];
        if (!lists.has(o[name])) lists.set(o[name], []);
        lists.get(o[name]).push(r);
      } else o[r.id] = r.data;
    }
    for (const [arr, recs] of lists) {
      recs.sort((a, b) => (a.ord ?? 0) - (b.ord ?? 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
      for (const r of recs) arr.push(r.data);
    }
    return doc;
  }

  /**
   * Three-way merge of whole documents: what changed between `base` and `mine` is kept from mine,
   * everything else comes from `theirs`. Records kept from mine stay the same objects.
   */
  function merge3(base, mine, theirs) {
    const fb = flatten(base || {}), fm = flatten(mine || {}), ft = flatten(theirs || {});
    const out = new Map();
    for (const k of new Set([...fm.keys(), ...ft.keys(), ...fb.keys()])) {
      const b = fb.get(k), m = fm.get(k), t = ft.get(k);
      const mineChanged = (b ? hash(b.data) : null) !== (m ? hash(m.data) : null);
      // unchanged here: take theirs, but keep our own object when theirs is the same
      const pick = mineChanged || (m && t && hash(m.data) === hash(t.data)) ? m : t;
      if (pick) out.set(k, pick);
    }
    const merged = unflatten(out, mine || theirs || {});
    // keys only theirs has a shape for (a new nested object) are created by unflatten as needed
    return merged;
  }

  /**
   * One sync run. io provides:
   *   getState() / setState(s)  this device's sync state { cursor, shadow, started, device }
   *   loadDoc() / saveDoc(doc)  the study document on this device
   *   pull(sinceSeq, limit)     rows changed on the server after sinceSeq, in seq order
   *   push(rows)                send changed rows (the server keeps the newest mtime)
   *   now()                     current time in ms
   * Returns { pushed, pulled, applied }.
   */
  async function run(io) {
    const st = Object.assign({ cursor: 0, shadow: {}, started: false }, (await io.getState()) || {});
    const shadow = st.shadow;
    const first = !st.started;
    const device = st.device || "";

    // 1. what's new on the server
    const rows = [];
    let since = Math.max(0, (st.cursor || 0) - OVERLAP), maxSeq = st.cursor || 0;
    for (;;) {
      const page = await io.pull(since, 1000);
      for (const r of page) { rows.push(r); since = Math.max(since, r.seq); maxSeq = Math.max(maxSeq, r.seq); }
      if (page.length < 1000) break;
    }
    const remote = new Map();
    for (const r of rows) remote.set(keyOf(r.coll, r.id), r); // later seq overwrites

    // 2. what changed here since the last sync
    const doc0 = (await io.loadDoc()) || {};
    const local0 = flatten(doc0);
    const localHash = new Map();
    for (const [k, rec] of local0) localHash.set(k, hash(rec.data));
    const now = io.now();
    const pushes = new Map();
    for (const [k, rec] of local0) {
      const h = localHash.get(k), s = shadow[k];
      if (s && !s.d && s.h === h) continue;
      if (first) {
        const r = remote.get(k);
        if (r) {
          if (!r.deleted && hash(r.data) === h) shadow[k] = { h, m: Number(r.mtime) };
          continue; // first sync on this device: the server's version wins
        }
      }
      pushes.set(k, { coll: rec.coll, id: rec.id, data: rec.data, ord: rec.ord, mtime: now, deleted: false, device });
    }
    if (!first) for (const k of Object.keys(shadow)) {
      if (shadow[k].d || local0.has(k)) continue;
      const tab = k.indexOf("\t");
      pushes.set(k, { coll: k.slice(0, tab), id: k.slice(tab + 1), data: null, ord: 0, mtime: now, deleted: true, device });
    }

    // 3. which server changes to take
    const apply = new Map();
    for (const [k, r] of remote) {
      const m = Number(r.mtime), s = shadow[k], p = pushes.get(k);
      if (p) { if (m >= p.mtime) { pushes.delete(k); apply.set(k, r); } continue; }
      if (!s || m > s.m) apply.set(k, r);
    }

    // 4. send ours
    const list = [...pushes.values()];
    for (let i = 0; i < list.length; i += BATCH) await io.push(list.slice(i, i + BATCH));
    for (const [k, p] of pushes) shadow[k] = p.deleted ? { h: "", m: p.mtime, d: 1 } : { h: localHash.get(k), m: p.mtime };

    // 5. take theirs, into the document as it is now (it may have been edited while we waited)
    let applied = 0;
    if (apply.size) {
      const doc1 = (await io.loadDoc()) || {};
      const recs = flatten(doc1);
      for (const [k, r] of apply) {
        const cur = recs.get(k);
        const editedMeanwhile = (cur ? hash(cur.data) : null) !== (local0.has(k) ? localHash.get(k) : null);
        if (editedMeanwhile) continue; // pushed on the next run
        if (r.deleted) { if (recs.delete(k)) applied++; }
        else { recs.set(k, { coll: r.coll, id: r.id, data: r.data, ord: Number(r.ord) || 0 }); applied++; }
        shadow[k] = r.deleted ? { h: "", m: Number(r.mtime), d: 1 } : { h: hash(r.data), m: Number(r.mtime) };
      }
      if (applied) await io.saveDoc(unflatten(recs, Object.keys(doc1).length ? doc1 : (doc0 || {})));
    }

    await io.setState(Object.assign(st, { cursor: maxSeq, shadow, started: true }));
    return { pushed: list.length, pulled: rows.length, applied };
  }

  return { flatten, unflatten, skeleton, merge3, run, hash, stable };
})();

if (typeof module !== "undefined") module.exports = AscentSync;
