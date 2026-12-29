import { loadFeedback, saveFeedback } from "./store.js";

let remoteBands = null;

export async function track(type, meta = null) {
  try {
    // Fire-and-forget
    fetch("/api/telemetry", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ type, meta }),
      keepalive: true,
    }).catch(() => {});
  } catch {}
}

export async function hydrateBandsFromTelemetry() {
  try {
    const res = await fetch("/api/telemetry");
    if (!res.ok) return null;
    const data = await res.json();
    remoteBands = data.bands || null;
    if (remoteBands) {
      const fb = loadFeedback();
      // Start from the shared bands, but never move bands this person has tuned.
      if (!fb.votes) saveFeedback({ ...fb, high: remoteBands.high, low: remoteBands.low });
    }
    return data;
  } catch {
    return null;
  }
}

export function getRemoteBands() {
  return remoteBands;
}
