import { digest } from "./draft-codec.js";
function fail(message, status = 400) {
  throw Object.assign(Error(message), { status });
}
export async function openLocked(db, d, request, admin = false) {
  const now = Date.now();
  if (typeof d.rev !== "string" || d.rev.length !== 36)
    fail("보호글 주소를 확인하세요.");
  const row = await db(
    "SELECT id,verifier,pieces FROM locked_posts WHERE rev=?",
    d.rev,
  ).first();
  if (!row) fail("보호글이 변경되었어요. 새로고침해 주세요.", 404);
  if (!admin) {
    const bucket = await digest(
      d.rev + ":" + (request.headers.get("CF-Connecting-IP") || "visitor"),
    );
    await db("DELETE FROM locked_attempts WHERE expires<=?", now).run();
    const allowed = await db(
      "INSERT INTO locked_attempts VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET attempts=attempts+1 WHERE attempts<8 RETURNING attempts",
      bucket,
      now + 300000,
    ).first();
    if (!allowed)
      fail("입력 횟수를 초과했어요. 5분 뒤 다시 시도해 주세요.", 429);
    const proof = row.verifier.startsWith("default:") ? d.postProof : d.proof;
    if (
      typeof proof !== "string" || !/^[a-f0-9]{64}$/.test(proof) ||
      (await digest(proof)) !== row.verifier.replace(/^default:/, "")
    )
      fail("비밀번호가 맞지 않아요.");
    await db("DELETE FROM locked_attempts WHERE bucket=?", bucket).run();
  }
  const token = crypto.randomUUID();
  await db("DELETE FROM locked_sessions WHERE expires<=?", now).run();
  await db(
    "INSERT INTO locked_sessions VALUES(?,?,?)",
    token,
    d.rev,
    now + 300000,
  ).run();
  // Media grants are deliberately separate from the body token.
  const media = crypto.randomUUID();
  await db(
    "INSERT INTO locked_sessions VALUES(?,?,?)",
    "media:" + await digest(media), d.rev, now + 2 * 3600000,
  ).run();
  return { token, pieces: row.pieces, media };
}
export async function lockedPart(db, d) {
  if (!Number.isSafeInteger(d.seq) || typeof d.token !== "string" || !/^[a-f0-9-]{36}$/.test(d.token))
    fail("잘못된 요청입니다.");
  const result = await db(
    "SELECT c.data FROM locked_content c JOIN locked_sessions s ON s.rev=c.rev WHERE s.token=? AND s.expires>? AND c.seq=?",
    d.token,
    Date.now(),
    d.seq,
  ).first();
  if (!result) fail("보호글을 다시 열어 주세요.", 404);
  return result;
}
export async function storeLocked(db, DB, d, previous, rev, defaultKey) {
  let verifier;
  if (d.proof) {
    if (!/^[a-f0-9]{64}$/.test(d.proof)) fail("비밀번호를 확인하세요.");
    verifier = await digest(d.proof);
  } else if (previous)
    verifier = (
      await db(
        "SELECT verifier FROM locked_posts WHERE rev=? AND id=?",
        previous,
        d.id,
      ).first()
    )?.verifier;
  if (!previous && !d.proof && /^[a-f0-9]{64}$/.test(defaultKey))
    verifier = "default:" + await digest(await digest(defaultKey + ":" + d.id));
  if (!verifier) fail("보호글 비밀번호를 설정하세요.");
  const payload = JSON.stringify({
    body: d.body,
    files: d.files,
    cover: d.cover,
    tags: d.tags,
    notes: d.privateFields,
  });
  const chunks = [];
  for (let i = 0; i < payload.length;) {
    let end = Math.min(i + 350000, payload.length);
    if (/[\uD800-\uDBFF]/.test(payload[end - 1])) end--;
    chunks.push(payload.slice(i, end));
    i = end;
  }
  await DB.batch([
    db(
      "INSERT INTO locked_posts VALUES(?,?,?,?)",
      rev,
      d.id,
      verifier,
      chunks.length,
    ),
    ...chunks.map((x, i) =>
      db("INSERT INTO locked_content VALUES(?,?,?)", rev, i, x),
    ),
  ]);
}
