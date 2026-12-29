import {
  uid,
  saveDeal,
  deleteDeal,
  recentDeals,
  shareUrl,
  clientAllowRequest,
  getCurrentDeal,
  getEvalCache,
  setEvalCache,
  dealCapStatus,
  consumeDealCap,
  renameDeal,
  dealLabel,
  getAbBucket,
  shouldShowInstallPrompt,
  markInstallPrompted,
} from "./store.js";
import {
  shareLink,
  bindInstallCapture,
  hasInstallPrompt,
  promptInstall,
} from "./native-share.js";
import {
  getBands,
  normalizeItem,
  fmtCount,
  trueCount,
  heatClass,
  scoreColor,
  applyFeedback,
  verdictFromTrue,
  ownProfileRead,
  whyCount,
  bandsForTrait,
} from "./hilo.js";
import {
  getAccount,
  restoreAccount,
  pullSync,
  pushSync,
  createServerShare,
  revokeServerShare,
  initClerk,
} from "./auth.js";
import { scoreLocally } from "./local-score.js";
import { track, hydrateBandsFromTelemetry } from "./telemetry.js";

const EXAMPLES = [
  "Loves hiking",
  '6\'2"',
  "Entrepreneur",
  "Fluent in sarcasm",
  "Dog mom",
  "Fitness enthusiast",
  "Foodie",
  "Just ask",
  "Wine + true crime",
  "Fluent in three languages",
];

const DEMO_CROSSWALK = [
  {
    trait: "Loves hiking",
    score: 82,
    count: 1,
    signal: "Outdoorsy without being vague — invites a real plan.",
    tags: ["green flag", "distinctive"],
    upgrade: "[Trail] at sunrise is my favorite walk",
  },
  {
    trait: "Foodie",
    score: 28,
    count: -1,
    signal: "Low-info cliché — almost everyone eats.",
    tags: ["cliché", "low-info"],
    upgrade: "I would cross town for [dish] at [place]",
  },
  {
    trait: "Dog mom",
    score: 74,
    count: 1,
    signal: "Warm and specific enough to open a chat.",
    tags: ["green flag"],
    upgrade: "[Name] the [breed] picks the park, I bring the coffee",
  },
  {
    trait: "Just ask",
    score: 18,
    count: -1,
    signal: "Hands the work back to the reader.",
    tags: ["low-info"],
    upgrade: "Ask me about [the story you always tell]",
  },
];

const input = document.getElementById("input");
const results = document.getElementById("results");
const statusEl = document.getElementById("status");
const errEl = document.getElementById("err");
const goBtn = document.getElementById("go");
const pager1 = document.getElementById("pager1");
const extractPanel = document.getElementById("extractPanel");
const extractInput = document.getElementById("extractInput");
const confirmExtract = document.getElementById("confirmExtract");
const cancelExtract = document.getElementById("cancelExtract");
const historyEl = document.getElementById("history");
const bandsEl = document.getElementById("bandsLive");
const shareBtn = document.getElementById("shareBtn");
const cropModal = document.getElementById("cropModal");
const cropCanvas = document.getElementById("cropCanvas");
const cropApply = document.getElementById("cropApply");
const cropSkip = document.getElementById("cropSkip");
const cropCancel = document.getElementById("cropCancel");
const ocrPreview = document.getElementById("ocrPreview");
const confList = document.getElementById("confList");
const photoScoreEl = document.getElementById("photoScore");
const reOcrBtn = document.getElementById("reOcrBtn");
const recoveryCodeEl = document.getElementById("recoveryCode");
const syncBtn = document.getElementById("syncBtn");
const restoreBtn = document.getElementById("restoreBtn");
const clerkBtn = document.getElementById("clerkBtn");

let imageData = null;
let imageMime = null;
let imagePreviewUrl = null;
let pendingFullImage = null;
let cropState = null;
let lastDeal = null;
let dealTimer = null;
let lastExtractMeta = [];
let usedRules = false;

function escapeHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (m) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[m]
  );
}

function splitTraits(raw) {
  return raw
    .split(/\n|,|·|•|\|/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 10);
}

function showErr(msg) {
  errEl.textContent = msg;
  errEl.style.display = "block";
}

function clearErr() {
  errEl.style.display = "none";
}

function updateBandsLabel() {
  if (!bandsEl) return;
  const b = getBands();
  bandsEl.textContent = `Hi-Lo bands · +1 ≥ ${b.high} · −1 ≤ ${b.low}`;
}

function renderHistory() {
  if (!historyEl) return;
  const list = recentDeals(6);
  if (!list.length) {
    historyEl.innerHTML = "";
    return;
  }
  historyEl.innerHTML = `
    <div class="hist-label">Saved shoes</div>
    <div class="hist-row">
      ${list
        .map((d) => {
          const n = d.items?.length || 0;
          const label = dealLabel(d);
          return `<span class="hist-item">
            <a class="hist-chip" href="/crosswalk?id=${encodeURIComponent(d.id)}" title="${escapeHtml(label)}">${escapeHtml(label)} · ${n}</a>
            <button type="button" class="hist-rename" data-id="${escapeHtml(d.id)}" aria-label="Rename shoe" title="Rename">✎</button>
            <button type="button" class="hist-del" data-id="${escapeHtml(d.id)}" aria-label="Delete shoe" title="Delete">×</button>
          </span>`;
        })
        .join("")}
    </div>`;
}

