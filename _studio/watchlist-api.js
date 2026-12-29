import { watchTypes } from "./shared.js";

function fail(message, status = 400) {
  throw Object.assign(Error(message), { status });
}
const conflict = () =>
  fail("다른 기기에서 바뀐 항목이에요. 새로고침한 뒤 다시 확인해 주세요.", 409);
const duplicate = () =>
  fail(
    "같은 종류와 제목의 작품이 목록에 있어요. 감상 완료도 확인해 주세요.",
    409,
  );
const columns = "id,title,type,added,completed,rev";

// Called only after the Worker has checked both the session and the owner.
// Updates use the revision read by this device, including completion changes.
export async function watchlistAPI(db, owner, route, data) {
  if (route === "/watchlist/list") {
    const { results } = await db(
      "SELECT " +
        columns +
        " FROM private_watchlist WHERE owner=? ORDER BY added DESC",
      owner,
    ).all();
    return { items: results };
  }
  const { id, rev, type, title, done } = data || {};
  if (
    route !== "/watchlist/add" &&
    (typeof id !== "string" ||
      !/^[a-f0-9-]{36}$/.test(id) ||
      !Number.isSafeInteger(rev) ||
      rev < 1)
  )
    fail("목록 항목을 확인해 주세요.");
  if (route === "/watchlist/remove") {
    const row = await db(
      "DELETE FROM private_watchlist WHERE owner=? AND id=? AND rev=? RETURNING id",
      owner,
      id,
      rev,
    ).first();
    if (!row) conflict();
    return row;
  }
  const name =
    typeof title === "string"
      ? title.normalize("NFC").trim().replace(/\s+/g, " ")
      : "";
  if (!name || name.length > 180 || /[\0{}]/.test(name))
    fail("작품 제목을 1~180자로 입력해 주세요. 중괄호는 사용할 수 없어요.");
  if (!watchTypes.includes(type)) fail("작품 종류를 선택해 주세요.");
  const now = Date.now();
  if (route === "/watchlist/add") {
    const item = await db(
      "INSERT INTO private_watchlist(owner,id,title,type,added) VALUES(?,?,?,?,?) " +
        "ON CONFLICT(owner,type,title) DO NOTHING RETURNING " +
        columns,
      owner,
      crypto.randomUUID(),
      name,
      type,
      now,
    ).first();
    if (!item) duplicate();
    return { item };
  }
  if (route !== "/watchlist/update" || typeof done !== "boolean")
    fail("변경 내용을 확인해 주세요.");
  const item = await db(
    "UPDATE OR IGNORE private_watchlist SET title=?,type=?,rev=rev+1," +
      "completed=CASE WHEN ? THEN COALESCE(completed,?) ELSE NULL END " +
      "WHERE owner=? AND id=? AND rev=? RETURNING " +
      columns,
    name,
    type,
    Number(done),
    now,
    owner,
    id,
    rev,
  ).first();
  if (!item) {
    const current = await db(
      "SELECT rev FROM private_watchlist WHERE owner=? AND id=?",
      owner,
      id,
    ).first();
    if (current?.rev === rev) duplicate();
    conflict();
  }
  return { item };
}
