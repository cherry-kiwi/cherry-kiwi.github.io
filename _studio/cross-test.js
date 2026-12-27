import { spawn } from "node:child_process";
import { chromium } from "playwright-core";
import { once } from "node:events";
import assert from "node:assert/strict";
const child = spawn(process.execPath, ["_studio/preview.js"], {
  windowsHide: true,
  stdio: ["ignore", "pipe", "inherit"],
});
let edge, chrome;
try {
  let log = "";
  for await (const buf of child.stdout) {
    log += buf.toString();
    if (log.includes("#local=")) break;
  }
  const url = log.match(/http:\/\/127[^\s]+/)?.[0];
  assert(url);
  edge = await chromium.launch({ channel: "msedge" });
  chrome = await chromium.launch({ channel: "chrome" });
  const e = await edge.newPage({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    }),
    v = await chrome.newPage();
  e.setDefaultTimeout(60000);
  e.on("dialog", async (d) => {
    console.log(d.message());
    await d.accept();
  });
  e.on("pageerror", (e) => console.log(e.message));
  const click = (a) =>
    e
      .locator('[data-act="' + a + '"]')
      .first()
      .tap();
  await e.goto(url);
  await click("new");
  await click("start:한줄평");
  await e.locator(".preferences summary").first().click();
  await e.locator("[data-key=work]").fill("테스트 영화");
  await e.locator("[data-key=line]").fill("달빛이 선명하다");
  await click("star:4");
  await click("preview");
  await click("close");
  await click("publish");
  await click("confirm");
  await e.waitForSelector("#fresh");
  const link = new URL(await e.getAttribute("#fresh", "href"), url).href;
  await e.goto(link);
  await e.reload();
  await v.goto(link);
  await v.waitForSelector("#info strong");
  await e.waitForSelector("#info strong");
  assert.equal(await v.innerText("#info"), await e.innerText("#info"));
  assert.match(await v.innerText("#info"), /달빛이 선명하다/);
  assert.equal(await v.locator("#quick button").count(), 0);
  assert.equal(await e.locator("#quick button").count(), 7);
  console.log("PASS Edge mobile publish, reload and Chrome public view");
  await e.locator('#quick [data-act^="delete:"]').tap();
  await e.waitForSelector("#fresh");
  await v.reload();
  assert.equal(await v.locator("#info").count(), 0);
  await e.goto(new URL("/admin/", url).href);
  await e.locator(".more summary").tap();
  await click("trash");
  await e.locator('[data-act^="resume:"]').tap();
  await click("publish");
  await click("confirm");
  await e.waitForSelector("#fresh");
  await v.goto(link);
  await v.waitForSelector("#info strong");
  assert.match(await v.innerText("#info"), /달빛이 선명하다/);
  console.log("PASS local delete, restore same URL");
} finally {
  child.kill();
  await edge?.close();
  await chrome?.close();
}
