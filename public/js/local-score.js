/**
 * A small rule-based reader. It is used when the AI service cannot answer, so
 * the app always gives a result. It only looks at how a line is written.
 */
const CLICHES = [
  [/\b(foodie|love[sr]? (good )?food|love[sr]? to eat)\b/i, "Nearly everyone likes food, so this says little.", "I would cross town for [dish] at [place]"],
  [/\b(just ask|ask me anything|ama)\b/i, "This hands the work to the reader.", "Ask me about [the story you always tell]"],
  [/\bsarcas(m|tic)\b/i, "Thousands of profiles claim this. Being funny works better than saying it.", "[A joke in your own voice]"],
  [/\b(love[sr]?|enjoys?|into) (to )?travel(l?ing)?\b|\btravell?er\b|\bwanderlust\b/i, "Most profiles mention travel, so this does not set you apart.", "[Place] changed how I [cook, walk, listen]. Next is [place]"],
  [/\b(gym|fitness|work(ing)? out)\b/i, "Common, and hard to reply to without more detail.", "Training for [event] in [month], mostly for the [reward] after"],
  [/\b(partner in crime|good vibes|live,? laugh|work hard,? play hard|down to earth|easy ?going|go with the flow|fun[- ]loving)\b/i, "A stock phrase. It could be anyone.", "On a good Saturday you will find me [doing something specific]"],
  [/\b(netflix|chill|hanging out|music|movies)\b/i, "Too broad to picture.", "I have seen [film] [number] times and will defend it"],
  [/\b(entrepreneur|ceo|hustl\w+)\b/i, "A title without the story behind it.", "I run [what it is] for [who it helps]"],
  [/\b(hik(e|es|er|ing)|outdoors)\b/i, "A good start, but very common on its own.", "[Trail] at sunrise is my favorite walk. Coffee after is not optional"],
  [/\b(dog|cat) (mom|dad|lover|person)\b/i, "Warm, and easy to ask about once you add a name.", "[Name] the [breed] picks the park, I bring the coffee"],
];
const HEIGHT = /^\s*(\d['’]\s?\d{0,2}["”]?|\d{3}\s?cm)\s*$/;
const INVITE = /\?|\b(tell me|teach me|show me|beat me|convince me|ask me about|join me|let's)\b/i;
const NEGATIVE = /\b(no (drama|hookups|games)|don'?t (bother|waste|message)|swipe left|tired of|must (be|have))\b/i;

export function scoreLine(line) {
  const trait = String(line || "").trim();
  const filled = trait.replace(/\[[^\]]*\]/g, "").trim();
  const words = filled.split(/\s+/).filter(Boolean);
  const isDraft = filled !== trait;

  if (HEIGHT.test(trait)) {
    return card(trait, 50, "A fact, so it neither helps nor hurts.", ["fact"], "");
  }
  if (NEGATIVE.test(trait)) {
    return card(trait, 25, "Leads with what you do not want, which reads as guarded.", ["negative"], "I am happiest with someone who [what you do want]");
  }

  let score = 45;
  const tags = [];
  const cliche = CLICHES.find(([pattern]) => pattern.test(trait));
  if (cliche) {
    score -= 20;
    tags.push("common");
  }
  // Names of places, people or things in the middle of a line, and numbers, are details.
  const details = words.slice(1).filter((w) => /^[A-Z][a-z]/.test(w)).length + (/\d/.test(filled) ? 1 : 0);
  if (details) {
    score += Math.min(30, 18 + details * 6);
    tags.push("specific");
  }
  if (words.length >= 6) score += 14;
  if (words.length <= 2) score -= 8;
  if (INVITE.test(trait)) {
    score += 14;
    tags.push("easy to answer");
  }
  if (isDraft) score = Math.min(score, 55);

  const high = score >= 70;
  const signal = isDraft
    ? "Fill in the brackets with your own details."
    : high
      ? "Specific and personal, so it is easy to reply to."
      : cliche
        ? cliche[1]
        : "Clear, but it needs a detail that only you would write.";
  const upgrade = high || isDraft ? "" : cliche ? cliche[2] : `${trait}, ever since [when or where it started]`;
  return card(trait, score, signal, tags, upgrade);
}

function card(trait, score, signal, tags, upgrade) {
  return { trait, score: Math.max(5, Math.min(95, score)), signal, tags, upgrade };
}

export const scoreLocally = (lines) => lines.map(scoreLine);
