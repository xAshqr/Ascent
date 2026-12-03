// Run: node --test tests/
const test = require("node:test");
const assert = require("node:assert");
global.AscentSync = require("../ui/sync-logic.js");
const C = require("../ui/calendar-share.js");

const now = Date.UTC(2026, 11, 3, 12);
const cal = {
  feeds: [{ id: "f1", name: "Classroom", color: "#0a0", url: "https://script.google.com/macros/s/SECRET/exec?token=abc" },
    { id: "f2", name: "ManageBac", color: "#00a", url: "webcal://school.managebac.com/student/events/token/xyz.ics" }],
  events: [
    { uid: "b", feed: "f1", title: "Essay", description: "", url: "", utc_ms: now + 2 * 86400000, completed: false },
    { uid: "a", feed: "f2", title: "Quiz", description: "x", url: "", date: "2026-12-05", completed: false },
    { uid: "old", feed: "f1", title: "Long ago", utc_ms: now - 30 * 86400000 },
    { uid: "far", feed: "f1", title: "Far away", utc_ms: now + 90 * 86400000 },
    { uid: "gone", feed: "nofeed", title: "Feed removed", utc_ms: now },
  ],
  updated: now - 60000, errors: {}, done: ["b", "old"],
};

test("snapshot keeps events near now, sorted, and no private feed links", () => {
  const s = C.calendarSnapshot(cal, now);
  assert.deepStrictEqual(s.events.map(e => e.uid), ["b", "a"].sort((x, y) => C.calEventTime(s.events.find(e => e.uid === x)) - C.calEventTime(s.events.find(e => e.uid === y))));
  assert.strictEqual(s.feeds.f1.url, "https://script.google.com/");
  assert.strictEqual(s.feeds.f2.url, "https://school.managebac.com/");
  assert.ok(!JSON.stringify(s).includes("SECRET") && !JSON.stringify(s).includes("token"));
});

test("withCalendar copies ticks for shared events and says when nothing changed", () => {
  const s = C.calendarSnapshot(cal, now);
  const d1 = C.withCalendar({ version: 3, cards: [] }, s, cal.done);
  assert.deepStrictEqual(d1.calendar.done, { b: true });
  assert.deepStrictEqual(d1.cards, []);
  assert.strictEqual(C.withCalendar(d1, s, cal.done), null);
  // the phone unticked b: the Mac keeps the phone's answer and is told to apply it
  const d2 = JSON.parse(JSON.stringify(d1)); d2.calendar.done.b = false; d2.calendar.done.a = true;
  assert.deepStrictEqual(C.doneToApply(d2, cal.done).sort(), ["a", "b"]);
  assert.strictEqual(C.withCalendar(d2, s, cal.done), null);
});

test("calendarFromDoc gives the home page shape", () => {
  const d = C.withCalendar({}, C.calendarSnapshot(cal, now), ["a"]);
  d.calendar.done.b = false;
  const c = C.calendarFromDoc(d);
  assert.deepStrictEqual(c.done, ["a"]);
  assert.strictEqual(c.feeds.length, 2);
  assert.strictEqual(c.events.length, 2);
  assert.deepStrictEqual(C.calendarFromDoc(null).events, []);
});

test("the shared calendar syncs as one record per event and per tick", () => {
  const d = C.withCalendar({ version: 3 }, C.calendarSnapshot(cal, now), cal.done);
  const keys = [...AscentSync.flatten(d).keys()];
  assert.ok(keys.includes("calendar/events[]\tu:a"));
  assert.ok(keys.includes("calendar/done\tb"));
  assert.ok(keys.includes("calendar/feeds\tf1"));
  const back = AscentSync.unflatten(AscentSync.flatten(d), d);
  assert.deepStrictEqual(AscentSync.stable(back), AscentSync.stable(d));
});
