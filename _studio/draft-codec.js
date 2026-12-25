export async function digest(text) {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return Array.from(new Uint8Array(bytes), (n) =>
    n.toString(16).padStart(2, "0"),
  ).join("");
}
async function parallel(values, fn) {
  const out = [];
  let next = 0;
  async function run() {
    while (next < values.length) {
      const i = next++;
      out[i] = await fn(values[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, values.length) }, run));
  return out;
}
export async function uploadDraft(call, d, progress = () => {}) {
  const { files = {}, cloudRev, unsynced, ...rest } = d;
  const id = d.id,
    rev = cloudRev || null;
  // Place large immutable images first so changes to text don't resend them.
  const json = JSON.stringify({ files, ...rest });
  if (json.length > 30000000)
    throw Error("초안이 너무 큽니다. 이미지 수를 줄여 주세요.");
  const chunks = [];
  for (let i = 0; i < json.length;) {
    let end = Math.min(i + 400000, json.length);
    if (/[\uD800-\uDBFF]/.test(json[end - 1])) end--;
    chunks.push(json.slice(i, end));
    i = end;
  }
  const parts = await parallel(chunks, digest);
  const { present } = await call("/drafts/prepare", { id, rev, parts });
  const missing = [...new Set(parts.filter((p) => !present.includes(p)))];
  let count = 0;
  await parallel(missing, async (part) => {
    await call("/drafts/upload", {
      id,
      part,
      data: chunks[parts.indexOf(part)],
    });
    progress(++count, missing.length);
  });
  const next = crypto.randomUUID();
  const result = await call("/drafts/save", {
    id,
    rev,
    next,
    parts,
    title: String(d.title || d.work || d.type || "제목 없음"),
  });
  if (result.rev !== next) throw Error("동기화 확인에 실패했습니다.");
  return next;
}
export async function downloadDraft(call, id) {
  const { rev, parts } = await call("/drafts/read", { id });
  const data = await parallel(parts, async (part) => {
    const r = await call("/drafts/part", { id, rev, part });
    if ((await digest(r.data)) !== part)
      throw Error("초안 데이터가 일치하지 않습니다. 다시 불러오세요.");
    return r.data;
  });
  const draft = JSON.parse(data.join(""));
  if (draft.id !== id || draft.trash) throw Error("잘못된 초안입니다.");
  return { ...draft, cloudRev: rev, unsynced: false };
}
