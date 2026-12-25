import { digest } from "./draft-codec.js";
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hash = /^[0-9a-f]{64}$/;
function error(message, status = 400) {
  throw Object.assign(Error(message), { status });
}
function valid(ok) {
  if (!ok) error("초안 요청 형식을 확인하세요.");
}
function conflict() {
  error(
    "다른 기기에서 변경하거나 삭제한 초안입니다. 이 기기 사본을 보관했습니다. 목록에서 최신 버전을 확인하세요.",
    409,
  );
}
export async function removeDraft(db, owner, id, rev) {
  valid(uuid.test(id) && uuid.test(rev));
  return !!(await db(
    "DELETE FROM private_drafts WHERE owner=? AND id=? AND rev=? RETURNING id",
    owner,
    id,
    rev,
  ).first());
}
export async function draftAPI(db, owner, route, d) {
  const { id, rev, part } = d;
  if (route === "/drafts/list")
    return {
      items: (
        await db(
          "SELECT id,title,saved,rev FROM private_drafts WHERE owner=? ORDER BY saved DESC",
          owner,
        ).all()
      ).results,
    };
  valid(uuid.test(id));
  if (route === "/drafts/remove") {
    if (!(await removeDraft(db, owner, id, rev))) conflict();
    return { removed: true };
  }
  if (route === "/drafts/read") {
    const row = await db(
      "SELECT rev,parts FROM private_drafts WHERE owner=? AND id=?",
      owner,
      id,
    ).first();
    if (!row) error("삭제되었거나 발행된 초안입니다.", 404);
    return { rev: row.rev, parts: JSON.parse(row.parts) };
  }
  if (route === "/drafts/part") {
    valid(hash.test(part));
    const row = await db(
      "SELECT p.data FROM draft_parts p JOIN private_drafts d ON p.id=d.id AND p.owner=d.owner WHERE p.owner=? AND p.id=? AND p.digest=? AND d.rev=? AND p.digest IN (SELECT value FROM json_each(d.parts))",
      owner,
      id,
      part,
      rev,
    ).first();
    if (!row) conflict();
    return row;
  }
  if (route === "/drafts/upload") {
    valid(
      hash.test(part) &&
        typeof d.data === "string" &&
        d.data.length <= 400000 &&
        (await digest(d.data)) === part,
    );
    await db(
      "INSERT INTO draft_parts(owner,id,digest,data,touched) VALUES(?,?,?,?,?) ON CONFLICT(owner,id,digest) DO UPDATE SET touched=excluded.touched",
      owner,
      id,
      part,
      d.data,
      Date.now(),
    ).run();
    return { ok: true };
  }
  valid(
    Array.isArray(d.parts) &&
      d.parts.length > 0 &&
      d.parts.length <= 80 &&
      d.parts.every((x) => hash.test(x)),
  );
  const manifest = JSON.stringify(d.parts);
  if (route === "/drafts/prepare") {
    const existing = await db(
      "SELECT rev FROM private_drafts WHERE owner=? AND id=?",
      owner,
      id,
    ).first();
    if ((existing?.rev || null) !== rev) conflict();
    await db(
      "DELETE FROM draft_parts WHERE owner=? AND touched<? AND NOT EXISTS (SELECT 1 FROM private_drafts AS d,json_each(d.parts) AS j WHERE d.owner=draft_parts.owner AND d.id=draft_parts.id AND j.value=draft_parts.digest)",
      owner,
      Date.now() - 86400000,
    ).run();
    const present = await db(
      "SELECT digest FROM draft_parts WHERE owner=? AND id=? AND digest IN (SELECT value FROM json_each(?))",
      owner,
      id,
      manifest,
    ).all();
    return { present: present.results.map((p) => p.digest) };
  }
  valid(
    route === "/drafts/save" &&
      typeof d.title === "string" &&
      uuid.test(d.next) &&
      (rev === null || uuid.test(rev)),
  );
  // A single conditional statement publishes the pointer only when every part exists.
  const complete =
    " NOT EXISTS (SELECT value FROM json_each(?) EXCEPT SELECT digest FROM draft_parts WHERE owner=? AND id=?)";
  const args = [d.next, Date.now(), d.title.slice(0, 220), manifest];
  const result =
    rev === null
      ? await db(
          "INSERT INTO private_drafts (owner,id,rev,saved,title,parts) SELECT ?,?,?,?,?,? WHERE " +
            complete +
            " ON CONFLICT(owner,id) DO NOTHING RETURNING rev",
          owner,
          id,
          ...args,
          manifest,
          owner,
          id,
        ).first()
      : await db(
          "UPDATE private_drafts SET rev=?,saved=?,title=?,parts=? WHERE owner=? AND id=? AND rev=? AND " +
            complete +
            " RETURNING rev",
          ...args,
          owner,
          id,
          rev,
          manifest,
          owner,
          id,
        ).first();
  if (!result) conflict();
  return result;
}
