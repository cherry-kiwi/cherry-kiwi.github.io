// From the repo root, after build.js. SQLite, GitHub and site responses are local.
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { chromium } from "playwright-core";
import worker from "./worker.js";
import {applyEdits,writeEdit} from "./live.js";

const root = path.resolve("_site");
const c = JSON.parse(fs.readFileSync("_site/catalog.json","utf8"));
const db = new DatabaseSync(":memory:");
for (const name of ["schema","live"]) db.exec(fs.readFileSync("_studio/"+name+".sql","utf8"));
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
const delta = await get("/live");
assert.equal(delta.posts.length,1);
assert.equal(delta.assets[d.cover],firstHead);
assert.equal((await get("/live/head")).head,head);
assert.ok(!JSON.stringify(delta).includes("private draft"));
assert.equal(applyEdits({...c, head:"unrelated"},delta).size,0);
await assert.rejects(writeEdit(env,c.head,head,{meta:{lockRev:"private"}},{}));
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
  await p.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.href === "https://raw.githubusercontent.com/cherry-kiwi/cherry-kiwi.github.io/"+firstHead+d.cover)
      return route.fulfill({contentType:"image/png",body:Buffer.from(png,"base64")});
    if (url.origin !== env.SITE) return route.abort();
    if (url.pathname === "/sync/live") return route.fulfill({json:delta});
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
  assert.deepEqual(errors,[]);
  console.log("Visitor post, folds, breadcrumb and category list passed");
} finally {await browser.close();}
