import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const saved = new Map();
Object.assign(globalThis, {
  localStorage: {
    getItem: (key) => saved.get(key) ?? null,
    setItem: (key, value) => saved.set(key, String(value)),
    removeItem: (key) => saved.delete(key),
  },
});
const play = await import("../public/js/play.js");
const { LINES } = await import("../public/js/play-lines.js");
const { scoreLine } = await import("../public/js/local-score.js");
const { countFromScore } = await import("../public/js/hilo.js");

const days = (from, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(from) + i * 86_400_000).toISOString().slice(0, 10));

beforeEach(() => saved.clear());

test("every line is used once, has a reason, and filler has a better version", () => {
  assert.equal(new Set(LINES.map((l) => l.line)).size, LINES.length);
  assert.equal(LINES.length % play.HAND_SIZE, 0);
  for (const { line, count, why, fix } of LINES) {
    assert.ok(why.length > 5 && line.length <= 120, line);
    assert.equal(Boolean(fix), count === -1, line);
  }
});

test("the app's own reader never says the opposite of a dealt line", () => {
  const opposite = LINES.filter((l) => l.count * countFromScore(scoreLine(l.line).score, { high: 70, low: 35 }) === -1);
  assert.deepEqual(opposite.map((l) => l.line), []);
});

test("a day always deals the same hand, and no line returns until all were dealt", () => {
  assert.deepEqual(play.dailyHand("2027-01-02"), play.dailyHand("2027-01-02"));
  const round = days("2027-01-01", LINES.length / play.HAND_SIZE).flatMap((d) => play.dailyHand(d).map((l) => l.line));
  assert.equal(new Set(round).size, LINES.length);
  const next = days("2027-01-16", 15).flatMap((d) => play.dailyHand(d).map((l) => l.line));
  assert.equal(new Set(next).size, LINES.length);
  assert.notDeepEqual(round, next);
  assert.equal(play.dailyHand("2026-12-25").length, 5);
});

test("a practice hand never gives away today's lines", () => {
  const today = play.dailyHand("2027-01-02");
  for (let i = 0; i < 20; i++) assert.ok(play.practiceHand("2027-01-02").every((l) => !today.includes(l)));
});

test("the streak counts finished days and survives until today is played", () => {
  const finish = (day, n = 5) => {
    const hand = play.dailyHand(day);
    play.saveGuesses(day, hand, hand.slice(0, n).map((l) => l.count));
  };
  ["2027-02-27", "2027-02-28", "2027-03-01"].forEach((d) => finish(d));
  assert.equal(play.streak(play.loadPlay(), "2027-03-01"), 3);
  assert.equal(play.streak(play.loadPlay(), "2027-03-02"), 3);
  finish("2027-03-02", 2);
  assert.equal(play.streak(play.loadPlay(), "2027-03-02"), 3);
  assert.equal(play.streak(play.loadPlay(), "2027-03-04"), 0);
  assert.ok(play.accuracy(play.loadPlay()).every((kind) => kind.percent === 100));
});

test("the shared text has the score and none of the lines", () => {
  const hand = play.dailyHand("2027-01-02");
  const guesses = hand.map((l, i) => (i === 1 ? (l.count === 1 ? -1 : 1) : l.count));
  const text = play.shareText("2027-01-02", hand, guesses);
  assert.match(text, /^Profile Read, hand 2: 4 of 5\n■□■■■\nCount [+−]?\d: (HIT|STAND|BUST)$/);
});

test("broken saved data starts fresh", () => {
  for (const bad of ["{", "null", '{"days":{"x":1,"2027-01-01":{"guesses":[1]}}}']) {
    saved.set("profileRead.play.v1", bad);
    assert.deepEqual(play.loadPlay(), {});
  }
});
