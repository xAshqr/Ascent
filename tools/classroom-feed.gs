/**
 * Ascent: Google Classroom -> private calendar feed
 *
 * Ecolint has switched off Classroom's iCal links, so this small script makes one for you.
 * It runs in YOUR Google account (script.google.com), reads YOUR Classroom assignments with
 * Google's official Classroom API, and serves them as a calendar link only Ascent knows.
 * Turned-in work is marked as done.
 *
 * Setup (about 5 minutes):
 *  1. Go to script.google.com with your Ecolint account -> New project. Name it "Ascent Classroom feed".
 *  2. Delete what's there and paste this whole file.
 *  3. Change TOKEN below to a long random string (mash the keyboard, 30+ letters/numbers).
 *  4. Left sidebar: Services (+) -> "Google Classroom API" -> Add.
 *     Then Project Settings (gear) -> tick "Show appsscript.json manifest file in editor", open
 *     appsscript.json and add the "oauthScopes" list shown at the bottom of this file.
 *  5. Choose the function "test" at the top and click Run. Allow access when Google asks.
 *     The log should say how many assignments it found.
 *  6. Deploy -> New deployment -> type "Web app". Execute as: Me. Who has access: Anyone.
 *     (If "Anyone" isn't offered, pick what is and tell Claude.)
 *  7. Copy the Web app URL, add  ?token=YOUR_TOKEN  to the end, and paste the result into
 *     Ascent -> Calendars, named "Classroom".
 *
 * Privacy: the feed only answers when the token matches, and it only contains assignment
 * titles, classes and due dates. Change TOKEN (and redeploy) to cut off an old link.
 */

const TOKEN = 'CHANGE-ME-to-a-long-random-string';
const DAYS_BACK = 21;     // include work due up to 3 weeks ago (for overdue items)
const DAYS_AHEAD = 120;   // and up to 4 months ahead
const SKIPPED = [];       // classes the API wouldn't show (reported by test)

function doGet(e) {
  if (!e || !e.parameter || e.parameter.token !== TOKEN || TOKEN.indexOf('CHANGE-ME') === 0) {
    return ContentService.createTextOutput('Not allowed');
  }
  return ContentService.createTextOutput(buildCalendar_()).setMimeType(ContentService.MimeType.ICAL);
}

/** Run this once from the editor to grant access and check it works. */
function test() {
  const ics = buildCalendar_();
  const n = (ics.match(/BEGIN:VEVENT/g) || []).length;
  Logger.log('Found ' + n + ' assignments with due dates.');
  if (SKIPPED.length) Logger.log('Skipped ' + SKIPPED.length + ' class(es):\n' + SKIPPED.join('\n'));
  Logger.log('First lines:\n' + ics.split('\r\n').slice(0, 14).join('\n'));
}

function buildCalendar_() {
  const now = Date.now(), from = now - DAYS_BACK * 864e5, to = now + DAYS_AHEAD * 864e5;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ascent//Classroom feed//EN', 'X-WR-CALNAME:Classroom'];
  const courses = listAll_(t => Classroom.Courses.list({ studentId: 'me', courseStates: ['ACTIVE'], pageToken: t }), 'courses');
  courses.forEach(course => {
    let work;
    try {
      work = listAll_(t => Classroom.Courses.CourseWork.list(course.id, { pageToken: t, pageSize: 100 }), 'courseWork');
    } catch (err) {
      // some classes don't let students list their work through the API; skip them, keep the rest
      SKIPPED.push(course.name + ' (' + String(err.message || err).slice(0, 80) + ')');
      return;
    }
    work.forEach(w => {
      if (!w.dueDate) return;
      const d = w.dueDate, t = w.dueTime || {};
      const hasTime = w.dueTime && (t.hours !== undefined || t.minutes !== undefined);
      // Classroom gives due dates in UTC
      const due = Date.UTC(d.year, d.month - 1, d.day, t.hours || 23, t.minutes || 59);
      if (due < from || due > to) return;
      const done = turnedIn_(course.id, w.id);
      lines.push('BEGIN:VEVENT');
      lines.push('UID:classroom-' + w.id + '@ascent');
      lines.push('SUMMARY:' + esc_(course.name + ': ' + w.title));
      lines.push(hasTime ? 'DTSTART:' + stamp_(due) : 'DTSTART;VALUE=DATE:' + pad_(d.year, 4) + pad_(d.month, 2) + pad_(d.day, 2));
      if (w.alternateLink) lines.push('URL:' + w.alternateLink);
      if (w.description) lines.push('DESCRIPTION:' + esc_(w.description.slice(0, 300)));
      if (done) lines.push('STATUS:COMPLETED');
      lines.push('END:VEVENT');
    });
  });
  lines.push('END:VCALENDAR');
  return lines.join('\r\n');
}

function turnedIn_(courseId, workId) {
  try {
    const r = Classroom.Courses.CourseWork.StudentSubmissions.list(courseId, workId, { userId: 'me' });
    const s = (r.studentSubmissions || [])[0];
    return !!s && (s.state === 'TURNED_IN' || s.state === 'RETURNED');
  } catch (err) {
    return false;
  }
}

function listAll_(fetchPage, key) {
  const out = [];
  let token;
  do {
    const r = fetchPage(token);
    (r[key] || []).forEach(x => out.push(x));
    token = r.nextPageToken;
  } while (token);
  return out;
}

function esc_(s) { return String(s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n'); }
function pad_(n, w) { return String(n).padStart(w, '0'); }
function stamp_(ms) {
  const x = new Date(ms);
  return pad_(x.getUTCFullYear(), 4) + pad_(x.getUTCMonth() + 1, 2) + pad_(x.getUTCDate(), 2) + 'T' +
    pad_(x.getUTCHours(), 2) + pad_(x.getUTCMinutes(), 2) + '00Z';
}

/*
 * appsscript.json: add this inside the outer { } (keep what's already there, add a comma before it):
 *
 *  "oauthScopes": [
 *    "https://www.googleapis.com/auth/classroom.courses.readonly",
 *    "https://www.googleapis.com/auth/classroom.coursework.me.readonly"
 *  ]
 *
 * These are the student "see my own classes and my own work" permissions. Without them Apps
 * Script may ask for teacher-level access, which Google refuses for students.
 */
