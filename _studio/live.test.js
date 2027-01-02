// From the repo root, after build.js. SQLite, GitHub and site responses are local.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import {pbkdf2Sync} from "node:crypto";
import { chromium } from "playwright-core";
import worker from "./worker.js";
import {applyEdits,writeEdit} from "./live.js";

const root = path.resolve("_site");
const c = JSON.parse(fs.readFileSync("_site/catalog.json","utf8"));
const db = new DatabaseSync(":memory:");
db.exec("PRAGMA foreign_keys=ON");
for (const name of ["schema","live","locked"]) db.exec(fs.readFileSync("_studio/"+name+".sql","utf8"));
const token = crypto.randomUUID();
db.prepare("INSERT INTO sessions VALUES(?,?,?)").run(token,"test",Date.now()+600000);
const env = {OWNER_ID:"1", SITE:"http://localhost:4567", REPO:"owner/test", DB:{
  prepare(sql) {
    const stmt = db.prepare(sql);
    const wrap = (...args) => ({
      all:()=>({results:stmt.all(...args)}), first:()=>stmt.get(...args),
      run:()=>stmt.run(...args), bind:wrap,
    });
    return wrap();
  },
  batch: queries => queries.map(q => q.run()),
}};
let head = c.head, commits = 0;
const orig = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (url.endsWith("/user")) return Response.json({id:1});
  if (url.endsWith("/git/ref/heads/main")) return Response.json({object:{sha: head}});
  if (url.startsWith(env.SITE+"/catalog.json")) return Response.json(c);
  assert.ok(url.endsWith("/graphql"));
  const {input} = JSON.parse(init.body).variables;
  assert.equal(input.expectedHeadOid,head);
  assert.equal(input.message.headline,"Taste Archive · live");
  for (const entry of input.fileChanges.additions)
    assert.doesNotMatch(Buffer.from(entry.contents,"base64").toString(), /비공개본문|secret-file|private-tag/);
  head = (++commits).toString().repeat(40);
  return Response.json({data:{createCommitOnBranch:{commit:{oid:head}}}});
};
const get = async route => (await worker.fetch(new Request("https://local.invalid"+route),env)).json();
const save = async d => worker.fetch(new Request("https://local.invalid/commit",{
  method:"POST",headers:{"Content-Type":"application/json",Origin:env.SITE,Authorization:"Bearer "+token},
  body:JSON.stringify({head,action:"save",instant:true,...d}),
}),env);
const sample = c.posts.find(p=>p.category==="영상 › 다큐" && p.meta.id_archive && !p.meta.lockRev);
const d = {path:sample.path,id:sample.meta.id_archive,type:"다큐",date:sample.meta.date,
  title:"즉시 반영 테스트",body:"첫 번째 수정",category:"내생각",files:{},tags:"태그",
  baseBody:"private draft never exposed"};
const file = "assets/images/posts/2027/"+d.id+"/"+crypto.randomUUID()+".png";
d.cover = "/"+file;
const png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
assert.equal((await save({...d,files:{[file]:png}}).then(r=>r.json())).instant,true);
const firstHead = head;
assert.equal((await save({...d,head:c.head})).status,409);
assert.equal((await save({...d,body:"<details><summary>회차</summary>수정된 본문</details>"}).then(r=>r.json())).instant,true);
let delta = await get("/live");
assert.equal(delta.posts.length,1);
assert.equal(delta.assets[d.cover],firstHead);
assert.equal((await get("/live/head")).head,head);
assert.ok(!JSON.stringify(delta).includes("private draft"));
assert.equal(applyEdits({...c, head:"unrelated"},delta).size,0);
await assert.rejects(writeEdit(env,c.head,head,{meta:{lockRev:"private"}},{}));
const fresh = {id:crypto.randomUUID(),title:"새 글 확인",type:"기타",category:"내생각",body:"새 본문"};
assert.equal((await (await save(fresh)).json()).instant,true);
const latest = async id => (await get("/live")).posts.find(p=>p.meta.id_archive===id);
const pub = await latest(fresh.id);
assert.equal((await (await save({...fresh,path:pub.path,body:"발행 직후 수정"})).json()).instant,true);
const secret = {id:crypto.randomUUID(),title:"잠긴 새 글",type:"기타",category:"내생각",
  locked:true,body:"비공개본문",files:{"secret-file.png":png},tags:"private-tag"};
