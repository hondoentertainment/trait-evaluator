import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

const saved = new Map();
const storage = {
  getItem: (key) => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, String(value)),
  removeItem: (key) => saved.delete(key),
};
Object.assign(globalThis, { localStorage: storage, sessionStorage: storage });

const hilo = await import("../public/js/hilo.js");
const store = await import("../public/js/store.js");
const auth = await import("../public/js/auth.js");
const { scoreLine } = await import("../public/js/local-score.js");

beforeEach(() => saved.clear());

test("scores become +1, 0 or -1", () => {
  assert.deepEqual([70, 69, 36, 35].map((n) => hilo.countFromScore(n)), [1, 0, 0, -1]);
  assert.equal(hilo.normalizeItem({ trait: "x", score: 0.8 }).score, 80);
  assert.equal(hilo.normalizeItem({ trait: "x", score: "?" }).score, 50);
  assert.equal(hilo.normalizeItem({ trait: "x", score: 900 }).score, 100);
});

test("the true count decides the verdict", () => {
  const word = (running, n) => hilo.verdictFromTrue(hilo.trueCount(running, n, n), running, n).word;
  assert.equal(word(3, 5), "HIT");
  assert.equal(word(0, 5), "STAND");
  assert.equal(word(-1, 5), "STAND");
  assert.equal(word(-3, 5), "BUST");
  assert.notEqual(hilo.ownProfileRead("HIT").label, hilo.ownProfileRead("BUST").label);
});

test("feedback moves the bands but keeps them apart", () => {
  const item = { trait: "Foodie", score: 72 };
  for (let i = 0; i < 40; i++) hilo.applyFeedback(item, false);
  const { high, low } = hilo.getBands();
  assert.ok(high <= 85 && low >= 15 && high - low >= 10);
});

test("rules prefer specific lines to common ones", () => {
  const score = (line) => scoreLine(line).score;
  assert.ok(score("Foodie") <= 35);
  assert.ok(score("Just ask") <= 35);
  assert.ok(score("Beat me at Scrabble and I will cook my grandmother's Sunday ragu") >= 70);
  assert.ok(score("I rebuilt a 1978 Honda with my dad") >= 70);
  assert.equal(score("6'2\""), 50);
  assert.ok(score("No drama, swipe left if you smoke") <= 35);
});

test("every weak line gets a suggestion, and unfilled brackets do not score high", () => {
  const weak = scoreLine("Loves to travel");
  assert.match(weak.upgrade, /\[/);
  const draft = scoreLine(weak.upgrade);
  assert.ok(draft.score < 70);
  assert.match(draft.signal, /brackets/);
});

test("deals survive a round trip through a link", () => {
  const items = [{ trait: "Café 🎲", score: 74, count: 1, signal: "s", tags: ["t"], upgrade: "u" }];
  assert.deepEqual(store.fromShareParam(store.toShareParam({ items })).items, items);
  assert.equal(store.fromShareParam("%%%"), null);
});

test("deleted deals disappear but are remembered for sync", () => {
  store.saveDeal({ id: "a", createdAt: 1, items: [{ trait: "x" }] });
  store.deleteDeal("a");
  assert.equal(store.getDeal("a"), null);
  assert.equal(store.loadDeals().a.deleted, true);
});

test("a recovery code must be complete", () => {
  assert.throws(() => auth.restoreAccount("ABC"), /12/);
  const { recovery, id } = auth.getAccount();
  assert.equal(auth.restoreAccount(recovery.toLowerCase()).id, id);
});
