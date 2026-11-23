/**
 * Ascent: Google Classroom -> private calendar feed, study resources, and a tidy Drive
 *
 * Runs in YOUR Google account (script.google.com) and reads YOUR Classroom with Google's
 * official Classroom API:
 *  - Calendar: your assignments and due dates, served as a link only Ascent knows.
 *    Turned-in work is marked as done. Tests teachers announce in Stream posts are added too.
 *  - Resources: the files and links teachers post (in assignments and materials), with their
 *    class and Classroom topic, so Ascent's Study lobby files them by itself.
 *  - Drive: once an hour, sorts those files into  Ascent / <class> / <topic>  in your Drive.
 *    Past papers, mark schemes, worksheets and PDFs are COPIED (yours to annotate); notes,
 *    slides and docs teachers keep editing get a SHORTCUT (always the latest version).
 *    Your own submissions are never copied or moved.
 *
 * Setup / update:
 *  1. script.google.com (Ecolint account) -> your "Ascent Classroom feed" project.
 *  2. Copy your TOKEN line, select everything, paste this whole file, put your TOKEN line back.
 *  3. Project Settings (gear) -> "Show appsscript.json" -> open appsscript.json and replace it
 *     with the version at the bottom of this file. Save (Cmd+S).
 *  4. Choose "setup" at the top -> Run -> allow access (Google now also asks for Drive).
 *     The log shows how many assignments and resources it found, and sorts your Drive once.
 *  5. Deploy -> Manage deployments -> pencil -> Version: New version -> Deploy.
 *     The link stays the same, so nothing changes in Ascent.
 *
 * Privacy: the link only answers when the token matches. Change TOKEN and redeploy to cut off
 * an old link. The Drive sorting only touches the "Ascent" folder it creates.
 */

const TOKEN = 'CHANGE-ME-to-a-long-random-string';
const DAYS_BACK = 21;     // include work due up to 3 weeks ago (for overdue items)
const DAYS_AHEAD = 120;   // and up to 4 months ahead
const ROOT_FOLDER = 'Ascent';
const SKIPPED = [];       // classes the API wouldn't show (reported by setup)

function doGet(e) {
  if (!e || !e.parameter || e.parameter.token !== TOKEN || TOKEN.indexOf('CHANGE-ME') === 0) {
    return ContentService.createTextOutput('Not allowed');
  }
  if (e.parameter.format === 'resources') {
    return ContentService.createTextOutput(JSON.stringify(buildResources_())).setMimeType(ContentService.MimeType.JSON);
  }
  return ContentService.createTextOutput(buildCalendar_()).setMimeType(ContentService.MimeType.ICAL);
}

/** Run once after pasting: grants access, checks everything, sorts Drive, and turns on hourly sorting. */
function setup() {
  const ics = buildCalendar_();
  Logger.log('Calendar: ' + (ics.match(/BEGIN:VEVENT/g) || []).length + ' assignments with due dates.');
  const res = buildResources_();
  Logger.log('Resources: ' + res.items.length + ' files and links from ' + res.courses.length + ' classes.');
  if (SKIPPED.length) Logger.log('Skipped ' + SKIPPED.length + ' class(es):\n' + SKIPPED.join('\n'));
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'organiseDrive').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('organiseDrive').timeBased().everyHours(1).create();
  organiseDrive();
}

/** The old name, kept so "test" still works. */
function test() { setup(); }

function buildCalendar_() {
  const now = Date.now(), from = now - DAYS_BACK * 864e5, to = now + DAYS_AHEAD * 864e5;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ascent//Classroom feed//EN', 'X-WR-CALNAME:Classroom'];
  const courses = activeCourses_();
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
      if (w.description) lines.push('DESCRIPTION:' + esc_(w.description.slice(0, 1500))); // long enough to catch "test on ..." further down
      if (done) lines.push('STATUS:COMPLETED');
      lines.push('END:VEVENT');
    });
  });
  announcedTests_(courses, from, to).forEach(t => lines.push.apply(lines, t));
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

