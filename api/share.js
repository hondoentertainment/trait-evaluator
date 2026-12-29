import { available, deleteJson, getJson, putJson, shortId } from "./_lib/githubStore.js";
import { cleanId, cleanItems, cleanVerdict } from "./_lib/deals.js";
import { createRateLimit, fail, limited, readBody, serverError } from "./_lib/http.js";

const DAY = 24 * 60 * 60 * 1000;
const checkRate = createRateLimit(30);

const isGone = (record) =>
  !record || Boolean(record.revokedAt) || (record.expiresAt && Date.now() > record.expiresAt);

/** What a visitor with the link may see. The account id is the owner's sync key, so it stays out. */
export function publicShare({ id, createdAt, expiresAt, items, verdict, name }) {
  return { id, createdAt, expiresAt, items, verdict, name };
}

export default async function handler(req, res) {
  try {
    if (!(await available())) return fail(res, 503, "Short links are not set up on this server.");

    if (req.method === "GET") {
      const id = cleanId(req.query.id);
      if (!id) return fail(res, 400, "Missing id");
      const share = await getJson(`shares/${id}.json`);
      if (isGone(share)) return fail(res, 404, "Share not found or expired");
      res.setHeader("Cache-Control", "no-store");
      return res.status(200).json(publicShare(share));
    }

    if (req.method === "DELETE") {
      const id = cleanId(req.query.id);
      if (!id) return fail(res, 400, "Missing id");
      const share = await getJson(`shares/${id}.json`);
      if (!share) return fail(res, 404, "Share not found");
      const accountId = String(req.headers["x-account-id"] || "");
      if (!accountId || accountId !== share.accountId) return fail(res, 403, "Not your share");
      await deleteJson(`shares/${id}.json`, `delete share ${id}`);
      return res.status(200).json({ ok: true, id });
    }

    if (req.method === "POST") {
      if (limited(checkRate, req, res)) return;
      const { deal, ttlDays } = readBody(req);
      const items = cleanItems(deal?.items);
      if (!items.length) return fail(res, 400, "Missing deal.items");

      const days = Math.max(1, Math.min(90, Number(ttlDays) || 30));
      const id = shortId(10);
      const createdAt = Date.now();
      const record = {
        id,
        createdAt,
        expiresAt: createdAt + days * DAY,
        items,
        verdict: cleanVerdict(deal.verdict),
        name: deal.name ? String(deal.name).slice(0, 48) : null,
        accountId: cleanId(req.headers["x-account-id"], 64) || null,
      };
      await putJson(`shares/${id}.json`, record, `share ${id}`);
      return res.status(201).json({ id, url: `/s/${id}`, expiresAt: record.expiresAt });
    }

    return fail(res, 405, "Method not allowed");
  } catch (err) {
    return serverError(res, "share", err);
  }
}
