function resolveMountTarget(container, containerId, fallbackToBody, doc) {
  let target = container ?? (containerId ? doc.getElementById(containerId) : null);
  if (!target && fallbackToBody) {
    target = doc.body ?? null;
  }
  return target;
}

export function insertBeforeAnchor(
  container,
  node,
  anchorId = null,
  doc = document,
  fallbackAnchorIds = [],
) {
  if (!container || !node) return;
  const candidateIds = anchorId ? [anchorId, ...fallbackAnchorIds] : fallbackAnchorIds;
  for (const id of candidateIds) {
    const anchor = id ? doc.getElementById(id) : null;
    if (anchor && anchor.parentNode === container && typeof container.insertBefore === 'function') {
      container.insertBefore(node, anchor);
      return;
    }
  }
  container.append(node);
}

export function mountTemplateRoot({
  container = null,
  containerId = null,
  fallbackToBody = false,
  existingId = null,
  existingSelector = null,
  html,
  anchorId = null,
  fallbackAnchorIds = [],
  doc = document,
}) {
  const target = resolveMountTarget(container, containerId, fallbackToBody, doc);
  if (!target) return null;

  let root =
    (existingId ? doc.getElementById(existingId) : null) ??
    (existingSelector ? (target.querySelector?.(existingSelector) ?? null) : null);
  if (!root) {
    const tpl = doc.createElement('template');
    tpl.innerHTML = html;
    root = tpl.content.firstElementChild ?? null;
    if (root) {
      insertBeforeAnchor(target, root, anchorId, doc, fallbackAnchorIds);
    }
  }
  return root;
}

export function mountTemplateNodes({
  container = null,
  containerId = 'app',
  fallbackToBody = true,
  existingId = null,
  html,
  anchorId = 'webgl-notice',
  doc = document,
}) {
  const target = resolveMountTarget(container, containerId, fallbackToBody, doc);
  if (!target) return null;

  let root = existingId ? doc.getElementById(existingId) : null;
  if (!root) {
    const tpl = doc.createElement('template');
    tpl.innerHTML = html;
    const nodes = tpl.content.children
      ? Array.from(tpl.content.children)
      : [tpl.content.firstElementChild].filter(Boolean);
    for (const node of nodes) {
      insertBeforeAnchor(target, node, anchorId, doc);
    }
    root = nodes[0] ?? (existingId ? doc.getElementById(existingId) : null);
  }
  return root;
}