// ---------- tests announced in Stream posts ----------
// Some teachers announce tests as a post, not an assignment. Posts from the last 30 days that
// clearly announce a test become calendar items called "Test announced: ...". The date comes
// from the post ("25/11", "3 December", "Friday", "next Thursday", "tomorrow"); with no date it's
// placed a week after the post and says "date not stated".

const ANNOUNCE_ = /\b(test|quiz|exam|assessment|mock)\s+(on|is|will be|next|this|in class|date|tomorrow|:)|\b(there will be|we will have|we'll have|you will have|you'll have|we have|upcoming|prepare for|reminder:?)\s+(a|an|the|our)?\s*(summative|formative|short|unit|end[- ]of[- ]unit|vocab(ulary)?)?\s*(test|quiz|exam|assessment)\b|\b(summative|formative)\s+(test|quiz|assessment)\b|\b(test|quiz|exam)\s+(next|this)\s+(week|monday|tuesday|wednesday|thursday|friday)\b/i;
const MONTHS_ = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const DAYS_ = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** The test's date from a post, relative to when it was posted: { ms, stated }. */
function announcedDate_(text, postedMs) {
  const t = String(text || '').toLowerCase(), posted = new Date(postedMs);
  let m = t.match(/(test|quiz|exam|assessment|mock)[^.\n]{0,60}?(\d{1,2})[./](\d{1,2})(?![./]?\d{3})/);
  if (m) return fromDay_(+m[2], +m[3] - 1, posted);
  m = t.match(/(test|quiz|exam|assessment|mock)[^.\n]{0,60}?(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/);
  if (m) return fromDay_(+m[2], MONTHS_.indexOf(m[3]), posted);
  m = t.match(/(test|quiz|exam|assessment|mock)[^.\n]{0,60}?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+(\d{1,2})/);
  if (m) return fromDay_(+m[3], MONTHS_.indexOf(m[2]), posted);
  if (/\btomorrow\b/.test(t)) return { ms: posted.getTime() + 864e5, stated: true };
  m = t.match(/\b(next\s+)?(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/);
  if (m) {
    const want = DAYS_.indexOf(m[2]);
    // "Friday" and "next Friday" both mean the coming one: if that's wrong, it's early, not late
    const add = (want - posted.getDay() + 7) % 7 || 7;
    return { ms: posted.getTime() + add * 864e5, stated: true };
  }
  if (/\bnext week\b/.test(t)) return { ms: posted.getTime() + 7 * 864e5, stated: false };
  return { ms: posted.getTime() + 7 * 864e5, stated: false };
}
function fromDay_(day, month, posted) {
  if (!(day >= 1 && day <= 31 && month >= 0 && month <= 11)) return { ms: posted.getTime() + 7 * 864e5, stated: false };
  const d = new Date(posted.getFullYear(), month, day, 9);
  if (d.getTime() < posted.getTime() - 60 * 864e5) d.setFullYear(d.getFullYear() + 1);
  return { ms: d.getTime(), stated: true };
}

/** Calendar lines for tests announced in Stream posts. */
function announcedTests_(courses, from, to) {
  const out = [], since = Date.now() - 30 * 864e5;
  courses.forEach(course => {
    let posts = [];
    try { posts = listAll_(t => Classroom.Courses.Announcements.list(course.id, { pageToken: t, pageSize: 50 }), 'announcements'); }
    catch (err) { SKIPPED.push(course.name + ' (posts: ' + String(err.message || err).slice(0, 60) + ')'); return; }
    posts.forEach(p => {
      const posted = Date.parse(p.creationTime || p.updateTime || '') || 0;
      if (posted < since || !ANNOUNCE_.test(p.text || '')) return;
      const when = announcedDate_(p.text, posted);
      if (when.ms < from || when.ms > to) return;
      const d = new Date(when.ms);
      const first = String(p.text).replace(/\s+/g, ' ').trim().slice(0, 70);
      out.push([
        'BEGIN:VEVENT',
        'UID:classroom-post-' + p.id + '@ascent',
        'SUMMARY:' + esc_(course.name + ': Test announced' + (when.stated ? '' : ' (date not stated)') + ': ' + first),
        'DTSTART;VALUE=DATE:' + pad_(d.getFullYear(), 4) + pad_(d.getMonth() + 1, 2) + pad_(d.getDate(), 2),
        'URL:' + (p.alternateLink || 'https://classroom.google.com'),
        'DESCRIPTION:' + esc_((when.stated ? '' : 'The post gives no date; check with your teacher. ') + String(p.text).slice(0, 1500)),
        'END:VEVENT'
      ]);
    });
  });
  return out;
}

// ---------- resources ----------

function activeCourses_() {
  return listAll_(t => Classroom.Courses.list({ studentId: 'me', courseStates: ['ACTIVE'], pageToken: t }), 'courses');
}

/** Every file and link teachers posted, with class and Classroom topic. */
function buildResources_() {
  const items = [], seen = {}, courses = activeCourses_();
  courses.forEach(course => {
    const topics = {};
    try {
      listAll_(t => Classroom.Courses.Topics.list(course.id, { pageToken: t }), 'topic').forEach(x => topics[x.topicId] = x.name);
    } catch (err) { /* topics are optional */ }
    const posts = [];
    try { listAll_(t => Classroom.Courses.CourseWork.list(course.id, { pageToken: t, pageSize: 100 }), 'courseWork').forEach(w => posts.push(w)); }
    catch (err) { SKIPPED.push(course.name + ' (assignments: ' + String(err.message || err).slice(0, 60) + ')'); }
    try { listAll_(t => Classroom.Courses.CourseWorkMaterials.list(course.id, { pageToken: t, pageSize: 100 }), 'courseWorkMaterial').forEach(w => posts.push(w)); }
    catch (err) { SKIPPED.push(course.name + ' (materials: ' + String(err.message || err).slice(0, 60) + ')'); }
    posts.forEach(post => {
      (post.materials || []).forEach(m => {
        const it = materialItem_(m);
        if (!it || seen[course.id + ' ' + it.url]) return; // the same file posted twice
        seen[course.id + ' ' + it.url] = true;
        it.course = course.name; it.courseId = course.id;
        it.topic = topics[post.topicId] || '';
        it.post = post.title || '';
        it.posted = post.creationTime || '';
        items.push(it);
      });
    });
  });
  return { generated: new Date().toISOString(), courses: courses.map(c => ({ id: c.id, name: c.name, section: c.section || '' })), items: items };
}

/** One attachment -> { type, title, url, driveId }. Student copies (your own work) are skipped. */
function materialItem_(m) {
  if (m.driveFile) {
    if (m.driveFile.shareMode === 'STUDENT_COPY') return null;
    const f = m.driveFile.driveFile || {};
    if (!f.id) return null;
    return { type: 'drive', title: f.title || 'Untitled', url: f.alternateLink || ('https://drive.google.com/file/d/' + f.id + '/view'), driveId: f.id };
  }
  if (m.youtubeVideo) return { type: 'video', title: m.youtubeVideo.title || 'Video', url: m.youtubeVideo.alternateLink || ('https://www.youtube.com/watch?v=' + m.youtubeVideo.id) };
  if (m.link) return { type: 'link', title: m.link.title || m.link.url, url: m.link.url };
  if (m.form) return { type: 'form', title: m.form.title || 'Form', url: m.form.formUrl };
  return null;
}

// ---------- Drive: Ascent / class / topic ----------

/** Copy things that don't change and that you'd write on; shortcut things teachers keep editing. */
function shouldCopy_(file) {
  const mime = file.getMimeType(), name = file.getName();
  if (/^application\/vnd\.google-apps\./.test(mime)) {
    // Google Docs/Sheets: only copy the ones that are clearly papers or worksheets; never slides
    return mime !== 'application/vnd.google-apps.presentation' && /paper|mark ?scheme|\bms\b|worksheet|questions|practice|test|quiz/i.test(name);
  }
  return true; // PDFs, Word files, images: static, so copy
}

function folderIn_(parent, name) {
  const clean = String(name || 'General').replace(/[\\/:*?"<>|]/g, '-').slice(0, 80).trim() || 'General';
  const it = parent.getFoldersByName(clean);
  return it.hasNext() ? it.next() : parent.createFolder(clean);
}

/** Runs every hour (set up by "setup"). Handles up to 40 new files per run to stay within time limits. */
function organiseDrive() {
  const props = PropertiesService.getUserProperties();
  const rootIt = DriveApp.getRootFolder().getFoldersByName(ROOT_FOLDER);
  const root = rootIt.hasNext() ? rootIt.next() : DriveApp.getRootFolder().createFolder(ROOT_FOLDER);
  const res = buildResources_();
  let done = 0, copied = 0, shortcuts = 0, failed = 0;
  for (const it of res.items) {
    if (it.type !== 'drive' || props.getProperty('drive:' + it.driveId)) continue;
    if (done >= 40) break;
    done++;
    let how = 'failed';
    try {
      const folder = folderIn_(folderIn_(root, it.course), it.topic || 'General');
      const file = DriveApp.getFileById(it.driveId);
      if (shouldCopy_(file)) {
        try { file.makeCopy(file.getName(), folder); how = 'copy'; copied++; }
        catch (err) { folder.createShortcut(it.driveId); how = 'shortcut'; shortcuts++; } // the owner blocked copying
      } else {
        folder.createShortcut(it.driveId); how = 'shortcut'; shortcuts++;
      }
    } catch (err) {
      failed++; // no access to the file right now; try again next run, give up after 3 tries
      const tries = Number(props.getProperty('fail:' + it.driveId) || 0) + 1;
      props.setProperty('fail:' + it.driveId, String(tries));
      if (tries < 3) continue;
    }
    props.setProperty('drive:' + it.driveId, how);
  }
  Logger.log('Drive: ' + copied + ' copied, ' + shortcuts + ' shortcuts, ' + failed + ' not reachable.');
}

/*
 * appsscript.json: replace its contents with this (Project Settings -> Show appsscript.json).
 *
 * {
 *   "timeZone": "Europe/Zurich",
 *   "dependencies": {
 *     "enabledAdvancedServices": [
 *       { "userSymbol": "Classroom", "serviceId": "classroom", "version": "v1" }
 *     ]
 *   },
 *   "oauthScopes": [
 *     "https://www.googleapis.com/auth/classroom.courses.readonly",
 *     "https://www.googleapis.com/auth/classroom.coursework.me.readonly",
 *     "https://www.googleapis.com/auth/classroom.courseworkmaterials.readonly",
 *     "https://www.googleapis.com/auth/classroom.topics.readonly",
 *     "https://www.googleapis.com/auth/classroom.announcements.readonly",
 *     "https://www.googleapis.com/auth/drive",
 *     "https://www.googleapis.com/auth/script.scriptapp"
 *   ],
 *   "webapp": { "executeAs": "USER_DEPLOYING", "access": "ANYONE_ANONYMOUS" },
 *   "exceptionLogging": "STACKDRIVER",
 *   "runtimeVersion": "V8"
 * }
 *
 * classroom.announcements.readonly lets it read Stream posts, for tests announced there.
 * classroom.* are the student "see my own classes" permissions (teacher-level ones are refused
 * for students). drive lets the script copy files and make shortcuts in your Drive;
 * script.scriptapp lets "setup" turn on the hourly sorting.
 */
