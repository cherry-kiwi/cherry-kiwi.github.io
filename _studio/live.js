// An edit can only replace an existing public record in the same Pages build.
export function applyEdits(catalog, delta) {
  const changed = new Set();
  if (!delta?.posts?.length || delta.base !== catalog.head) return changed;
  const byPath = new Map(catalog.posts.map(p => [p.path, p]));
  for (const item of delta.posts) {
    const p = byPath.get(item.path);
    if (!p || p.meta.lockRev || item.meta.lockRev || p.url !== item.url)
      throw Error("게시글 원본을 확인할 수 없습니다.");
  }
  for (const item of delta.posts) {
    Object.assign(byPath.get(item.path), item);
    if (catalog.settings.categoryMap) delete catalog.settings.categoryMap[item.path];
    changed.add(item.path);
  }
  catalog.head = delta.head;
  catalog.images = [...new Set([...catalog.images, ...Object.keys(delta.assets)])];
  catalog.posts.sort((a,b) => Date.parse(b.meta.date || b.date) - Date.parse(a.meta.date || a.date));
  return changed;
}

export async function readEdits(db) {
  const { results } = await db("SELECT base,sha,record FROM archive_public_edits ORDER BY seq").all();
  const latest = results.at(-1);
  const posts = [], assets = {};
  for (const row of results) {
    if (row.base !== latest.base) continue;
    const { post, images } = JSON.parse(row.record);
    posts.push(post);
    Object.assign(assets, images);
  }
  return {base: latest?.base, head: latest?.sha, posts, assets};
}

export async function writeEdit(env, base, sha, post, images) {
  if (!post || post.meta.lockRev || post.meta.locked) throw Error("비공개 글");
  await env.DB.batch([
    env.DB.prepare("DELETE FROM archive_public_edits WHERE base <> ?").bind(base),
    env.DB.prepare("INSERT OR REPLACE INTO archive_public_edits(base,sha,path,record) VALUES(?,?,?,?)")
      .bind(base, sha, post.path, JSON.stringify({post, images})),
  ]);
}