historyEl?.addEventListener("click", (e) => {
  const rename = e.target.closest(".hist-rename");
  if (rename) {
    e.preventDefault();
    const id = rename.getAttribute("data-id");
    const next = prompt("Name this shoe (e.g. Alex · Hinge):");
    if (next == null) return;
    renameDeal(id, next);
    renderHistory();
    pushSync().catch(() => {});
    track("shoe_rename");
    return;
  }
  const btn = e.target.closest(".hist-del");
  if (!btn) return;
  e.preventDefault();
  const id = btn.getAttribute("data-id");
  if (!id || !confirm("Delete this shoe from your history?")) return;
  deleteDeal(id);
  renderHistory();
  track("deal_delete");
  pushSync().catch(() => {});
});

function updateCapLabel() {
  const el = document.getElementById("dealCap");
  if (!el) return;
  const st = dealCapStatus(12);
  el.textContent = st.ok
    ? `Free deals today · ${st.remaining} left`
    : "Daily free-deal cap reached · try again tomorrow";
}

async function hashKey(str) {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(str)
  );
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 32);
}

/** Asks the server to read a profile. It builds the prompt from what is sent here. */
async function callEvaluate(request) {
  const cacheKey =
    request.mode === "score" ? await hashKey(JSON.stringify(request)) : null;
  const cached = cacheKey && getEvalCache(cacheKey);
  if (cached) return cached;

  const gate = clientAllowRequest(30);
  if (!gate.ok) {
    throw new Error(`Hourly limit reached. Try again in about ${gate.retryInMin} min.`);
  }
  const res = await fetch("/api/evaluate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.text) {
    const error = new Error(data?.error?.message || "The AI service did not answer.");
    error.status = res.status;
    throw error;
  }
  const text = data.text.replace(/```json|```/g, "").trim();
  if (cacheKey) setEvalCache(cacheKey, text);
  return text;
}

function parseJsonArray(text) {
  const start = text.indexOf("[");
  const end = text.lastIndexOf("]");
  if (start === -1 || end === -1) throw new Error("no json array");
  return JSON.parse(text.slice(start, end + 1));
}

/* ---------- image / crop ---------- */
function encodeJpeg(img, sx, sy, sw, sh, max = 1400) {
  let w = sw;
  let h = sh;
  if (w > max || h > max) {
    const s = max / Math.max(w, h);
    w = Math.round(w * s);
    h = Math.round(h * s);
  }
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
  const jpeg = canvas.toDataURL("image/jpeg", 0.82);
  return { data: jpeg.split(",")[1], mime: "image/jpeg", preview: jpeg };
}

function setImage(result, name) {
  imageData = result.data;
  imageMime = result.mime;
  imagePreviewUrl = result.preview;
  const thumb = document.getElementById("thumb");
  const thumbImg = document.getElementById("thumbImg");
  const thumbName = document.getElementById("thumbName");
  thumbImg.src = result.preview;
  thumbName.textContent = name || "pasted image";
  thumb.classList.add("show");
  clearErr();
}

function openCrop(img, name) {
  pendingFullImage = { img, name };
  cropModal.classList.add("show");
  const maxW = Math.min(640, window.innerWidth - 48);
  const scale = Math.min(1, maxW / img.naturalWidth);
  const dw = Math.round(img.naturalWidth * scale);
  const dh = Math.round(img.naturalHeight * scale);
  cropCanvas.width = dw;
  cropCanvas.height = dh;
  const ctx = cropCanvas.getContext("2d");
  ctx.drawImage(img, 0, 0, dw, dh);
  // Default crop: center 70%
  const cw = dw * 0.72;
  const ch = dh * 0.72;
  cropState = {
    scale,
    x: (dw - cw) / 2,
    y: (dh - ch) / 2,
    w: cw,
    h: ch,
    drag: null,
  };
  drawCrop();
}

const HANDLE = 14;
const MIN_CROP = 48;

function cropHandles(s) {
  const { x, y, w, h } = s;
  return {
    nw: { x: x, y: y },
    ne: { x: x + w, y: y },
    sw: { x: x, y: y + h },
    se: { x: x + w, y: y + h },
    n: { x: x + w / 2, y: y },
    s: { x: x + w / 2, y: y + h },
    e: { x: x + w, y: y + h / 2 },
    w: { x: x, y: y + h / 2 },
  };
}

function hitCropHandle(px, py, s) {
  const hs = cropHandles(s);
  for (const [name, p] of Object.entries(hs)) {
    if (Math.abs(px - p.x) <= HANDLE && Math.abs(py - p.y) <= HANDLE) return name;
  }
  if (px >= s.x && px <= s.x + s.w && py >= s.y && py <= s.y + s.h) return "move";
  return null;
}

function drawCrop() {
  const { img } = pendingFullImage;
  const s = cropState;
  const ctx = cropCanvas.getContext("2d");
  ctx.drawImage(img, 0, 0, cropCanvas.width, cropCanvas.height);
  ctx.fillStyle = "rgba(23,19,16,.45)";
  ctx.fillRect(0, 0, cropCanvas.width, cropCanvas.height);
  ctx.clearRect(s.x, s.y, s.w, s.h);
  ctx.drawImage(
    img,
    s.x / s.scale,
    s.y / s.scale,
    s.w / s.scale,
    s.h / s.scale,
    s.x,
    s.y,
    s.w,
    s.h
  );
  ctx.strokeStyle = "#c3e600";
  ctx.lineWidth = 2;
  ctx.strokeRect(s.x, s.y, s.w, s.h);
  const hs = cropHandles(s);
  ctx.fillStyle = "#c3e600";
  for (const p of Object.values(hs)) {
    ctx.fillRect(p.x - 5, p.y - 5, 10, 10);
  }
}

