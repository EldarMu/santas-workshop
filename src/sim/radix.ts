/**
 * Compressed Radix Tree (RadixAttention-style) for block-aligned KV prefix caching.
 * Ported directly from `game/radix.py`.
 */

export interface RadixNode {
  e: number[];
  p: number[];
  c: Record<string, RadixNode>;
}

export interface PageLike {
  id: number;
  prefix: string | null;
}

export function radixRoot(): RadixNode {
  return { e: [], p: [], c: {} };
}

export function prefixTokens(prefixKey: string | null | undefined): number[] {
  if (!prefixKey || !prefixKey.includes('|')) return [];
  const tail = prefixKey.slice(prefixKey.lastIndexOf('|') + 1);
  if (!tail) return [];
  return tail.split(',').filter((t) => t !== '').map((t) => Number.parseInt(t, 10));
}

export function radixInsert(root: RadixNode, tokens: readonly number[], pageId: number): void {
  if (tokens.length === 0) return;
  let node = root;
  let rem = tokens.slice();
  while (rem.length > 0) {
    const k = String(rem[0]);
    const child = node.c[k];
    if (!child) {
      node.c[k] = { e: rem, p: [pageId], c: {} };
      return;
    }
    const edge = child.e;
    let lcp = 0;
    const limit = Math.min(edge.length, rem.length);
    while (lcp < limit && edge[lcp] === rem[lcp]) {
      lcp++;
    }
    if (lcp === edge.length) {
      node = child;
      rem = rem.slice(lcp);
      continue;
    }
    const mid: RadixNode = { e: edge.slice(0, lcp), p: [], c: {} };
    child.e = edge.slice(lcp);
    mid.c[String(child.e[0])] = child;
    node.c[k] = mid;
    const tail = rem.slice(lcp);
    if (tail.length > 0) {
      mid.c[String(tail[0])] = { e: tail, p: [pageId], c: {} };
    } else {
      mid.p.push(pageId);
    }
    return;
  }
  if (!node.p.includes(pageId)) {
    node.p.push(pageId);
  }
}

export function radixRemove(root: RadixNode, tokens: readonly number[], pageId: number): void {
  if (tokens.length === 0) return;
  let node = root;
  let rem = tokens.slice();
  const stack: Array<[RadixNode, string, RadixNode]> = [];
  while (rem.length > 0) {
    const k = String(rem[0]);
    const child = node.c[k];
    if (!child) return;
    const edge = child.e;
    if (rem.length < edge.length) return;
    for (let i = 0; i < edge.length; i++) {
      if (rem[i] !== edge[i]) return;
    }
    stack.push([node, k, child]);
    node = child;
    rem = rem.slice(edge.length);
  }
  const idx = node.p.indexOf(pageId);
  if (idx !== -1) node.p.splice(idx, 1);

  while (stack.length > 0) {
    const [parent, key, cur] = stack.pop()!;
    const childKeys = Object.keys(cur.c);
    if (cur.p.length === 0 && childKeys.length === 0) {
      delete parent.c[key];
    } else if (cur.p.length === 0 && childKeys.length === 1) {
      const onlyChild = cur.c[childKeys[0]];
      onlyChild.e = cur.e.concat(onlyChild.e);
      parent.c[key] = onlyChild;
      break;
    } else {
      break;
    }
  }
}

export function radixLookupBlocks(
  root: RadixNode,
  context: readonly number[],
  blockSize: number,
  pages: readonly PageLike[],
  scopePrefix = '',
): number[] {
  const maxEnd = blockSize * Math.floor((context.length - 1) / blockSize);
  if (maxEnd < blockSize) return [];
  const hits: number[] = [];
  let node = root;
  let pos = 0;
  let nextBlock = blockSize;
  while (pos < maxEnd) {
    const child = node.c[String(context[pos])];
    if (!child) break;
    const edge = child.e;
    const elen = edge.length;
    if (pos + elen > maxEnd) break;
    let match = true;
    for (let i = 0; i < elen; i++) {
      if (context[pos + i] !== edge[i]) {
        match = false;
        break;
      }
    }
    if (!match) break;
    pos += elen;
    node = child;
    if (pos > nextBlock) break;
    if (pos === nextBlock) {
      let pid: number | null = null;
      for (const i of node.p) {
        if (i >= 0 && i < pages.length && pages[i].prefix && (!scopePrefix || pages[i].prefix!.startsWith(scopePrefix))) {
          pid = i;
          break;
        }
      }
      if (pid === null) break;
      hits.push(pid);
      nextBlock += blockSize;
    }
  }
  return hits;
}

export function radixLeafPages(root: RadixNode): Set<number> {
  const leaves = new Set<number>();
  const stack: RadixNode[] = Object.values(root.c);
  while (stack.length > 0) {
    const node = stack.pop()!;
    const children = Object.values(node.c);
    if (children.length === 0) {
      for (const pid of node.p) leaves.add(pid);
    } else {
      for (const ch of children) stack.push(ch);
    }
  }
  return leaves;
}

export function radixRebuild(pages: readonly PageLike[]): RadixNode {
  const root = radixRoot();
  for (const p of pages) {
    if (p.prefix) {
      const toks = prefixTokens(p.prefix);
      if (toks.length > 0) radixInsert(root, toks, p.id);
    }
  }
  return root;
}
