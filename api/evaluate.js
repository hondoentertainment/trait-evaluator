import { createHash } from "node:crypto";
import { getVercelOidcToken } from "@vercel/oidc";
import { createRateLimit, fail, limited, readBody, serverError } from "./_lib/http.js";
import { buildRequest } from "./_lib/prompts.js";

export const config = {
  api: { bodyParser: { sizeLimit: "8mb" } },
  maxDuration: 60,
};

const checkRate = createRateLimit(40);

// Answers stay in memory only. They describe people's profiles, so they are not stored.
const cache = new Map();
const CACHE_TTL = 30 * 60 * 1000;
const CACHE_MAX = 80;

async function findKey() {
  const key =
    process.env.AI_GATEWAY_API_KEY || process.env.XAI_API_KEY || process.env.VERCEL_OIDC_TOKEN;
  if (key) return key;
  try {
    return await getVercelOidcToken();
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  if (req.method !== "POST") return fail(res, 405, "Method not allowed");

  const request = buildRequest(readBody(req));
  if (request.error) return fail(res, request.status || 400, request.error);
  if (limited(checkRate, req, res)) return;

  const { mode, content } = request;
  const hash =
    mode === "score" ? createHash("sha256").update(content).digest("hex") : null;
  const hit = hash && cache.get(hash);
  if (hit && Date.now() - hit.at < CACHE_TTL) return res.status(200).json({ ...hit.value, cached: true });

  const apiKey = await findKey();
  if (!apiKey) return fail(res, 503, "AI reading is not set up on this server.");

  const direct = Boolean(process.env.XAI_API_KEY && !process.env.AI_GATEWAY_API_KEY);
  try {
    const upstream = await fetch(
      `${direct ? "https://api.x.ai/v1" : "https://ai-gateway.vercel.sh/v1"}/chat/completions`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model:
            process.env.AI_MODEL ||
            (direct ? "grok-4-1-fast-non-reasoning" : "xai/grok-4.1-fast-non-reasoning"),
          max_tokens: mode === "score" ? 2000 : 900,
          temperature: mode === "score" ? 0.4 : 0.2,
          messages: [{ role: "user", content }],
        }),
      }
    );
    const data = await upstream.json().catch(() => null);
    const text = data?.choices?.[0]?.message?.content;
    if (!upstream.ok || typeof text !== "string") {
      console.error("evaluate upstream", upstream.status, data?.error?.message);
      return fail(res, 502, "The AI service did not answer. Try again in a moment.");
    }

    const value = { text };
    if (hash) {
      cache.set(hash, { at: Date.now(), value });
      if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
    }
    return res.status(200).json(value);
  } catch (err) {
    return serverError(res, "evaluate", err);
  }
}