function loadImageFile(file) {
  if (!file || !file.type.startsWith("image/")) {
    showErr("That doesn't look like an image file.");
    return;
  }
  const reader = new FileReader();
  reader.onload = () => {
    const img = new Image();
    img.onload = () => openCrop(img, file.name || "pasted image");
    img.onerror = () => showErr("Couldn't open that image.");
    img.src = reader.result;
  };
  reader.readAsDataURL(file);
}

cropCanvas?.addEventListener("pointerdown", (e) => {
  if (!cropState) return;
  const r = cropCanvas.getBoundingClientRect();
  const scaleX = cropCanvas.width / r.width;
  const scaleY = cropCanvas.height / r.height;
  const x = (e.clientX - r.left) * scaleX;
  const y = (e.clientY - r.top) * scaleY;
  const mode = hitCropHandle(x, y, cropState);
  if (!mode) return;
  cropState.drag = {
    mode,
    startX: x,
    startY: y,
    ox: cropState.x,
    oy: cropState.y,
    ow: cropState.w,
    oh: cropState.h,
  };
  cropCanvas.setPointerCapture(e.pointerId);
});
cropCanvas?.addEventListener("pointermove", (e) => {
  if (!cropState) return;
  const r = cropCanvas.getBoundingClientRect();
  const scaleX = cropCanvas.width / r.width;
  const scaleY = cropCanvas.height / r.height;
  const x = (e.clientX - r.left) * scaleX;
  const y = (e.clientY - r.top) * scaleY;
  if (!cropState.drag) {
    const hit = hitCropHandle(x, y, cropState);
    const cursors = {
      nw: "nwse-resize",
      se: "nwse-resize",
      ne: "nesw-resize",
      sw: "nesw-resize",
      n: "ns-resize",
      s: "ns-resize",
      e: "ew-resize",
      w: "ew-resize",
      move: "grab",
    };
    cropCanvas.style.cursor = cursors[hit] || "crosshair";
    return;
  }
  const d = cropState.drag;
  const dx = x - d.startX;
  const dy = y - d.startY;
  const maxW = cropCanvas.width;
  const maxH = cropCanvas.height;
  if (d.mode === "move") {
    cropState.x = Math.max(0, Math.min(maxW - cropState.w, d.ox + dx));
    cropState.y = Math.max(0, Math.min(maxH - cropState.h, d.oy + dy));
  } else {
    let nx = d.ox;
    let ny = d.oy;
    let nw = d.ow;
    let nh = d.oh;
    if (d.mode.includes("e")) nw = Math.max(MIN_CROP, Math.min(maxW - d.ox, d.ow + dx));
    if (d.mode.includes("s")) nh = Math.max(MIN_CROP, Math.min(maxH - d.oy, d.oh + dy));
    if (d.mode.includes("w")) {
      const right = d.ox + d.ow;
      nx = Math.max(0, Math.min(right - MIN_CROP, d.ox + dx));
      nw = right - nx;
    }
    if (d.mode.includes("n")) {
      const bottom = d.oy + d.oh;
      ny = Math.max(0, Math.min(bottom - MIN_CROP, d.oy + dy));
      nh = bottom - ny;
    }
    cropState.x = nx;
    cropState.y = ny;
    cropState.w = nw;
    cropState.h = nh;
  }
  drawCrop();
});
cropCanvas?.addEventListener("pointerup", () => {
  if (cropState) cropState.drag = null;
});

cropApply?.addEventListener("click", () => {
  const { img, name } = pendingFullImage;
  const s = cropState;
  const result = encodeJpeg(
    img,
    s.x / s.scale,
    s.y / s.scale,
    s.w / s.scale,
    s.h / s.scale
  );
  setImage(result, name + " (cropped)");
  cropModal.classList.remove("show");
});
cropSkip?.addEventListener("click", () => {
  const { img, name } = pendingFullImage;
  const result = encodeJpeg(img, 0, 0, img.naturalWidth, img.naturalHeight);
  setImage(result, name);
  cropModal.classList.remove("show");
});
cropCancel?.addEventListener("click", () => {
  cropModal.classList.remove("show");
  pendingFullImage = null;
});

/* ---------- extract / score ---------- */
function normalizeExtract(raw) {
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      if (typeof item === "string") {
        return { text: item.trim(), confidence: 0.7 };
      }
      const text = String(item.text || item.trait || "").trim();
      let confidence = Number(item.confidence);
      if (!Number.isFinite(confidence)) confidence = 0.7;
      confidence = Math.max(0, Math.min(1, confidence));
      return { text, confidence };
    })
    .filter((x) => x.text)
    .slice(0, 10);
}

function renderConfidence(meta) {
  if (!confList) return;
  confList.innerHTML = meta
    .map((m) => {
      const pct = Math.round(m.confidence * 100);
      const cls = m.confidence >= 0.75 ? "hi" : m.confidence >= 0.5 ? "mid" : "lo";
      return `<span class="conf ${cls}" title="OCR confidence">${escapeHtml(m.text)} · ${pct}%</span>`;
    })
    .join("");
}

async function extractFromImage() {
  statusEl.textContent = "Reading text from the screenshot…";
  statusEl.classList.add("show");
  const image = { data: imageData, mime: imageMime };
  let meta = [];
  for (const retry of [false, true]) {
    const text = await callEvaluate({ mode: "extract", image, retry });
    try {
      meta = normalizeExtract(parseJsonArray(text));
    } catch {
      meta = [];
    }
    if (meta.length) break;
  }
  if (!meta.length) {
    track("ocr_fail");
    throw new Error("Couldn't find any text. Crop the bio tighter, or type the lines in.");
  }
  lastExtractMeta = meta;
  return meta.map((m) => m.text);
}

