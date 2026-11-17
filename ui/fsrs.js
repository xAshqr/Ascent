// Spaced repetition with FSRS-5, the scheduler Anki uses, with its published default parameters.
// Each card tracks difficulty (D, 1-10), stability (S, days until recall drops to 90%) and its
// last review. Learning steps, same-day reviews, lapses, fuzz and the 4 a.m. day boundary
// work the way they do in Anki.

const FSRS_W = [0.40255, 1.18385, 3.173, 15.69105, 7.1949, 0.5345, 1.4604, 0.0046, 1.54575, 0.1192, 1.01925,
  1.9395, 0.11, 0.29605, 2.2698, 0.2315, 2.9898, 0.51655, 0.6621];
const FSRS_DECAY = -0.5, FSRS_FACTOR = 19 / 81;
const LEARN_STEPS = [1, 10];   // minutes, for new cards
const RELEARN_STEPS = [10];    // minutes, after forgetting a card
const LEECH_LAPSES = 8;        // forgotten this often: suspend it and say it needs rewriting
const SRS_DAY = 86400000, MIN = 60000;
const RATINGS = { again: 1, hard: 2, good: 3, easy: 4 };

const clampD = d => Math.min(10, Math.max(1, d));
// a "day" starts at 4 a.m., like Anki, so a late-night session still counts as that day
function dayStart(ms) { const d = new Date(ms - 4 * 3600e3); d.setHours(0, 0, 0, 0); return d.getTime() + 4 * 3600e3; }
function daysBetween(a, b) { return Math.max(0, Math.round((dayStart(b) - dayStart(a)) / SRS_DAY)); }

function retrievability(elapsedDays, S) { return Math.pow(1 + FSRS_FACTOR * elapsedDays / S, FSRS_DECAY); }
function intervalFor(S, retention) { return (S / FSRS_FACTOR) * (Math.pow(retention, 1 / FSRS_DECAY) - 1); }
function initS(g) { return Math.max(0.1, FSRS_W[g - 1]); }
function initD(g) { return clampD(FSRS_W[4] - Math.exp(FSRS_W[5] * (g - 1)) + 1); }
function nextD(D, g) {
  const target = FSRS_W[4] - Math.exp(FSRS_W[5] * 3) + 1; // D0(Easy): mean reversion target
  const damped = D - FSRS_W[6] * (g - 3) * (10 - D) / 9;
  return clampD(FSRS_W[7] * target + (1 - FSRS_W[7]) * damped);
}
function recallS(D, S, R, g) {
  const w = FSRS_W;
  return S * (Math.exp(w[8]) * (11 - D) * Math.pow(S, -w[9]) * (Math.exp(w[10] * (1 - R)) - 1) * (g === 2 ? w[15] : 1) * (g === 4 ? w[16] : 1) + 1);
}
function forgetS(D, S, R) {
  const w = FSRS_W;
  return Math.min(S, w[11] * Math.pow(D, -w[12]) * (Math.pow(S + 1, w[13]) - 1) * Math.exp(w[14] * (1 - R)));
}
function sameDayS(S, g) { return S * Math.exp(FSRS_W[17] * (g - 3 + FSRS_W[18])); }

// Anki-style fuzz so cards added together don't all come back on the same day
function fuzz(ivl, rand) {
  if (ivl < 2.5) return ivl;
  const f = ivl < 7 ? 0.15 : ivl < 20 ? 0.1 : 0.05;
  const lo = Math.max(2, Math.round(ivl * (1 - f))), hi = Math.round(ivl * (1 + f));
  return lo + Math.floor(rand() * (hi - lo + 1));
}

/** Cards saved by the old scheduler (ease/interval) become FSRS cards without losing progress. */
function migrateCard(c, now) {
  if (c.state) return c;
  if (!c.reps && !c.interval) return Object.assign(c, { state: "new", due: c.due || now, lapses: 0, reps: 0 });
  const ivl = Math.max(1, c.interval || 1), ease = c.ease || 2.5;
  const last = Math.min(now, (c.due || now) - ivl * SRS_DAY);
  return Object.assign(c, { state: "review", stability: ivl, difficulty: clampD(11 - ((ease - 1.3) / 1.7) * 9), last, lapses: 0, step: 0 });
}

/**
 * What each button would do, without changing the card: { again, hard, good, easy },
 * each { card: new fields, label: "10m" / "4d", ivlDays }.
 */
function preview(card, now, retention = 0.9) {
  const out = {};
  for (const [name, g] of Object.entries(RATINGS)) out[name] = rate(card, g, now, retention, () => 0.5, true);
  // keep the buttons in order, like Anki: Hard <= Good < Easy for cards graduating to days
  const d = n => out[n].ivlDays;
  if (d("good") && d("hard") && d("hard") > d("good")) setDays(out.hard, d("good"), now);
  if (d("good") && d("easy") && d("easy") <= d("good")) setDays(out.easy, d("good") + 1, now);
  if (d("good") && d("hard") && card.state === "review" && d("good") <= d("hard")) setDays(out.good, d("hard") + 1, now);
  return out;
}
function setDays(o, days, now) { o.ivlDays = days; o.card.due = dayStart(now) + days * SRS_DAY; o.label = fmtIvl(days * SRS_DAY); }

