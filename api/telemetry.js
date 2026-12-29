import { available, getJson, putJson } from "./_lib/githubStore.js";
import { createRateLimit, fail, limited, readBody, serverError } from "./_lib/http.js";

const checkRate = createRateLimit(120);
const TYPES = new Set([
  "ab_home", "deal", "deal_cap", "export_png", "deal_delete", "demo_deal", "install_dismiss", "install_prompt",
  "ocr_fail", "ocr_retry", "rescore_edit", "restore", "share_fallback", "share_revoke",
  "share_server", "share_target_image", "shoe_rename", "sync", "thumb_down", "thumb_up",
  "upgrade_redeal",
]);
const VERDICTS = new Set(["HIT", "STAND", "BUST"]);

/** Counts only. The words of a profile are never recorded. */
export function cleanEvent(event) {
  if (!TYPES.has(event?.type)) return null;
  const { verdict, n } = event.meta || {};
  return {
    type: event.type,
    verdict: VERDICTS.has(verdict) ? verdict : null,
    n: Number.isInteger(n) && n > 0 && n <= 12 ? n : null,
  };
}

const DEFAULT_BANDS = { high: 70, low: 35 };

export function suggestBands(agg) {
  let high = Number(agg.bands?.high ?? DEFAULT_BANDS.high);
  let low = Number(agg.bands?.low ?? DEFAULT_BANDS.low);
  const up = agg.thumbsUp || 0;
  const down = agg.thumbsDown || 0;
  // Only nudge when we have enough signal, and persist slowly.
  if (down >= up + 15 && down >= 20) {
    high = Math.min(85, high + 0.5);
    low = Math.max(15, low - 0.5);
  } else if (up >= down + 25 && up >= 30) {
    high = Math.max(55, high - 0.3);
    low = Math.min(45, low + 0.3);
  }
  if (low >= high - 10) low = high - 10;
  return {
    high: Math.round(high * 10) / 10,
    low: Math.round(low * 10) / 10,
  };
}

export default async function handler(req, res) {
  try {
    if (!(await available())) {
      if (req.method === "GET") {
        return res.status(200).json({ bands: DEFAULT_BANDS, events: 0, today: {} });
      }
      return res.status(204).end();
    }

    const day = new Date().toISOString().slice(0, 10);
    const path = `telemetry/${day}.json`;

    if (req.method === "GET") {
      const dayData = (await getJson(path)) || { events: [], counts: {} };
      const agg = (await getJson("telemetry/aggregate.json")) || {
        bands: DEFAULT_BANDS,
        thumbsUp: 0,
        thumbsDown: 0,
        ocrFail: 0,
        deals: 0,
        verdicts: {},
      };
      const bands = suggestBands(agg);
      // Persist suggestions when they drift from stored bands
      if (
        !agg.bands ||
        agg.bands.high !== bands.high ||
        agg.bands.low !== bands.low
      ) {
        agg.bands = bands;
        agg.bandsUpdatedAt = Date.now();
        await putJson("telemetry/aggregate.json", agg, "telemetry bands persist");
      }
      return res.status(200).json({
        bands,
        events: dayData.events?.length || 0,
        aggregate: agg,
        today: dayData.counts || {},
      });
    }

    if (req.method === "POST") {
      const event = cleanEvent(readBody(req));
      if (!event) return fail(res, 400, "Unknown event");
      if (limited(checkRate, req, res)) return;
      const { type } = event;
      const dayData = (await getJson(path)) || { events: [], counts: {} };
      dayData.counts[type] = (dayData.counts[type] || 0) + 1;
      dayData.events.push({
        ...event,
        t: Date.now(),
      });
      if (dayData.events.length > 500) dayData.events = dayData.events.slice(-500);
      await putJson(path, dayData, `telemetry ${day} ${type}`);

      const agg = (await getJson("telemetry/aggregate.json")) || {
        bands: DEFAULT_BANDS,
        thumbsUp: 0,
        thumbsDown: 0,
        ocrFail: 0,
        deals: 0,
        verdicts: {},
      };
      if (type === "thumb_up") agg.thumbsUp++;
      if (type === "thumb_down") agg.thumbsDown++;
      if (type === "ocr_fail") agg.ocrFail++;
      if (type === "deal") {
        agg.deals++;
        const w = event.verdict || "UNKNOWN";
        agg.verdicts[w] = (agg.verdicts[w] || 0) + 1;
      }
      // Recompute + persist bands on every thumb/deal batch
      if (type === "thumb_up" || type === "thumb_down" || type === "deal") {
        agg.bands = suggestBands(agg);
        agg.bandsUpdatedAt = Date.now();
      }
      await putJson("telemetry/aggregate.json", agg, "telemetry aggregate");
      return res.status(204).end();
    }

    return fail(res, 405, "Method not allowed");
  } catch (err) {
    return serverError(res, "telemetry", err);
  }
}
