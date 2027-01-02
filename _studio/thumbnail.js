const label = node => node.textContent ?? node.data ?? node.childNodes.map(label).join("");

// Browser DOM and htmlparser2 share childNodes. Keep automatic choices out
// of the saved cover field so edits can change which image comes first.
export function firstImage(root) {
  for (const node of root.childNodes || []) {
    const tag = node.tagName?.toLowerCase();
    if (!tag) continue;
    if (tag === "details" && Array.from(node.childNodes).some(child =>
      child.tagName?.toLowerCase() === "summary" && /스포일러/.test(label(child)))) continue;
    if (tag === "img") {
      let src = (node.getAttribute?.("src") ?? node.attribs?.src ?? "").trim();
      if (src.startsWith("data:image/") && node.dataset?.src?.startsWith("/assets/"))
        src = node.dataset.src;
      if (src && !src.startsWith("#") && (!/^[^/?#]*:/.test(src) || /^https?:\/\//i.test(src)))
        return src;
    }
    const found = firstImage(node);
    if (found) return found;
  }
  return "";
}

export function thumbnail(meta, root) {
  if (meta.lockRev || meta.locked || meta.spoiler) return "";
  return meta.cover || firstImage(root);
}
