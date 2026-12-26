import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import crypto from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import worker from "../worker/index.js";
import { rolesFromList, effective } from "../worker/group.js";

const HOST = "https://link.example";
const OLD_SCHEMA = fs.readFileSync(new URL("../database/schema.sql", import.meta.url), "utf8").split("-- The worker makes these")[0];

function fakeD1() {
  const db = new DatabaseSync(":memory:");
  db.exec(OLD_SCHEMA);                       // like the database that is online now
  const prepare = (sql) => {
    let args = [];
    const s = { bind: (...a) => { args = a; return s; }, first: async () => db.prepare(sql).get(...args) ?? null,
      all: async () => ({ results: db.prepare(sql).all(...args) }), run: async () => { db.prepare(sql).run(...args); return { success: true }; }, now: () => db.prepare(sql).run(...args) };
    return s;
  };
  return { raw: db, prepare, batch: async (list) => { db.exec("BEGIN"); try { list.forEach((s) => s.now()); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } } };
}

const LIST = (updated = new Date().toISOString()) => `group 10608653\nupdated ${updated}\nrole 0\t1\tMember\nrole 1\t10\tSuspended\nrole 2\t50\tRespected Staff\nrole 3\t255\tGreat Leader\nrole 4\t9\tKnown/Unknown Alts\nrole 5\t31\tRP Hosts\nrole 6\t30\tRepresentative\nmembers\n11\t0\n111\t0,2\n22\t1,2\n33\t0,3\n44\t4,5\n`;

function setup() {
  const world = { list: LIST(), bio: {}, ip: "1.1.1.1" };
  const env = { DB: fakeD1(), WEBSITE_URL: "https://site.example/link/", WEBSITE_ORIGIN: "https://site.example", GODOT_BACKEND_SECRET: "s3cret" };
  globalThis.fetch = async (url, options) => {
    url = String(url);
    if (url.includes("ranks.txt")) { if (!world.list) throw new Error("down"); return new Response(world.list); }
    if (url.endsWith("/usernames/users")) { const [n] = JSON.parse(options.body).usernames; return Response.json({ data: n === "Bob" ? [{ id: 111 }] : [] }); }
    const id = /users\/(\d+)$/.exec(url)?.[1];
    return Response.json({ id: Number(id), name: `rbx${id}`, displayName: "x", description: world.bio[id] || "" });
  };
  const call = async (path, body, headers = {}) => {
    const r = await worker.fetch(new Request(HOST + path, { method: body === undefined ? "GET" : "POST", headers: { "CF-Connecting-IP": world.ip, ...headers }, body: body === undefined ? undefined : JSON.stringify(body) }), env);
    const t = await r.text();
    let data; try { data = JSON.parse(t); } catch { data = t; }
    return { status: r.status, data };
  };
  return { world, env, call };
}

const person = () => { const k = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 }); const pub = k.publicKey.export({ type: "spki", format: "pem" }); return { k, pub, id: crypto.createHash("sha256").update(pub.trim()).digest("hex").slice(0, 40) }; };
async function signed(call, who, action, { name = "", host = "link.example", signAs = action, nonce } = {}) {
  nonce ??= (await call("/api/player/question", {})).data.nonce;
  const signature = crypto.sign("sha256", Buffer.from(`mqwc-link|${host}|${signAs}|${nonce}|${name}`), who.k.privateKey).toString("base64");
  return { nonce, reply: await call(`/api/player/${action}`, { key: who.pub, nonce, signature, name }) };
}
const open = async (call, who, name) => { const { reply } = await signed(call, who, "link", { name }); assert.equal(reply.status, 200); return { ...reply.data, session: reply.data.url.split("#session=")[1] }; };
async function link({ call, world }, who, robloxUserId) {
  const { session } = await open(call, who, "Tester");
  const c = (await call("/api/roblox/challenge", { session, robloxUserId })).data;
  world.bio[robloxUserId] = `hello ${c.phrase} bye`;
  return { session, c, done: await call("/api/roblox/verify", { session, challengeId: c.challengeId }) };
}
async function badge({ call }, who) {
  const { reply } = await signed(call, who, "badge");
  const key = (await call("/api/badge-key")).data;
  assert.ok(crypto.verify("sha256", Buffer.from(reply.data.badge), key, Buffer.from(reply.data.signature, "base64")));
  return JSON.parse(Buffer.from(reply.data.badge, "base64").toString());
}

test("link and badge", async () => {
  const s = setup(), a = person();
  assert.deepEqual((({ linked, rank, role, player }) => ({ linked, rank, role, player }))(await badge(s, a)), { linked: false, rank: 0, role: "Guest", player: a.id });
  assert.equal((await link(s, a, "111")).done.data.verified, true);
  const b = await badge(s, a);
  assert.equal(b.rank, 50); assert.equal(b.robloxId, "111"); assert.equal(b.group, "10608653"); assert.equal(b.for, "mqwc");
  assert.ok(b.expires - b.issued === 3600);
  await signed(s.call, a, "unlink");
  assert.equal((await badge(s, a)).linked, false);
});

