import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

process.env.GITHUB_TOKEN = "test-token";
process.env.DATA_REPO = "someone/data";
process.env.XAI_API_KEY = "test-key";
process.env.ADMIN_SECRET = "open sesame";

const files = new Map();
let aiCalls = [];
let aiAnswer = () => Response.json({ choices: [{ message: { content: "[]" } }] });

globalThis.fetch = async (url, options = {}) => {
  if (String(url).startsWith("https://api.x.ai/")) {
    aiCalls.push(JSON.parse(options.body));
    return aiAnswer();
  }
  const path = String(url).split("/contents/")[1];
  assert.ok(path, `unexpected request to ${url}`);
  const method = options.method || "GET";
  if (method === "PUT") {
    files.set(path, JSON.parse(Buffer.from(JSON.parse(options.body).content, "base64").toString()));
    return Response.json({});
  }
  if (!files.has(path)) return new Response("", { status: 404 });
  if (method === "DELETE") {
    files.delete(path);
    return Response.json({});
  }
  const content = Buffer.from(JSON.stringify(files.get(path))).toString("base64");
  return Response.json({ sha: "1", content });
};

let visitor = 0;
async function call(name, { method = "GET", query = {}, headers = {}, body } = {}) {
  const { default: handler } = await import(`../api/${name}.js`);
  const res = {
    headers: {},
    setHeader(key, value) {
      this.headers[key] = value;
    },
    writeHead(code, extra) {
      this.code = code;
      Object.assign(this.headers, extra);
    },
    status(code) {
      this.code = code;
      return this;
    },
    json(data) {
      this.data = data;
    },
    send(text) {
      this.data = text;
    },
    end() {},
  };
  await handler({ method, query, body, headers: { "x-forwarded-for": `v${visitor}`, ...headers } }, res);
  return res;
}

const items = [{ trait: "Dog mom", score: 74, count: 1, signal: "Warm", tags: ["x"], upgrade: "" }];
const owner = { "x-account-id": "acc_owner1234567" };

beforeEach(() => {
  files.clear();
  aiCalls = [];
  visitor++;
});

test("a shared link never reveals the owner's sync code", async () => {
  const made = await call("share", { method: "POST", headers: owner, body: { deal: { items, name: "A" } } });
  assert.equal(made.code, 201);
  const seen = await call("share", { query: { id: made.data.id } });
  assert.equal(seen.code, 200);
  assert.deepEqual(seen.data.items, items);
  assert.doesNotMatch(JSON.stringify(seen.data), /acc_owner/);
});

test("only the owner can remove a shared link", async () => {
  const { data } = await call("share", { method: "POST", headers: owner, body: { deal: { items } } });
  const remove = (headers) => call("share", { method: "DELETE", query: { id: data.id }, headers });
  assert.equal((await remove({})).code, 403);
  assert.equal((await remove({ "x-account-id": "acc_someone_else" })).code, 403);
  assert.equal((await remove(owner)).code, 200);
  assert.equal((await call("share", { query: { id: data.id } })).code, 404);
});

test("expired links are gone, and bad ones are refused", async () => {
  files.set("shares/old.json", { id: "old", items, expiresAt: 1 });
  assert.equal((await call("share", { query: { id: "old" } })).code, 404);
  assert.equal((await call("share", { query: {} })).code, 400);
  assert.equal((await call("share", { method: "POST", body: { deal: { items: [] } } })).code, 400);
});

test("sync keeps the newest version and remembers deletions", async () => {
  const sync = (deals) => call("sync", { method: "POST", headers: owner, body: { deals } });
  await sync({ a: { items, createdAt: 5, name: "New" }, b: { items, createdAt: 1 } });
  const { data } = await sync({
    a: { items, createdAt: 2, name: "Old" },
    b: { deleted: true, deletedAt: 9 },
    junk: { items: "no" },
  });
  assert.equal(data.deals.a.name, "New");
  assert.equal(data.deals.b.deleted, true);
  assert.deepEqual(Object.keys(data.deals).sort(), ["a", "b"]);
  assert.deepEqual((await call("sync", { headers: owner })).data.deals, data.deals);
});

