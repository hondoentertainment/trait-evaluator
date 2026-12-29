import { createHash, timingSafeEqual } from "node:crypto";
import { available, getJson } from "./_lib/githubStore.js";

const digest = (value) => createHash("sha256").update(value).digest();

function authorized(req) {
  const secret = (process.env.ADMIN_SECRET || "").trim();
  const given = String(req.headers["x-admin-key"] || "").trim();
  return Boolean(secret) && timingSafeEqual(digest(secret), digest(given));
}

export default async function handler(req, res) {
  if (req.method !== "GET") {
    return res.status(405).json({ error: { message: "Method not allowed" } });
  }

  if (!authorized(req)) {
    return res.status(401).json({
      error: {
        message: process.env.ADMIN_SECRET ? "Unauthorized" : "ADMIN_SECRET not configured",
      },
    });
  }

  if (!(await available())) {
    return res.status(503).json({ error: { message: "Data store unavailable" } });
  }

  const day = new Date().toISOString().slice(0, 10);
  const dayData = (await getJson(`telemetry/${day}.json`)) || {
    events: [],
    counts: {},
  };
  const agg = (await getJson("telemetry/aggregate.json")) || {
    bands: { high: 70, low: 35 },
    thumbsUp: 0,
    thumbsDown: 0,
    ocrFail: 0,
    deals: 0,
    verdicts: {},
  };

  return res.status(200).json({
    day,
    today: dayData.counts || {},
    eventsSample: (dayData.events || []).slice(-40),
    aggregate: agg,
    generatedAt: Date.now(),
  });
}
