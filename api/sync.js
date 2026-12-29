import { available, getJson, putJson } from "./_lib/githubStore.js";
import { cleanDeal, cleanId } from "./_lib/deals.js";
import { createRateLimit, fail, limited, readBody, serverError } from "./_lib/http.js";

const checkRate = createRateLimit(120);
const MAX_LIVE = 50;
const MAX_DELETED = 20;

const changedAt = (deal) => Math.max(deal?.createdAt || 0, deal?.deletedAt || 0);

/** The newest version of each deal wins; old deals and old deletions fall off the end. */
export function mergeDeals(existing, incoming) {
  const merged = new Map(Object.entries(existing || {}));
  for (const [rawId, raw] of Object.entries(incoming || {}).slice(0, 200)) {
    const id = cleanId(rawId, 40);
    const deal = id && cleanDeal(id, raw);
    if (deal && changedAt(deal) >= changedAt(merged.get(id))) merged.set(id, deal);
  }
  const newest = [...merged].filter(([, d]) => d).sort((a, b) => changedAt(b[1]) - changedAt(a[1]));
  return Object.fromEntries([
    ...newest.filter(([, d]) => !d.deleted).slice(0, MAX_LIVE),
    ...newest.filter(([, d]) => d.deleted).slice(0, MAX_DELETED),
  ]);
}

export default async function handler(req, res) {
  try {
    if (req.method !== "GET" && req.method !== "POST") return fail(res, 405, "Method not allowed");
    if (!(await available())) return fail(res, 503, "Sync is not set up on this server.");

    // The id is the secret, so it is read from a header and never from the address.
    const accountId = cleanId(req.headers["x-account-id"], 64);
    if (accountId.length < 8) return fail(res, 400, "Invalid account id");
    if (limited(checkRate, req, res)) return;

    const path = `accounts/${accountId}.json`;
    const existing = (await getJson(path)) || { deals: {}, updatedAt: 0 };
    res.setHeader("Cache-Control", "no-store");

    if (req.method === "GET") {
      return res.status(200).json({ deals: existing.deals, updatedAt: existing.updatedAt });
    }
    const record = { deals: mergeDeals(existing.deals, readBody(req).deals), updatedAt: Date.now() };
    await putJson(path, { accountId, ...record }, "sync account");
    return res.status(200).json(record);
  } catch (err) {
    return serverError(res, "sync", err);
  }
}