test("nobody can sign for somebody else", async () => {
  const s = setup(), a = person(), b = person();
  const { nonce } = (await s.call("/api/player/question", {})).data;
  const signature = crypto.sign("sha256", Buffer.from(`mqwc-link|link.example|link|${nonce}|`), b.k.privateKey).toString("base64");
  assert.equal((await s.call("/api/player/link", { key: a.pub, nonce, signature, name: "" })).status, 401);
  assert.equal((await signed(s.call, a, "badge", { signAs: "link" })).reply.status, 401);
  assert.equal((await signed(s.call, a, "badge", { host: "evil.example" })).reply.status, 401);
  const first = await signed(s.call, a, "badge");
  assert.equal(first.reply.status, 200);
  assert.equal((await signed(s.call, a, "badge", { nonce: first.nonce })).reply.status, 401);     // same question twice
  assert.equal((await signed(s.call, a, "badge", { nonce: "f".repeat(64) })).reply.status, 401);
  for (const junk of [{}, { key: 1 }, { nonce: "x", signature: "x", key: "x" }]) assert.equal((await s.call("/api/player/link", junk)).status, 401);
});

test("a Roblox account moves to the newest player, and a link works once", async () => {
  const s = setup(), a = person(), b = person();
  const first = await link(s, a, "111");
  const again = (await s.call("/api/roblox/challenge", { session: first.session, robloxUserId: "11" })).data;
  s.world.bio["11"] = again.phrase;
  assert.equal((await s.call("/api/roblox/verify", { session: first.session, challengeId: again.challengeId })).status, 409);
  assert.equal((await link(s, b, "111")).done.data.verified, true);
  assert.equal((await badge(s, a)).linked, false);
  assert.equal((await badge(s, b)).robloxId, "111");
});

test("ranks", async () => {
  const now = Math.floor(Date.now() / 1000);
  const rank = (id, list = LIST()) => effective(rolesFromList(list, id), now);
  assert.deepEqual(rank("11"), { rank: 1, role: "Member" });              // not mixed up with 111
  assert.deepEqual(rank("22"), { rank: 10, role: "Suspended" });          // also staff, but suspended wins
  assert.deepEqual(rank("33"), { rank: 254, role: "Great Leader" });      // never 255 from Roblox
  assert.deepEqual(rank("44"), { rank: 31, role: "RP Hosts" });           // rank 9 is only a mark
  assert.deepEqual(rank("1"), { rank: 0, role: "Guest" });
  assert.deepEqual(rank("99999"), { rank: 0, role: "Guest" });
  assert.deepEqual(rank("111", LIST("2020-01-01T00:00:00Z")), { rank: 1, role: "Member" });       // old list: no staff
});

test("GitHub down: the last answer; never seen: guest", async () => {
  const s = setup(), a = person(), b = person();
  await link(s, a, "111"); await badge(s, a);
  await link(s, b, "11");
  s.world.list = null;
  assert.equal((await badge(s, a)).rank, 50);
  assert.equal((await badge(s, b)).rank, 0);
});

test("username, limits, old routes, page details, clean-up", async () => {
  const s = setup(), a = person();
  const l = await open(s.call, a, "Quincian");
  assert.deepEqual((await s.call("/api/link/status?session=" + l.session)).data.player, { name: "Quincian", id: a.id.slice(0, 8), code: l.code });
  assert.ok((await s.call("/api/roblox/challenge", { session: l.session, robloxUsername: "@Bob" })).data.phrase);
  assert.equal((await s.call("/api/roblox/challenge", { session: l.session, robloxUsername: "Nobody1" })).status, 404);
  assert.equal((await s.call("/api/link-sessions", { godotUserId: "x" })).status, 401);
  assert.equal((await s.call("/api/link-sessions", { godotUserId: "x" }, { Authorization: "Bearer s3cret" })).status, 200);
  assert.equal((await s.call("/api/accounts/lookup", { godotUserId: "x" }, { Authorization: "Bearer s3cret" })).status, 200);
  let last; for (let i = 0; i < 25; i++) last = await s.call("/api/roblox/challenge", { session: l.session, robloxUserId: "1" });
  assert.equal(last.status, 429);
  s.env.DB.raw.exec("UPDATE link_sessions SET expires_at = 1");
  await worker.scheduled({}, s.env);
  assert.equal(s.env.DB.raw.prepare("SELECT count(*) n FROM link_sessions").get().n, 0);
});

test("the real list", { skip: !fs.existsSync("/tmp/ranks.txt") }, () => {
  const text = fs.readFileSync("/tmp/ranks.txt", "utf8");
  const now = Math.floor(Date.parse("2026-12-25T12:00:00Z") / 1000);
  assert.deepEqual(effective(rolesFromList(text, "1791347963"), now), { rank: 254, role: "Great Leader" });
  const ids = text.split("\nmembers\n")[1].trim().split("\n");
  assert.equal(ids.length, 17205);
  const t = process.cpuUsage(); for (let i = 0; i < 100; i++) rolesFromList(text, ids[17000].split("\t")[0]);
  console.log("ms per lookup", process.cpuUsage(t).user / 1e5);
});
