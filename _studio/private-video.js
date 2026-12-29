import { digest } from "./draft-codec.js";

// The opaque URL is issued after unlocking. Never accept the post ID alone.
export async function serveClip(request, env, base) {
  const url = new URL(request.url);
  const id = url.pathname.slice("/locked/video/".length);
  const ticket = url.searchParams.get("ticket");
  const valid = (s) => /^[a-f0-9-]{36}$/.test(s);
  const deny = () => new Response(null, { status: 403, headers: base });
  if (!["GET", "HEAD"].includes(request.method) ||
      request.headers.get("Origin") !== env.SITE || !valid(id) || !valid(ticket)) return deny();
  const row = await env.DB.prepare(
    "SELECT p.id FROM locked_sessions s JOIN locked_posts p ON p.rev=s.rev WHERE s.token=? AND s.expires>?"
  ).bind("media:" + await digest(ticket), Date.now()).first();
  if (!row) return deny();
  const meta = await env.PRIVATE_MEDIA.get(id, "json");
  if (!meta || meta.post !== row.id) return deny();
  const { size, chunk } = meta;
  const range = request.headers.get("Range");
  let start = 0, end = size - 1;
  const invalid = () => new Response(null, { status: 416, headers: { ...base, "Content-Range": "bytes */" + size } });
  if (range) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!m || !(m[1] || m[2])) return invalid();
    start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    if (m[1] && m[2]) end = Math.min(end, Number(m[2]));
    if (start > end) return invalid();
  }
  const headers = {
    ...base, "Cache-Control": "private, no-store", "Content-Type": "video/mp4",
    "X-Content-Type-Options": "nosniff", "Accept-Ranges": "bytes",
    "Content-Length": String(end - start + 1),
  };
  if (range) headers["Content-Range"] = "bytes " + start + "-" + end + "/" + size;
  let cursor = start;
  const body = request.method === "HEAD" ? null : new ReadableStream({
    async pull(controller) {
      const index = Math.floor(cursor / chunk);
      const bytes = await env.PRIVATE_MEDIA.get(id + ":" + index, "arrayBuffer");
      if (!bytes || bytes.byteLength !== Math.min(chunk, size - index * chunk))
        throw Error("Video part unavailable");
      const length = Math.min(end - cursor + 1, bytes.byteLength - cursor % chunk);
      controller.enqueue(new Uint8Array(bytes, cursor % chunk, length));
      cursor += length;
      if (cursor > end) controller.close();
    },
  });
  return new Response(body, { status: range ? 206 : 200, headers });
}
