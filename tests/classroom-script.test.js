// Run: node --test tests/
// The Classroom script runs in Google Apps Script; here it runs against a pretend Classroom.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");

function load(announcements, now) {
  const src = fs.readFileSync(__dirname + "/../tools/classroom-feed.gs", "utf8").replace(/const TOKEN = '[^']*'/, "const TOKEN = 'abc'");
  const ctx = {
    Classroom: { Courses: {
      list: () => ({ courses: [{ id: "g", name: "Geo Diploma SL Class 2026-27 Mr Reid" }] }),
      CourseWork: { list: () => ({ courseWork: [] }), StudentSubmissions: { list: () => ({}) } },
      Announcements: { list: () => ({ announcements }) }
    } },
    ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { ICAL: "ical", JSON: "json" } },
    Logger: { log() {} }
  };
  const realNow = Date.now; Date.now = () => now;
  try { return new Function(...Object.keys(ctx), src + "\nreturn doGet;")(...Object.values(ctx))({ parameter: { token: "abc" } }).t; }
  finally { Date.now = realNow; }
}
const NOW = Date.parse("2026-11-23T10:00:00"); // a Monday
const post = (id, text, daysAgo = 0) => ({ id, text, creationTime: new Date(NOW - daysAgo * 864e5).toISOString(), alternateLink: "https://classroom.google.com/c/g/p/" + id });
const events = ics => ics.split("\r\nBEGIN:VEVENT").slice(1).map(v => ({ title: (v.match(/SUMMARY:(.*)/) || [])[1], date: (v.match(/DTSTART;VALUE=DATE:(\d+)/) || [])[1] }));

test("a test announced in a post with a date becomes a calendar item on that date", () => {
  const e = events(load([post("1", "Reminder: there will be a summative test on population on 27/11.", 1)], NOW));
  assert.strictEqual(e.length, 1);
  assert.strictEqual(e[0].date, "20261127");
  assert.match(e[0].title, /Test announced: Reminder/);
});

test("weekdays count from when the post went up; 'next Thursday' means the coming one", () => {
  const e = events(load([post("1", "Short quiz on Friday about migration!"), post("2", "Vocab quiz next Thursday!")], NOW));
  assert.deepStrictEqual(e.map(x => x.date), ["20261127", "20261126"]);
});

test("no date: placed a week later and says so", () => {
  const e = events(load([post("1", "We will have a test soon on climate.")], NOW));
  assert.strictEqual(e[0].date, "20261130");
  assert.match(e[0].title, /date not stated/);
});

test("ordinary posts and old posts are ignored", () => {
  assert.strictEqual(events(load([post("1", "Here are the slides from today."), post("2", "Test on 1/9", 60)], NOW)).length, 0);
});