async function scorePhotoSignals() {
  if (!imageData || !photoScoreEl?.checked) return [];
  statusEl.textContent = "Looking at the photo…";
  try {
    const text = await callEvaluate({
      mode: "photo",
      image: { data: imageData, mime: imageMime },
    });
    return parseJsonArray(text)
      .map((it) => normalizeItem(it))
      .filter((it) => it.trait)
      .slice(0, 3)
      .map((it) => ({
        ...it,
        tags: Array.from(new Set([...(it.tags || []), "photo"])),
      }));
  } catch {
    return [];
  }
}

const isMine = () => Boolean(document.getElementById("whoMine")?.checked);

/** Reads the lines with AI, or with simple rules when AI cannot answer. */
async function scoreTraits(traits, mine = isMine()) {
  statusEl.textContent = "Counting the shoe…";
  statusEl.classList.add("show");
  usedRules = false;
  try {
    const text = await callEvaluate({ mode: "score", traits, mine, bands: getBands() });
    const parsed = parseJsonArray(text).map((it) => normalizeItem(it)).filter((it) => it.trait);
    if (parsed.length) return parsed;
  } catch (e) {
    console.warn("AI reading unavailable, using rules:", e.message);
  }
  usedRules = true;
  return scoreLocally(traits).map((it) => normalizeItem(it));
}

function showExtract(traits) {
  extractInput.value = traits.join("\n");
  if (ocrPreview && imagePreviewUrl) ocrPreview.src = imagePreviewUrl;
  renderConfidence(lastExtractMeta);
  extractPanel.classList.add("show");
  extractPanel.scrollIntoView({ behavior: "smooth", block: "nearest" });
}

async function evaluate() {
  const raw = input.value.trim();
  clearErr();
  results.innerHTML = "";
  pager1.style.display = "none";
  extractPanel.classList.remove("show");
  if (shareBtn) shareBtn.style.display = "none";
  if (dealTimer) {
    clearTimeout(dealTimer);
    dealTimer = null;
  }

  if (!raw && !imageData) {
    showErr("Add some profile text or upload a screenshot first.");
    return;
  }

  const cap = dealCapStatus(12);
  if (!cap.ok) {
    showErr(
      "Daily free-deal cap reached (12/day). Browse saved shoes or come back tomorrow."
    );
    track("deal_cap");
    updateCapLabel();
    return;
  }

  goBtn.disabled = true;
  try {
    let traits;
    if (imageData) {
      traits = await extractFromImage();
      showExtract(traits);
      statusEl.classList.remove("show");
      goBtn.disabled = false;
      return; // wait for confirm
    }
    traits = splitTraits(raw);
    if (!traits.length) throw new Error("Add at least one line first.");
    const parsed = await scoreTraits(traits);
    finishDeal(parsed);
  } catch (e) {
    console.error(e);
    showErr(
      e.status === 503
        ? "Reading screenshots needs the AI service, which is not set up here. Type the lines in instead."
        : e.message || "Something went wrong. Try again in a moment."
    );
  } finally {
    goBtn.disabled = false;
    statusEl.classList.remove("show");
  }
}

confirmExtract?.addEventListener("click", async () => {
  const traits = splitTraits(extractInput.value);
  if (!traits.length) {
    showErr("Add at least one trait line before dealing.");
    return;
  }
  clearErr();
  confirmExtract.disabled = true;
  goBtn.disabled = true;
  try {
    const parsed = await scoreTraits(traits);
    const photoItems = await scorePhotoSignals();
    const merged = [...parsed, ...photoItems].slice(0, 12);
    extractPanel.classList.remove("show");
    input.value = traits.join("\n");
    finishDeal(merged);
  } catch (e) {
    console.error(e);
    showErr("Couldn't score those traits. Try again.");
  } finally {
    confirmExtract.disabled = false;
    goBtn.disabled = false;
    statusEl.classList.remove("show");
  }
});

cancelExtract?.addEventListener("click", () => {
  extractPanel.classList.remove("show");
});

reOcrBtn?.addEventListener("click", async () => {
  if (!imageData) {
    showErr("No crop loaded — upload a screenshot first.");
    return;
  }
  reOcrBtn.disabled = true;
  try {
    const traits = await extractFromImage();
    showExtract(traits);
    track("ocr_retry");
  } catch (e) {
    showErr(e.message);
  } finally {
    reOcrBtn.disabled = false;
    statusEl.classList.remove("show");
  }
});

function finishDeal(items, opts = {}) {
  if (!opts.bypassCap) {
    const cap = consumeDealCap(12);
    updateCapLabel();
    if (!cap.ok) {
      showErr(
        "Daily free-deal cap reached (12/day). Come back tomorrow, or restore a saved shoe from history."
      );
      track("deal_cap");
      return;
    }
  } else {
    updateCapLabel();
  }
  let running = 0;
  items.forEach((it) => (running += it.count));
  const tc = trueCount(running, items.length, items.length);
  const v = verdictFromTrue(tc, running, items.length);
  const nameInput = document.getElementById("shoeName");
  const deal = {
    id: opts.reuseId || uid(),
    createdAt: opts.createdAt || Date.now(),
    name: (nameInput?.value || opts.name || "").trim().slice(0, 48),
    mine: opts.mine ?? isMine(),
    byRules: usedRules && !opts.sample,
    before: opts.before,
    items,
    verdict: { word: v.word, running, trueCount: tc },
  };
  lastDeal = saveDeal(deal);
  track("deal", { verdict: deal.verdict?.word, n: items.length });
  renderHistory();
  updateBandsLabel();
  dealAnimated(items, deal);
  pager1.style.display = "flex";
  const link = document.getElementById("toPage2");
  if (link) link.href = `/crosswalk?id=${encodeURIComponent(deal.id)}`;
  const compareLink = document.getElementById("compareDealBtn");
  if (compareLink) {
    compareLink.style.display = "inline-block";
    compareLink.href = `/compare?a=${encodeURIComponent(deal.id)}`;
  }
  wireShareButton(deal);
  maybeInstallPrompt();
  pushSync().catch(() => {});
}