/** Rate a card 1-4. Returns { card: fields to merge, ivlDays, label }. */
function rate(card, g, now, retention = 0.9, rand = Math.random, noFuzz = false) {
  const c = { ...card };
  const was = c.state || "new";
  const toDays = S => {
    let ivl = Math.max(1, Math.min(36500, Math.round(intervalFor(S, retention))));
    if (!noFuzz) ivl = fuzz(ivl, rand);
    return ivl;
  };
  const graduate = () => { const days = toDays(c.stability); c.state = "review"; c.step = 0; c.due = dayStart(now) + days * SRS_DAY; return days; };
  const inSteps = (steps, step) => { c.step = step; c.due = now + steps[step] * MIN; return null; };
  let ivlDays = null;

  if (was === "new") {
    c.difficulty = initD(g); c.stability = initS(g);
    if (g === 1) { c.state = "learning"; inSteps(LEARN_STEPS, 0); }
    else if (g === 2) { c.state = "learning"; c.step = 0; c.due = now + (LEARN_STEPS.length > 1 ? (LEARN_STEPS[0] + LEARN_STEPS[1]) / 2 : LEARN_STEPS[0] * 1.5) * MIN; }
    else if (g === 3 && LEARN_STEPS.length > 1) { c.state = "learning"; inSteps(LEARN_STEPS, 1); }
    else ivlDays = graduate();
  } else if (was === "learning" || was === "relearning") {
    const steps = was === "learning" ? LEARN_STEPS : RELEARN_STEPS, step = c.step || 0;
    const elapsed = c.last ? daysBetween(c.last, now) : 0;
    if (elapsed === 0) c.stability = sameDayS(c.stability, g);
    else { const R = retrievability(elapsed, c.stability); c.stability = g === 1 ? forgetS(c.difficulty, c.stability, R) : recallS(c.difficulty, c.stability, R, g); }
    c.difficulty = nextD(c.difficulty, g);
    if (g === 1) inSteps(steps, 0);
    else if (g === 2) { c.step = step; c.due = now + (step === 0 && steps.length > 1 ? (steps[0] + steps[1]) / 2 : steps[step]) * MIN; }
    else if (g === 3 && step + 1 < steps.length) inSteps(steps, step + 1);
    else ivlDays = graduate();
  } else { // review
    const elapsed = daysBetween(c.last || now, now);
    const R = retrievability(elapsed, c.stability);
    if (elapsed === 0) c.stability = sameDayS(c.stability, g);
    else c.stability = g === 1 ? forgetS(c.difficulty, c.stability, R) : recallS(c.difficulty, c.stability, R, g);
    c.difficulty = nextD(c.difficulty, g);
    if (g === 1) {
      c.lapses = (c.lapses || 0) + 1;
      if (c.lapses >= LEECH_LAPSES) { c.leech = true; c.suspended = true; }
      if (RELEARN_STEPS.length) { c.state = "relearning"; inSteps(RELEARN_STEPS, 0); }
      else ivlDays = graduate();
    } else ivlDays = graduate();
  }
  c.reps = (c.reps || 0) + 1;
  c.last = now;
  return { card: c, ivlDays, label: ivlDays ? fmtIvl(ivlDays * SRS_DAY) : fmtIvl(c.due - now) };
}

function fmtIvl(ms) {
  const m = ms / MIN;
  if (m < 60) return Math.max(1, Math.round(m)) + "m";
  if (m < 1440) return Math.round(m / 60) + "h";
  const d = ms / SRS_DAY;
  if (d < 30) return Math.round(d) + "d";
  if (d < 365) return (Math.round(d / 3) / 10).toFixed(1).replace(/\.0$/, "") + "mo";
  return (d / 365).toFixed(1).replace(/\.0$/, "") + "y";
}

/**
 * The review queue, in Anki's order: learning cards that are due, then today's reviews, then new
 * cards up to today's limit. If nothing else is left, learning cards due in the next 20 minutes.
 */
function reviewQueue(cards, now, subject, newLeft = Infinity) {
  const ok = c => !c.flagged && !c.suspended && (!subject || c.subject === subject);
  const learning = cards.filter(c => ok(c) && (c.state === "learning" || c.state === "relearning") && c.due <= now).sort((a, b) => a.due - b.due);
  const reviews = cards.filter(c => ok(c) && c.state === "review" && c.due <= dayStart(now) + SRS_DAY - 1).sort((a, b) => a.due - b.due);
  const fresh = cards.filter(c => ok(c) && (!c.state || c.state === "new")).sort((a, b) => (a.created || 0) - (b.created || 0)).slice(0, Math.max(0, newLeft));
  const q = [...learning, ...reviews, ...fresh];
  if (q.length) return q;
  return cards.filter(c => ok(c) && (c.state === "learning" || c.state === "relearning") && c.due <= now + 20 * MIN).sort((a, b) => a.due - b.due);
}

if (typeof module !== "undefined") module.exports = { FSRS_W, rate, preview, reviewQueue, migrateCard, retrievability, intervalFor, dayStart, fmtIvl, initS, initD };
