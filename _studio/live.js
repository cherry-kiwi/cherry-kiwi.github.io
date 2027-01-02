// The same delta feeds both the browser and the next server-side write.
export function applyEdits(catalog, delta) {
  const changed = new Set();
  if (!delta?.posts?.length || delta.base !== catalog.head) return changed;
  const byPath = new Map(catalog.posts.map(p => [p.path, p]));
  for (const item of delta.posts) {
    const p = byPath.get(item.path);
    if (p ? p.url !== item.url || !!p.meta.lockRev !== !!item.meta.lockRev
          : !/^\/record\/[a-f0-9-]{36}\/$/.test(item.url) ||
            item.url !== "/record/" + item.meta.id_archive + "/" ||
            catalog.posts.some(other => other.url === item.url))
      throw Error("게시글 원본을 확인할 수 없습니다.");
  }
  for (const item of delta.posts) {
    if (byPath.has(item.path)) Object.assign(byPath.get(item.path), item);
    else catalog.posts.unshift(item);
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
  if (!post || post.meta.locked) throw Error("비공개 글");
  // Only the same whitelisted metadata as the public Markdown stub may leave
  // the locked store. Never serialize editor input, even for an empty body.
  if (post.meta.lockRev) {
    const {layout,archive_edit,id_archive,updated,title,date,categories,permalink,lockRev} = post.meta;
    if (!id_archive || !date || !categories?.[0] || !permalink || post.body ||
        Object.keys(images).length) throw Error("보호글 공개 정보 오류");
    post = {path:post.path, url:permalink, category:categories[0], date:date.slice(0,10),
      meta:{layout,archive_edit,id_archive,updated,title,date,categories,permalink,lockRev},
      body:"",thumb:""};
    images = {};
  }
  await env.DB.batch([
    env.DB.prepare("DELETE FROM archive_public_edits WHERE base <> ?").bind(base),
    env.DB.prepare("INSERT OR REPLACE INTO archive_public_edits(base,sha,path,record) VALUES(?,?,?,?)")
      .bind(base, sha, post.path, JSON.stringify({post, images})),
  ]);
}
