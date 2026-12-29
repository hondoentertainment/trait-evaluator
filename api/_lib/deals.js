const text = (value, max) => String(value ?? "").trim().slice(0, max);

export function cleanId(id, max = 32) {
  return String(id || "").replace(/[^a-z0-9_-]/gi, "").slice(0, max);
}

/** Keeps only the fields of a card that the app uses, at sensible sizes. */
export function cleanItems(items) {
  if (!Array.isArray(items)) return [];
  return items
    .slice(0, 12)
    .map((it) => ({
      trait: text(it?.trait, 200),
      score: Math.max(0, Math.min(100, Math.round(Number(it?.score)) || 0)),
      count: Math.sign(Number(it?.count)) || 0,
      signal: text(it?.signal, 400),
      tags: (Array.isArray(it?.tags) ? it.tags : []).slice(0, 6).map((t) => text(t, 40)),
      upgrade: text(it?.upgrade, 300),
    }))
    .filter((it) => it.trait);
}

export function cleanVerdict(verdict) {
  if (!verdict || typeof verdict !== "object") return null;
  const number = (n) => (Number.isFinite(Number(n)) ? Number(n) : 0);
  return {
    word: text(verdict.word, 8),
    running: number(verdict.running),
    trueCount: number(verdict.trueCount),
  };
}

export function cleanDeal(id, deal) {
  const time = (t) => (Number.isFinite(Number(t)) ? Number(t) : 0);
  if (deal?.deleted) return { id, deleted: true, deletedAt: time(deal.deletedAt), items: [] };
  const items = cleanItems(deal?.items);
  if (!items.length) return null;
  return {
    id,
    createdAt: time(deal.createdAt),
    name: text(deal.name, 48),
    mine: deal.mine === true,
    items,
    verdict: cleanVerdict(deal.verdict),
    ...(deal.shareId && { shareId: cleanId(deal.shareId), shareExpiresAt: time(deal.shareExpiresAt) }),
    deleted: false,
  };
}
