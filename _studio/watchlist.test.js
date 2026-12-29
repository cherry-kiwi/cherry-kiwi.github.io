import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { watchlistAPI } from "./watchlist-api.js";
function setup(t) {
  const sql = new DatabaseSync(":memory:");
  t.after(() => sql.close());
  const migration = readFileSync(
    new URL("./watchlist.sql", import.meta.url),
    "utf8",
  );
  sql.exec(migration);
  sql.exec(migration);
  function db(query, ...args) {
    const statement = sql.prepare(query);
    return {
      first: () => statement.get(...args),
      all: () => ({ results: statement.all(...args) }),
    };
  }
  return (action, data, owner = "a") =>
    watchlistAPI(db, owner, "/watchlist/" + action, data);
}
test("watchlist keeps completion date through edits, allows re-opening and removal", async (t) => {
  const call = setup(t);
  const { item } = await call("add", { title: "  새  작품  ", type: "영화" });
  assert.equal(item.title, "새 작품");
  assert.equal(item.completed, null);
  const { item: done } = await call("update", { ...item, done: true });
  assert(done.completed >= item.added);
  const { item: edited } = await call("update", {
    ...done,
    title: "작품 2",
    type: "드라마",
    done: true,
  });
  assert.equal(edited.completed, done.completed);
  const { item: next } = await call("update", { ...edited, done: false });
  assert.equal(next.completed, null);
  assert.equal(next.rev, 4);
  assert.deepEqual((await call("list")).items, [next]);
  await call("remove", next);
  assert.deepEqual((await call("list")).items, []);
});
test("owner isolation and stale revisions prevent accidental overwrites", async (t) => {
  const call = setup(t);
  const { item } = await call("add", { title: "봄", type: "영화" });
  assert.equal((await call("list", {}, "b")).items.length, 0);
  await assert.rejects(call("remove", item, "b"), { status: 409 });
  await assert.rejects(call("update", { ...item, done: true }, "b"), {
    status: 409,
  });
  const { item: fresh } = await call("update", { ...item, done: true });
  await assert.rejects(call("update", { ...item, done: false }), {
    status: 409,
  });
  await assert.rejects(call("remove", item), { status: 409 });
  assert.deepEqual((await call("list")).items, [fresh]);
});
test("reject invalid and duplicate entries but allow multiple adaptations", async (t) => {
  const call = setup(t);
  const movie = { title: "ANNA", type: "영화" };
  for (const title of [null, "  ", "\0", "x".repeat(181), "{{bad}}"]) {
    await assert.rejects(call("add", { ...movie, title }), { status: 400 });
  }
  await assert.rejects(call("add", { ...movie, type: "bad" }), { status: 400 });
  await call("add", movie);
  await assert.rejects(call("add", { ...movie, title: " anna " }), {
    status: 409,
  });
  const { item } = await call("add", { ...movie, type: "드라마" });
  await assert.rejects(call("update", { ...item, type: "영화", done: true }), {
    status: 409,
  });
  assert.equal((await call("list")).items.length, 2);
});
