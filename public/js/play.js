/** The daily hand: which lines are dealt, the score, the streak and the text to share. */
import { fmtCount, trueCount, verdictFromTrue } from "./hilo.js";
import { LINES } from "./play-lines.js";

export const HAND_SIZE = 5;
const FIRST_DAY = "2027-01-01";
const KEY = "profileRead.play.v1";
const MAX_DAYS = 400;

const pad = (n) => String(n).padStart(2, "0");
/** The date where the player is, not in UTC. */
export const toDay = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const dayIndex = (day) => Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${FIRST_DAY}T00:00:00Z`)) / 86_400_000);
const shiftDay = (day, by) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86_400_000).toISOString().slice(0, 10);
export const handNumber = (day) => dayIndex(day) + 1;

/** Same numbers for everyone from the same seed (mulberry32). */
function randomFrom(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffle(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

/** Five lines, the same for everyone that day. No line returns until all have been dealt. */
export function dailyHand(day) {
  const hands = Math.floor(LINES.length / HAND_SIZE);
  const index = dayIndex(day);
  const round = Math.floor(index / hands);
  const at = (index - round * hands) * HAND_SIZE;
  return shuffle(LINES, randomFrom(round * 7919 + 17)).slice(at, at + HAND_SIZE);
}

export function practiceHand(day, random = Math.random) {
  const today = dailyHand(day);
  return shuffle(LINES.filter((l) => !today.includes(l)), random).slice(0, HAND_SIZE);
}

export function result(hand, guesses) {
  const marks = guesses.map((guess, i) => guess === hand[i].count);
  const running = hand.reduce((sum, l) => sum + l.count, 0);
  const { word } = verdictFromTrue(trueCount(running, hand.length, hand.length), running, hand.length);
  return { marks, right: marks.filter(Boolean).length, running, word };
}

/** Finished and started days: { "2027-01-02": { guesses: [1, 0], counts: [1, -1] } } */
export function loadPlay() {
  try {
    const days = JSON.parse(localStorage.getItem(KEY) || "{}").days;
    const isRow = ([day, row]) =>
      /^\d{4}-\d\d-\d\d$/.test(day) && Array.isArray(row?.guesses) && Array.isArray(row?.counts) && row.guesses.length === row.counts.length;
    return Object.fromEntries(Object.entries(days || {}).filter(isRow));
  } catch {
    return {};
  }
}

export function saveGuesses(day, hand, guesses) {
  const days = { ...loadPlay(), [day]: { guesses, counts: hand.slice(0, guesses.length).map((l) => l.count) } };
  const kept = Object.entries(days).sort(([a], [b]) => a.localeCompare(b)).slice(-MAX_DAYS);
  try {
    localStorage.setItem(KEY, JSON.stringify({ days: Object.fromEntries(kept) }));
  } catch {
    // Private windows can refuse storage. The hand still plays.
  }
}

const isFinished = (row) => row?.guesses.length === HAND_SIZE;

export function streak(days, today) {
  let day = isFinished(days[today]) ? today : shiftDay(today, -1);
  let n = 0;
  while (isFinished(days[day])) {
    n += 1;
    day = shiftDay(day, -1);
  }
  return n;
}

const KINDS = [
  { count: 1, label: "lines that say something" },
  { count: 0, label: "in-between lines" },
  { count: -1, label: "filler" },
];

/** How often each kind is called right, once there are enough to mean something. */
export function accuracy(days) {
  const calls = Object.values(days).flatMap(({ guesses, counts }) => guesses.map((guess, i) => ({ guess, count: counts[i] })));
  return KINDS.map(({ count, label }) => {
    const seen = calls.filter((c) => c.count === count);
    return { label, seen: seen.length, percent: Math.round((100 * seen.filter((c) => c.guess === count).length) / (seen.length || 1)) };
  }).filter((kind) => kind.seen >= 3);
}

export function shareText(day, hand, guesses) {
  const { marks, right, running, word } = result(hand, guesses);
  return `Profile Read, hand ${handNumber(day)}: ${right} of ${hand.length}\n${marks.map((ok) => (ok ? "■" : "□")).join("")}\nCount ${fmtCount(running).replace("-", "−")}: ${word}`;
}