const proof = pbkdf2Sync("test-only","taste-archive:"+secret.id,600000,32,"sha256").toString("hex");
assert.equal((await (await save({...secret,proof})).json()).instant,true);
const first = await latest(secret.id);
assert.equal((await (await save({...secret,path:first.path,body:"비공개본문 수정됨"})).json()).instant,true);
delta = await get("/live");
assert.equal(delta.posts.length,3);
assert.notEqual((await latest(secret.id)).meta.lockRev, first.meta.lockRev);
assert.doesNotMatch(JSON.stringify(delta),/비공개본문|secret-file|private-tag|test-only/);
assert.ok(!JSON.stringify(delta).includes(proof) && !JSON.stringify(delta).includes(png));
assert.equal((await save({...secret,path:first.path,locked:false})).status,400);
const batch = env.DB.batch;
env.DB.batch = async () => { throw Error("simulated unavailable database"); };
const fallback = await (await save(d)).json();
assert.equal(fallback.instant,false);
assert.notEqual((await get("/live/head")).head,fallback.sha);
env.DB.batch = batch;
globalThis.fetch = orig;
console.log("Two consecutive updates, stale write, private data and base revision passed");
const browser = await chromium.launch({channel:"msedge"});
try {
  const p = await browser.newPage({baseURL:env.SITE});
  const errors = [];
  p.on("pageerror",e=>errors.push(e.message));
  p.setDefaultTimeout(7000);
  await p.route("**/*", async route => {
    const url = new URL(route.request().url());
    if (url.href === "https://raw.githubusercontent.com/cherry-kiwi/cherry-kiwi.github.io/"+firstHead+d.cover)
      return route.fulfill({contentType:"image/png",body:Buffer.from(png,"base64")});
    if (url.origin !== env.SITE) return route.abort();
    if (url.pathname === "/sync/live") return route.fulfill({json:delta});
    if (url.pathname.startsWith("/sync/locked/")) {
      const result = await worker.fetch(new Request("https://local.invalid"+url.pathname.slice(5),{
        method:"POST",headers:{Origin:env.SITE,"Content-Type":"application/json"},
        body:route.request().postData(),
      }),env);
      return route.fulfill({status:result.status,json:await result.json()});
    }
    const file = path.resolve(root,"."+decodeURIComponent(url.pathname)+(url.pathname.endsWith("/")?"index.html":""));
    if (!file.startsWith(root+path.sep)||!fs.existsSync(file)) return route.abort();
    if (file.endsWith(".html")) return route.fulfill({contentType:"text/html",
      body:fs.readFileSync(file,"utf8").replace(/data-api="[^"]*"/,'data-api="/sync"')});
    return route.fulfill({path:file});
  });
  await p.goto(sample.url);
  await p.waitForFunction(title=>document.title.startsWith(title),d.title);
  assert.match(await p.locator("#crumb").textContent(),/내생각/);
  assert.match(await p.locator(".prose").textContent(),/수정된 본문/);
  assert.equal(await p.locator(".prose details").count(),1);
  await p.waitForFunction(() => document.querySelector("#info img")?.naturalWidth === 1);
  await p.goto("/?cat="+encodeURIComponent(d.category));
  await p.getByText(d.title,{exact:true}).first().waitFor();
  await p.getByText(fresh.title,{exact:true}).first().click();
  await p.getByText("발행 직후 수정",{exact:true}).waitFor();
  await p.reload();
  await p.getByText("발행 직후 수정",{exact:true}).waitFor();
  await p.goto("/record/?id="+secret.id);
  await p.locator(".lockedForm").waitFor();
  assert.ok(!(await p.content()).includes("비공개본문"));
  await p.locator(".lockedForm input").fill("wrong-value");
  await p.locator(".lockedForm button.active").click();
  await p.getByText("비밀번호가 맞지 않아요.").waitFor();
  assert.ok(!(await p.content()).includes("비공개본문"));
  await p.locator(".lockedForm input").fill("test-only");
  await p.locator(".lockedForm button.active").click();
  await p.getByText("비공개본문 수정됨").waitFor();
  await p.reload();
  await p.locator(".lockedForm").waitFor();
  assert.ok(!(await p.content()).includes("비공개본문"));
  console.log("New post, immediate edit, password rejection, unlock and relock passed");
  assert.deepEqual(errors,[]);
  console.log("Visitor post, folds, breadcrumb and category list passed");
} finally {await browser.close();}
