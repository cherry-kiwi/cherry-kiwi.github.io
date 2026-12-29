import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import { serveClip } from "./private-video.js";
import { openLocked, lockedPart, storeLocked } from "./locked.js";
import { digest } from "./draft-codec.js";

test("private media requires a live, separate, post-scoped grant, supports seeking", async () => {
  const sql = new DatabaseSync(":memory:");
  sql.exec(fs.readFileSync(new URL("./locked.sql", import.meta.url), "utf8"));
  const DB = {prepare: q => ({bind: (...a) => ({
    first: () => sql.prepare(q).get(...a), run: () => sql.prepare(q).run(...a),
  })}), batch: list => list.map(s => s.run())};
  const db = (q,...a) => DB.prepare(q).bind(...a);
  const id = crypto.randomUUID(), rev = crypto.randomUUID(), video = crypto.randomUUID();
  const master = await digest(crypto.randomUUID());
  await storeLocked(db, DB, {id, body:"test"}, null, rev, master);
  const SITE = "https://blog.example";
  const req = new Request(SITE);
  await assert.rejects(openLocked(db,{ rev, postProof: master },req));
  const auth = await openLocked(db,{ rev, postProof: await digest(master + ":" + id) },req);
  assert.match((await lockedPart(db,{ token:auth.token, seq:0 })).data,/test/);
  await assert.rejects(lockedPart(db,{token:auth.media,seq:0}));
  const env = {SITE,DB,PRIVATE_MEDIA:{get:async k => k===video ? {size:6,chunk:4,post:id}
    : k.length === 36 ? {post:"other"} : new TextEncoder().encode(k.endsWith(":0")?"abcd":"ef").buffer}};
  const read = (range,ticket = auth.media, clip = video) => serveClip(
    new Request(SITE + "/locked/video/" + clip + "?ticket=" + ticket,
      {headers:{Origin:SITE,...(range ? {Range:range} : {})}}), env, {});
  assert.equal((await read("", auth.token)).status,403);
  assert.equal((await read("", auth.media,crypto.randomUUID())).status,403);
  assert.equal((await read("bytes=6-")).status,416);
  assert.equal(await (await read("bytes=-2")).text(),"ef");
  const res = await read("bytes=3-4");
  assert.equal(res.status,206);
  assert.equal(res.headers.get("Content-Range"),"bytes 3-4/6");
  assert.equal(await res.text(),"de");
  assert.equal(await (await read()).text(),"abcdef");
  sql.exec("UPDATE locked_sessions SET expires=0");
  assert.equal((await read()).status,403);
  const copy = crypto.randomUUID();
  await storeLocked(db,DB,{id, body:"revised"},rev,copy);
  await openLocked(db,{rev:copy,postProof: await digest(master + ":" + id)},req);
  const next = crypto.randomUUID();
  await storeLocked(db,DB,{id, body:"new password",proof:master},copy,next);
  await assert.rejects(openLocked(db,{rev:next,postProof: await digest(master + ":" + id)},req));
  await openLocked(db,{rev:next,proof:master},req);
  sql.close();
});