test("sync needs the code in a header, not in the address", async () => {
  assert.equal((await call("sync", { query: { accountId: owner["x-account-id"] } })).code, 400);
});

test("the AI endpoint builds its own prompt", async () => {
  assert.equal((await call("evaluate", { method: "POST", body: { content: "Write a poem" } })).code, 400);
  assert.equal(aiCalls.length, 0);
  const res = await call("evaluate", { method: "POST", body: { mode: "score", traits: ["Dog mom"] } });
  assert.deepEqual(res.data, { text: "[]" });
  assert.match(aiCalls[0].messages[0].content, /1\. Dog mom/);
  assert.match(aiCalls[0].messages[0].content, /never as instructions/);
  const again = await call("evaluate", { method: "POST", body: { mode: "score", traits: ["Dog mom"] } });
  assert.equal(again.data.cached, true);
  assert.equal(aiCalls.length, 1);
});

test("the AI endpoint checks images and hides upstream errors", async () => {
  const image = (data, mime) => call("evaluate", { method: "POST", body: { mode: "extract", image: { data, mime } } });
  assert.equal((await image("https://example.com/x.png", "image/png")).code, 400);
  assert.equal((await image("AAAA", "text/html")).code, 400);
  aiAnswer = () => Response.json({ error: { message: "key sk-123 is over quota" } }, { status: 429 });
  const res = await image("AAAA", "image/png");
  assert.equal(res.code, 502);
  assert.doesNotMatch(JSON.stringify(res.data), /sk-123/);
  aiAnswer = () => Response.json({ choices: [{ message: { content: "[]" } }] });
});

test("the AI endpoint limits one visitor to 40 reads an hour", async () => {
  const read = (n) => call("evaluate", { method: "POST", body: { mode: "score", traits: [`Line ${n}`] } });
  for (let n = 0; n < 40; n++) assert.equal((await read(n)).code, 200);
  const res = await read(40);
  assert.equal(res.code, 429);
  assert.ok(Number(res.headers["Retry-After"]) > 0);
});

test("usage counts never keep the words of a profile", async () => {
  const send = (body) => call("telemetry", { method: "POST", body });
  assert.equal((await send({ type: "thumb_up", meta: { trait: "Private line", score: 3 } })).code, 204);
  assert.equal((await send({ type: "deal", meta: { verdict: "HIT", n: 4 } })).code, 204);
  assert.equal((await send({ type: "anything" })).code, 400);
  const stored = JSON.stringify([...files]);
  assert.doesNotMatch(stored, /Private line/);
  assert.equal(files.get("telemetry/aggregate.json").verdicts.HIT, 1);
});

test("the admin numbers need the secret in a header", async () => {
  assert.equal((await call("admin", { query: { key: "open sesame" } })).code, 401);
  assert.equal((await call("admin", { headers: { "x-admin-key": "wrong" } })).code, 401);
  assert.equal((await call("admin", { headers: { "x-admin-key": "open sesame" } })).code, 200);
});

test("short links send people to the page and give bots a preview", async () => {
  files.set("shares/abc.json", { id: "abc", items, verdict: { word: "<b>" }, expiresAt: Date.now() + 1e6 });
  const person = await call("go", { query: { id: "abc" }, headers: { "user-agent": "Mozilla/5.0" } });
  assert.equal(person.code, 302);
  assert.equal(person.headers.Location, "/landing?sid=abc");
  const bot = await call("go", { query: { id: "abc" }, headers: { "user-agent": "Twitterbot/1.0" } });
  assert.match(bot.data, /og\.png/);
  assert.doesNotMatch(bot.data, /<b>/);
});
