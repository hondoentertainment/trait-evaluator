/** Per-visitor limit, kept in memory: each server instance counts on its own. */
export function createRateLimit(max, windowMs = 60 * 60 * 1000) {
  const hits = new Map();
  return function check(req, now = Date.now()) {
    const key =
      String(req.headers["x-forwarded-for"] || "").split(",")[0].trim() ||
      req.headers["x-real-ip"] ||
      "anon";
    const recent = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (recent.length >= max) {
      hits.set(key, recent);
      return { ok: false, retryAfter: Math.ceil((recent[0] + windowMs - now) / 1000) };
    }
    recent.push(now);
    hits.set(key, recent);
    if (hits.size > 5000) hits.delete(hits.keys().next().value);
    return { ok: true };
  };
}

export function fail(res, status, message) {
  return res.status(status).json({ error: { message } });
}

/** Sends a 429 and returns true when the visitor is over the limit. */
export function limited(check, req, res) {
  const result = check(req);
  if (result.ok) return false;
  res.setHeader("Retry-After", String(result.retryAfter));
  fail(res, 429, `Too many requests. Try again in about ${Math.ceil(result.retryAfter / 60)} min.`);
  return true;
}

export function readBody(req) {
  if (typeof req.body !== "string") return req.body || {};
  try {
    return JSON.parse(req.body) || {};
  } catch {
    return {};
  }
}

/** Details can hold the data repository's name or paths, so they stay in the log. */
export function serverError(res, where, err) {
  console.error(where, err);
  return fail(res, 500, "Something went wrong on the server. Try again.");
}
