import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import worker from "./worker.js";

test("rolling owner sessions rotate credentials once and respect logout", async (t) => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync(new URL("./schema.sql", import.meta.url), "utf8"));
  t.after(() => db.close());
  const env = {
    SITE: "https://blog.example.org", REPO: "owner/blog", OWNER_ID: "1",
    CLIENT_ID: "mock", CLIENT_SECRET: "mock-only",
    DB: { prepare: sql => ({ bind: (...args) => ({
      first: () => db.prepare(sql).get(...args),
      run: () => db.prepare(sql).run(...args),
    }) }) },
  };
  let now = Date.now(), cookie = "", count = 0, mode = "normal";
  t.mock.method(Date, "now", () => now);
  const api = path => worker.fetch(new Request("https://api.example.org/" + path, {
    method: "POST", headers: { Origin: env.SITE, Cookie: cookie, "Content-Type": "application/json" },
    body: JSON.stringify(path === "exchange" ? { code: "test", verifier: "test" } : {}),
  }), env);
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (url.endsWith("/access_token")) {
      const params = new URLSearchParams(init.body);
      if (params.has("grant_type")) {
        assert.equal(params.get("grant_type"), "refresh_token");
        assert.equal(params.get("refresh_token"), "refresh-" + count);
        assert.equal(params.get("client_secret"), env.CLIENT_SECRET);
        if (mode === "limited") return new Response("", { status: 429 });
        if (mode === "bad") return Response.json({ error: "bad_refresh_token" });
        if (mode === "logout") await api("logout");
        count++;
      }
      return Response.json({ access_token: "secret-" + count, expires_in: 28800,
        refresh_token: "refresh-" + count, refresh_token_expires_in: 15897600 });
    }
    assert.equal(init.headers.Authorization, "Bearer secret-" + count);
    return Response.json(url.endsWith("/user") ? { id: 1 } : { permissions: { push: true } });
  });
  const hour = 3600000;
  async function signIn() {
    const login = await api("exchange");
    assert.equal(login.status, 200);
    cookie = login.headers.get("set-cookie").split(";")[0];
    assert.match(login.headers.get("set-cookie"), /Secure; HttpOnly; SameSite=None; Partitioned/);
    assert.doesNotMatch(await login.text(), /secret-|refresh-/);
  }
  await signIn();
  now += 7 * hour;
  assert.equal((await api("session")).status, 200);
  assert.equal(count, 0);
  now += 2 * hour;
  const tabs = await Promise.all([api("session"), api("session")]);
  for (const r of tabs) {
    assert.equal(r.status, 200);
    assert.doesNotMatch(await r.text(), /secret-|refresh-/);
  }
  assert.equal(count, 1);
  now += 48 * hour;
  mode = "limited";
  assert.equal((await api("session")).status, 429);
  mode = "normal";
  const renewed = await api("session");
  assert.match(renewed.headers.get("set-cookie"), /Max-Age=34560000/);
  assert.equal((await renewed.json()).expires, now + 400 * 24 * hour);
  assert.equal(count, 2);
  mode = "logout";
  now += 9 * hour;
  assert.equal((await api("session")).status, 401);
  assert.equal(db.prepare("SELECT count(*) n FROM sessions").get().n, 0);
  await signIn();
  mode = "bad";
  now += 9 * hour;
  assert.equal((await api("session")).status, 401);
  assert.equal((await api("session")).status, 401);
});