async function maybeInstallPrompt() {
  const banner = document.getElementById("installBanner");
  if (!banner || !shouldShowInstallPrompt()) return;
  // Wait for beforeinstallprompt if possible
  await new Promise((r) => setTimeout(r, 600));
  if (!hasInstallPrompt()) return;
  banner.style.display = "flex";
  const go = document.getElementById("installGo");
  const dismiss = document.getElementById("installDismiss");
  go.onclick = async () => {
    const res = await promptInstall();
    markInstallPrompted();
    banner.style.display = "none";
    track("install_prompt", { outcome: res.outcome || "none" });
  };
  dismiss.onclick = () => {
    markInstallPrompted();
    banner.style.display = "none";
    track("install_dismiss");
  };
}

function wireShareButton(deal) {
  if (!shareBtn) return;
  shareBtn.style.display = "inline-block";
  shareBtn.textContent = navigator.share ? "Share shoe" : "Copy share link";
  shareBtn.onclick = async () => {
    shareBtn.textContent = "Creating link…";
    try {
      const server = await createServerShare(deal, 30);
      deal.shareId = server.id;
      deal.shareExpiresAt = server.expiresAt;
      saveDeal(deal);
      lastDeal = deal;
      const url = server.url.startsWith("http")
        ? server.url
        : location.origin + server.url;
      const word = deal.verdict?.word || "Shoe";
      const tc = Number(deal.verdict?.trueCount);
      const tcText = Number.isFinite(tc)
        ? `${tc >= 0 ? "+" : ""}${tc.toFixed(1)}`
        : "";
      const shared = await shareLink({
        url,
        title: `${word} · Profile Read`,
        text: `${deal.name || "Dating profile shoe"}${tcText ? " — true count " + tcText : ""}`,
      });
      shareBtn.textContent =
        shared.method === "native" ? "Shared" : "Link copied";
      const revoke = document.getElementById("revokeShareBtn");
      if (revoke) {
        revoke.style.display = "inline-block";
        revoke.onclick = async () => {
          if (!deal.shareId || !confirm("Revoke this short link?")) return;
          try {
            await revokeServerShare(deal.shareId);
            deal.shareId = null;
            saveDeal(deal);
            revoke.style.display = "none";
            track("share_revoke");
          } catch (e) {
            showErr(e.message || "Could not revoke");
          }
        };
      }
      track("share_server", { method: shared.method });
    } catch {
      const url = shareUrl(deal);
      await shareLink({ url, title: "Profile Read", text: "Shared shoe" });
      shareBtn.textContent = "Fallback shared";
      track("share_fallback");
    }
    setTimeout(
      () => (shareBtn.textContent = navigator.share ? "Share shoe" : "Copy share link"),
      1800
    );
  };
}

/* ---------- animated shoe ---------- */
function dealAnimated(items, deal) {
  results.innerHTML = "";
  const shoeSize = items.length;
  const shoe = document.createElement("div");
  shoe.className = "shoe";
  shoe.id = "shoe";
  shoe.innerHTML = `
    <div class="shoe-cell">
      <div class="shoe-label">Shoe · cards out</div>
      <div class="shoe-val even" id="shoeCards">0 / ${shoeSize}</div>
      <div class="shoe-sub">Dealing…</div>
    </div>
    <div class="shoe-cell">
      <div class="shoe-label">Running count</div>
      <div class="shoe-val even" id="shoeRun">0</div>
      <div class="shoe-sub">sum of +1 / 0 / −1</div>
    </div>
    <div class="shoe-cell">
      <div class="shoe-label">True count</div>
      <div class="shoe-val even" id="shoeTrue">0.0</div>
      <div class="shoe-sub">running ÷ decks left</div>
    </div>`;
  results.appendChild(shoe);

  let running = 0;
  let idx = 0;

  function next() {
    if (idx >= items.length) {
      renderTally(running, shoeSize, deal);
      return;
    }
    const it = items[idx];
    const cv = it.count;
    running += cv;
    const dealt = idx + 1;
    const tc = trueCount(running, dealt, shoeSize);
    const cvClass = cv > 0 ? "cv-pos" : cv < 0 ? "cv-neg" : "cv-zero";
    const cvText = fmtCount(cv).replace("-", "−");
    const runText = fmtCount(running).replace("-", "−");
    const tcText = (tc > 0 ? "+" : "") + tc.toFixed(1);

    const why = whyCount(it, bandsForTrait(it.trait));
    const el = document.createElement("div");
    el.className = "verdict deal-in";
    el.innerHTML = `
      <div class="vhead">
        <div class="score" style="background:${scoreColor(it.score)}">${it.score}</div>
        <div class="trait">
          <span class="trait-label">Card ${dealt} of ${shoeSize}</span>
          <span class="trait-text">${escapeHtml(it.trait)}</span>
        </div>
        <span class="count-val ${cvClass}" style="align-self:center;margin-right:14px">${cvText}</span>
      </div>
      <div class="vbody">
        <div class="signal">${escapeHtml(it.signal)}</div>
        <div class="why-count">${escapeHtml(why)}</div>
        <div class="tags">${(it.tags || []).map((t) => `<span class="tag">${escapeHtml(t)}</span>`).join("")}</div>
      </div>
      <div class="running">
        <span>Card <b>${cvText}</b></span><span>·</span>
        <span>Running <b>${runText}</b></span><span>·</span>
        <span>True <b>${tcText}</b></span>
      </div>
      <div class="feedback">
        <span class="fb-label">Count feel?</span>
        <button type="button" class="fb-btn" data-agree="1" aria-label="Agree">👍</button>
        <button type="button" class="fb-btn" data-agree="0" aria-label="Disagree">👎</button>
      </div>
      ${
        it.upgrade
          ? `<div class="glow">
              <b>Stronger version:</b> ${escapeHtml(it.upgrade)}
              <button type="button" class="upgrade-btn" data-idx="${idx}">Deal this upgrade →</button>
            </div>`
          : ""
      }`;
    results.appendChild(el);

    el.querySelectorAll(".fb-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const agree = btn.dataset.agree === "1";
        applyFeedback(it, agree);
        track(agree ? "thumb_up" : "thumb_down");
        updateBandsLabel();
        el.querySelector(".feedback").innerHTML =
          '<span class="fb-label">Thanks — bands + trait memory updated</span>';
      });
    });

    el.querySelector(".upgrade-btn")?.addEventListener("click", async () => {
      const i = Number(el.querySelector(".upgrade-btn").dataset.idx);
      await redealWithUpgrade(deal, i);
    });

    document.getElementById("shoeCards").textContent = `${dealt} / ${shoeSize}`;
    const runEl = document.getElementById("shoeRun");
    const trueEl = document.getElementById("shoeTrue");
    runEl.textContent = runText;
    runEl.className = "shoe-val " + heatClass(running);
    trueEl.textContent = tcText;
    trueEl.className = "shoe-val " + heatClass(tc);
    shoe.querySelector(".shoe-sub").textContent =
      dealt < shoeSize ? "Dealing…" : "Shoe closed";

    idx += 1;
    dealTimer = setTimeout(next, 320);
  }

  next();
}

