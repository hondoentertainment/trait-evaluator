import { fmtCount } from "./hilo.js";
import { accuracy, dailyHand, handNumber, HAND_SIZE, loadPlay, practiceHand, result, saveGuesses, shareText, streak, toDay } from "./play.js";

const $ = (id) => document.getElementById(id);
const CALLS = { 1: "Says something", 0: "In between", "-1": "Filler" };
const signed = (n) => fmtCount(n).replace("-", "−");

let day = toDay(new Date());
let hand = dailyHand(day);
let guesses = loadPlay()[day]?.guesses ?? [];
let isPractice = false;
/** The card on show. It stays on a card after the guess, until Next. */
let at = guesses.length;

function show() {
  const isDone = at >= HAND_SIZE;
  $("title").textContent = isPractice ? "Practice hand" : `Hand ${handNumber(day)}`;
  $("table").hidden = isDone;
  $("summary").hidden = !isDone;
  if (isDone) return showSummary();

  const card = hand[at];
  const guess = guesses[at];
  const isGuessed = guess !== undefined;
  $("place").textContent = `Line ${at + 1} of ${HAND_SIZE}`;
  $("line").textContent = card.line;
  for (const button of document.querySelectorAll("[data-guess]")) {
    const value = Number(button.dataset.guess);
    button.disabled = isGuessed;
    button.setAttribute("aria-pressed", String(guess === value));
    button.classList.toggle("is-answer", isGuessed && value === card.count);
    button.classList.toggle("is-miss", isGuessed && value === guess && value !== card.count);
  }
  $("answer").replaceChildren();
  $("next").hidden = !isGuessed;
  if (!isGuessed) return;
  const verdict = document.createElement("strong");
  verdict.textContent = guess === card.count ? "Right." : `It counts ${signed(card.count)}, ${CALLS[card.count].toLowerCase()}.`;
  const why = document.createElement("p");
  why.append(verdict, ` ${card.why}`);
  $("answer").append(why);
  if (card.fix) {
    const fix = document.createElement("p");
    fix.textContent = `Better: “${card.fix}”`;
    $("answer").append(fix);
  }
  $("next").textContent = at === HAND_SIZE - 1 ? "See the count" : "Next line";
}

function showSummary() {
  const { marks, right, running, word } = result(hand, guesses);
  $("score").textContent = `${right} of ${HAND_SIZE}`;
  $("call").textContent = `The five lines count ${signed(running)}: ${word}`;
  $("lines").replaceChildren(
    ...hand.map((card, i) => {
      const row = document.createElement("li");
      const mark = document.createElement("b");
      mark.textContent = marks[i] ? "Right" : "Missed";
      mark.className = marks[i] ? "right" : "missed";
      const count = document.createElement("span");
      count.textContent = signed(card.count);
      count.className = "count";
      row.append(count, ` ${card.line} `, mark);
      return row;
    }),
  );
  const days = loadPlay();
  const run = streak(days, day);
  const kinds = accuracy(days);
  $("streak").textContent = isPractice ? "Practice hands do not count." : run > 1 ? `${run} days in a row. A new hand is dealt at midnight.` : "A new hand is dealt at midnight.";
  $("habit").textContent = kinds.length ? `So far you call ${kinds.map((k) => `${k.label} right ${k.percent}% of the time`).join(", ")}.` : "";
  $("share").hidden = isPractice;
  $("today").hidden = !isPractice;
  $("shareNote").textContent = "";
}

for (const button of document.querySelectorAll("[data-guess]")) {
  button.addEventListener("click", () => {
    guesses = [...guesses, Number(button.dataset.guess)];
    if (!isPractice) saveGuesses(day, hand, guesses);
    show();
    $("next").focus();
  });
}

$("next").addEventListener("click", () => {
  at += 1;
  show();
  (at >= HAND_SIZE ? $("score") : $("line")).focus();
});

$("practice").addEventListener("click", () => {
  isPractice = true;
  hand = practiceHand(day);
  guesses = [];
  at = 0;
  show();
  $("line").focus();
});

function dealToday() {
  isPractice = false;
  day = toDay(new Date());
  hand = dailyHand(day);
  guesses = loadPlay()[day]?.guesses ?? [];
  at = guesses.length;
  show();
}
$("today").addEventListener("click", dealToday);

$("share").addEventListener("click", async () => {
  const text = shareText(day, hand, guesses);
  const url = `${location.origin}/play`;
  try {
    if (navigator.share) await navigator.share({ text, url });
    else {
      await navigator.clipboard.writeText(`${text}\n${url}`);
      $("shareNote").textContent = "Copied. It does not give the lines away.";
    }
  } catch (error) {
    if (error?.name !== "AbortError") $("shareNote").textContent = `${text}\n${url}`;
  }
});

// A page left open overnight deals the new hand when the player comes back.
document.addEventListener("visibilitychange", () => {
  const isBetweenHands = guesses.length === 0 || at >= HAND_SIZE;
  if (!document.hidden && !isPractice && isBetweenHands && toDay(new Date()) !== day) dealToday();
});

show();