function renderTally(running, n, deal) {
  const tc = trueCount(running, n, n);
  const v = verdictFromTrue(tc, running, n);
  if (deal.mine) Object.assign(v, ownProfileRead(v.word));
  const num = fmtCount(running).replace("-", "−");
  const tcNum = (tc > 0 ? "+" : "") + tc.toFixed(1);

  const board = document.createElement("div");
  board.className = "tally deal-in";
  board.innerHTML = `
    <div class="tally-num ${heatClass(running)}">${num}</div>
    <div>
      <div class="tally-label">Final shoe · running count</div>
      <div class="tally-read">True count ${tcNum}</div>
      <div class="tally-sub">${n} cards dealt · Hi-Lo (+1 / 0 / −1)</div>
    </div>`;
  results.appendChild(board);

  const t = document.createElement("div");
  t.className = "call " + v.cls + " deal-in";
  t.innerHTML = `
    <div class="call-word">${v.word}</div>
    <div class="call-body">
      <div class="call-label">${v.label} · TC ${tcNum}</div>
      <div class="call-read">${v.read}</div>
    </div>`;
  results.appendChild(t);

  if (deal.byRules) {
    const note = document.createElement("p");
    note.className = "read-note";
    note.textContent =
      "The AI service did not answer, so simple rules read these lines. They only look at how specific each line is.";
    results.appendChild(note);
  }
  if (deal.before) {
    const was = Number(deal.before.trueCount) || 0;
    const note = document.createElement("p");
    note.className = "read-note";
    note.textContent = `Last version: ${deal.before.word}, true count ${was > 0 ? "+" : ""}${was.toFixed(1)}. This version: ${v.word}, ${tcNum}.`;
    results.appendChild(note);
  }
  if (deal.mine) results.appendChild(rewritePanel(deal));

  const next = document.createElement("div");
  next.className = "pager";
  next.innerHTML = `
    <span class="page-meta">Shoe closed · ${n} cards</span>
    <a class="nav-btn primary" href="/crosswalk?id=${encodeURIComponent(deal.id)}">See value crosswalk →</a>`;
  results.appendChild(next);
}

/** For your own profile: rewrite the weak lines, then read the new version. */
function rewritePanel(deal) {
  const panel = document.createElement("form");
  panel.className = "rewrite";
  const lines = deal.items
    .map((it, index) => ({ it, index }))
    .filter(({ it }) => !(it.tags || []).includes("photo"));
  const weak = lines
    .filter(({ it }) => it.count < 1)
    .sort((a, b) => a.it.score - b.it.score)
    .slice(0, 5);

  panel.innerHTML = `
    <h2>${weak.length ? "Rewrite the weakest lines" : "Every line is strong"}</h2>
    ${weak
      .map(
        ({ it, index }) => `
      <label for="rw${index}">${escapeHtml(it.trait)} <span>${it.score}</span></label>
      <p>${escapeHtml(it.signal)}${it.upgrade ? ` Try: <em>${escapeHtml(it.upgrade)}</em>` : ""}</p>
      <textarea id="rw${index}" data-index="${index}" rows="2" maxlength="200">${escapeHtml(it.trait)}</textarea>`
      )
      .join("")}
    <div class="row">
      ${weak.length ? '<button type="submit">Read my new version →</button>' : ""}
      <button type="button" class="copy" style="background:var(--paper)">Copy my lines</button>
    </div>`;

  const current = () => {
    const texts = new Map(lines.map(({ it, index }) => [index, it.trait]));
    panel.querySelectorAll("textarea").forEach((area) =>
      texts.set(Number(area.dataset.index), area.value.replace(/\s+/g, " ").trim())
    );
    return [...texts.values()].filter(Boolean);
  };

  panel.addEventListener("submit", async (e) => {
    e.preventDefault();
    const traits = current();
    if (!traits.length) return;
    clearErr();
    panel.querySelector('[type="submit"]').disabled = true;
    const items = await scoreTraits(traits, true);
    statusEl.classList.remove("show");
    input.value = traits.join("\n");
    finishDeal(items, {
      bypassCap: true,
      reuseId: deal.id,
      createdAt: deal.createdAt,
      name: deal.name,
      mine: true,
      before: deal.verdict,
    });
    results.scrollIntoView({ behavior: "smooth", block: "start" });
  });
  panel.querySelector(".copy").addEventListener("click", async (e) => {
    const button = e.currentTarget;
    try {
      await navigator.clipboard.writeText(current().join("\n"));
      button.textContent = "Copied";
    } catch {
      button.textContent = "Could not copy";
    }
  });
  return panel;
}

/* ---------- wire UI ---------- */
document.getElementById("file")?.addEventListener("change", (e) => {
  if (e.target.files[0]) loadImageFile(e.target.files[0]);
});
document.getElementById("thumbDrop")?.addEventListener("click", () => {
  imageData = null;
  imageMime = null;
  document.getElementById("thumb").classList.remove("show");
  document.getElementById("file").value = "";
});
window.addEventListener("paste", (e) => {
  const item = [...(e.clipboardData?.items || [])].find((i) =>
    i.type.startsWith("image/")
  );
  if (item) {
    e.preventDefault();
    loadImageFile(item.getAsFile());
  }
});

const composer = document.getElementById("composer");
["dragenter", "dragover"].forEach((ev) =>
  composer.addEventListener(ev, (e) => {
    e.preventDefault();
    composer.classList.add("dragover");
  })
);
["dragleave", "drop"].forEach((ev) =>
  composer.addEventListener(ev, (e) => {
    e.preventDefault();
    composer.classList.remove("dragover");
  })
);
composer.addEventListener("drop", (e) => {
  const file = [...(e.dataTransfer?.files || [])].find((f) =>
    f.type.startsWith("image/")
  );
  if (file) loadImageFile(file);
});

const chips = document.getElementById("examples");
EXAMPLES.forEach((e) => {
  const c = document.createElement("span");
  c.className = "chip";
  c.textContent = e;
  c.onclick = () => {
    input.value = input.value.trim() ? input.value.trim() + "\n" + e : e;
    input.focus();
  };
  chips.appendChild(c);
});

document.getElementById("showCrosswalk")?.addEventListener("click", (e) => {
  const cur = getCurrentDeal();
  if (!cur?.items?.length) {
    const deal = saveDeal({
      id: uid(),
      createdAt: Date.now(),
      items: DEMO_CROSSWALK.map((it) => normalizeItem(it)),
      verdict: { word: "HIT", running: 0, trueCount: 0 },
    });
    e.currentTarget.href = `/crosswalk?id=${deal.id}`;
  } else {
    e.currentTarget.href = `/crosswalk?id=${encodeURIComponent(cur.id)}`;
  }
});

goBtn.onclick = evaluate;
input.addEventListener("keydown", (e) => {
  if ((e.metaKey || e.ctrlKey) && e.key === "Enter") evaluate();
});

function refreshAccountUI(clerk) {
  const account = getAccount();
  if (recoveryCodeEl) recoveryCodeEl.textContent = account.recovery;
  const note = document.getElementById("accountNote");
  if (note) {
    if (clerk?.user || account.clerkEmail) {
      note.textContent = `Signed in${account.clerkEmail ? " · " + account.clerkEmail : ""} · recovery still backs up sync`;
    } else {
      note.textContent = "Account · syncs shoes across devices";
    }
  }
  if (clerkBtn) {
    clerkBtn.textContent = clerk?.user ? "Sign out" : "Sign in";
  }
}

async function redealWithUpgrade(deal, idx) {
  if (!deal?.items?.[idx]?.upgrade) return;
  const nextTraits = deal.items.map((it, i) =>
    i === idx ? it.upgrade : it.trait
  );
  statusEl.textContent = "Re-dealing with upgrade…";
  statusEl.classList.add("show");
  results.innerHTML = "";
  if (dealTimer) {
    clearTimeout(dealTimer);
    dealTimer = null;
  }
  try {
    const parsed = await scoreTraits(nextTraits, deal.mine);
    track("upgrade_redeal");
    finishDeal(parsed, {
      bypassCap: true,
      reuseId: deal.id,
      createdAt: deal.createdAt,
      name: deal.name,
      mine: deal.mine,
      before: deal.verdict,
    });
  } catch (e) {
    showErr(e.message || "Could not re-deal upgrade");
  } finally {
    statusEl.classList.remove("show");
  }
}

function runDemoDeal() {
  clearErr();
  const traits = DEMO_CROSSWALK.map((d) => d.trait);
  input.value = traits.join("\n");
  const nameEl = document.getElementById("shoeName");
  if (nameEl && !nameEl.value) nameEl.value = "Demo shoe";
  finishDeal(DEMO_CROSSWALK.map((it) => normalizeItem(it)), {
    bypassCap: true,
    sample: true,
    name: "Demo shoe",
  });
  track("demo_deal");
}

syncBtn?.addEventListener("click", async () => {
  syncBtn.disabled = true;
  syncBtn.textContent = "Syncing…";
  try {
    await pushSync();
    const pulled = await pullSync();
    renderHistory();
    syncBtn.textContent = `Synced (${pulled.count})`;
    track("sync");
  } catch (e) {
    syncBtn.textContent = "Sync failed";
    showErr(e.message || "Sync failed");
  } finally {
    setTimeout(() => {
      syncBtn.disabled = false;
      syncBtn.textContent = "Sync now";
    }, 1600);
  }
});

restoreBtn?.addEventListener("click", async () => {
  const code = prompt("Paste your recovery code:");
  if (!code) return;
  try {
    restoreAccount(code);
    refreshAccountUI();
    await pullSync();
    renderHistory();
    track("restore");
  } catch (e) {
    showErr(e.message || "Could not restore");
  }
});

// Share-target / deep link text + PWA image shares
const params = new URLSearchParams(location.search);
const sharedText = params.get("text") || params.get("title");
if (sharedText && !input.value) input.value = sharedText;

async function consumeSharedImage() {
  const key = params.get("share") || sessionStorage.getItem("profileRead.pendingShare");
  if (!key) return;
  sessionStorage.removeItem("profileRead.pendingShare");
  try {
    const cache = await caches.open("profile-read-shares");
    const res = await cache.match(new Request("/__share__/" + key));
    if (!res) return;
    const blob = await res.blob();
    const name = res.headers.get("X-Share-Name") || "shared.jpg";
    const file = new File([blob], name, { type: blob.type || "image/jpeg" });
    loadImageFile(file);
    await cache.delete(new Request("/__share__/" + key));
    const clean = new URL(location.href);
    clean.searchParams.delete("share");
    history.replaceState({}, "", clean.pathname + clean.search + (location.hash || "#deal"));
    track("share_target_image");
  } catch {
    /* ignore */
  }
}
consumeSharedImage();

bindInstallCapture();
refreshAccountUI();
updateBandsLabel();
updateCapLabel();
renderHistory();
hydrateBandsFromTelemetry().then(() => updateBandsLabel());
pullSync().then(() => renderHistory()).catch(() => {});

// A/B home headline + demo CTA
(() => {
  const bucket = getAbBucket();
  const sub = document.querySelector("header .sub");
  const demoCta = document.getElementById("abDemoCta");
  if (bucket === "B" && sub) {
    sub.textContent =
      "Paste a bio or crop a screenshot and get HIT, STAND or BUST in under a minute. Reading your own? It shows which lines to rewrite.";
  }
  if (demoCta) {
    demoCta.style.display = "inline-flex";
    demoCta.textContent = bucket === "B" ? "Try the live demo →" : "Watch a sample shoe →";
  }
  track("ab_home");
})();

// Partial re-score: edit one trait line without full OCR
document.getElementById("rescoreBtn")?.addEventListener("click", async () => {
  if (!lastDeal?.items?.length) {
    showErr("Deal a shoe first, then edit traits and re-score.");
    return;
  }
  const raw = prompt(
    "Edit traits (one per line). Unchanged lines keep context; all will be re-scored.",
    lastDeal.items.map((it) => it.trait).join("\n")
  );
  if (raw == null) return;
  const traits = splitTraits(raw);
  if (!traits.length) return;
  statusEl.textContent = "Re-scoring edited shoe…";
  statusEl.classList.add("show");
  try {
    const parsed = await scoreTraits(traits, lastDeal.mine);
    finishDeal(parsed, {
      reuseId: lastDeal.id,
      createdAt: lastDeal.createdAt,
      name: lastDeal.name,
      mine: lastDeal.mine,
      before: lastDeal.verdict,
      bypassCap: true,
    });
    track("rescore_edit");
  } catch (e) {
    showErr(e.message || "Re-score failed");
  } finally {
    statusEl.classList.remove("show");
  }
});

fetch("/api/config")
  .then((r) => r.json())
  .then(async (cfg) => {
    if (cfg.clerkPublishableKey && clerkBtn) {
      clerkBtn.style.display = "inline-block";
      const clerk = await initClerk(cfg.clerkPublishableKey, {
        onChange: (c) => {
          refreshAccountUI(c);
          if (c?.user) pushSync().catch(() => {});
        },
      });
      refreshAccountUI(clerk);
      clerkBtn.onclick = async () => {
        if (!clerk) return;
        if (clerk.user) {
          await clerk.signOut();
          refreshAccountUI(clerk);
        } else {
          await clerk.openSignIn();
        }
      };
    } else if (clerkBtn) {
      clerkBtn.style.display = "none";
    }
  })
  .catch(() => {});

// Demo deep link: /?demo=1 or /#demo
const wantDemo =
  params.get("demo") === "1" ||
  params.get("demo") === "true" ||
  location.hash === "#demo";
if (wantDemo) {
  runDemoDeal();
}

// Crosswalk → deal upgrade handoff
if (params.get("redeal") === "1") {
  try {
    const pending = JSON.parse(
      sessionStorage.getItem("profileRead.pendingUpgrade") || "null"
    );
    sessionStorage.removeItem("profileRead.pendingUpgrade");
    if (pending?.traits?.length) {
      input.value = pending.traits.join("\n");
      scoreTraits(pending.traits, pending.mine)
        .then((parsed) =>
          finishDeal(parsed, {
            bypassCap: true,
            mine: pending.mine,
            name: pending.name,
            before: pending.before,
          })
        )
        .catch(() => showErr("Could not re-deal that upgrade."));
    }
  } catch {
    /* ignore */
  }
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}
