// The Reader's feed tree: pure functions over folders and feeds, addressed by paths (indexes from
// the top). Every change returns a new tree.
import type { FeedNode } from "../ipc";

export type Path = number[];
export type Row = { path: Path; node: FeedNode; depth: number; key: string };

/** A folder's key, for remembering it's collapsed: its names from the top. */
const folderKey = (names: string[]) => `folder:${names.join("/")}`;

/** The keys of the folders holding the node at `path`, outermost first: to unfold them, so it shows. */
export function folderKeysTo(tree: FeedNode[], path: Path): string[] {
  const keys: string[] = [];
  const names: string[] = [];
  for (let d = 1; d < path.length; d++) {
    const n = nodeAt(tree, path.slice(0, d));
    if (n?.kind !== "folder") break;
    names.push(n.name);
    keys.push(folderKey(names));
  }
  return keys;
}

/** The rows shown, top to bottom: folders and feeds, without the insides of collapsed folders. */
export function rows(tree: FeedNode[], collapsed: Set<string>): Row[] {
  const out: Row[] = [];
  const walk = (nodes: FeedNode[], path: Path, names: string[]) =>
    nodes.forEach((node, i) => {
      const at = [...path, i];
      if (node.kind === "feed") return out.push({ path: at, node, depth: path.length, key: `feed:${node.url}` });
      const key = folderKey([...names, node.name]);
      out.push({ path: at, node, depth: path.length, key });
      if (!collapsed.has(key)) walk(node.children, at, [...names, node.name]);
    });
  walk(tree, [], []);
  return out;
}

export function nodeAt(tree: FeedNode[], path: Path): FeedNode | null {
  let nodes = tree;
  let node: FeedNode | null = null;
  for (const i of path) {
    node = nodes[i] ?? null;
    if (!node) return null;
    nodes = node.kind === "folder" ? node.children : [];
  }
  return node;
}

/** Every feed's URL in `nodes` and below. */
export function feedUrls(nodes: FeedNode[]): string[] {
  return nodes.flatMap((n) => (n.kind === "feed" ? [n.url] : feedUrls(n.children)));
}

/** Each feed's title, by URL. */
export function feedTitles(tree: FeedNode[]): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (nodes: FeedNode[]) => nodes.forEach((n) => (n.kind === "feed" ? out.set(n.url, n.title) : walk(n.children)));
  walk(tree);
  return out;
}

/** The folder that things added at `path` go into: the folder itself, a feed's folder, or the top ([]). */
export function folderFor(tree: FeedNode[], path: Path | null): Path {
  if (!path) return [];
  return nodeAt(tree, path)?.kind === "folder" ? path : path.slice(0, -1);
}

/** The children of the folder at `path` ([] for the top), in a copy of the tree that can be changed. */
function childrenOf(tree: FeedNode[], path: Path): FeedNode[] {
  const node = path.length ? nodeAt(tree, path) : null;
  if (path.length && node?.kind !== "folder") throw new Error("not a folder");
  return node?.kind === "folder" ? node.children : tree;
}

/** `node` added at the end of the folder at `folder` ([] for the top). */
export function insert(tree: FeedNode[], folder: Path, node: FeedNode): FeedNode[] {
  const copy = structuredClone(tree);
  childrenOf(copy, folder).push(node);
  return copy;
}

/** The tree without the node at `path`. */
export function remove(tree: FeedNode[], path: Path): FeedNode[] {
  const copy = structuredClone(tree);
  childrenOf(copy, path.slice(0, -1)).splice(path[path.length - 1], 1);
  return copy;
}

/** The node at `path` renamed (a folder's name, or a feed's title). */
export function rename(tree: FeedNode[], path: Path, name: string): FeedNode[] {
  const copy = structuredClone(tree);
  const node = nodeAt(copy, path);
  if (node?.kind === "folder") node.name = name;
  else if (node) node.title = name;
  return copy;
}

/** The node at `from` moved to the end of the folder at `to` ([] for the top); unchanged if that's inside itself. */
export function move(tree: FeedNode[], from: Path, to: Path): FeedNode[] {
  if (to.length >= from.length && from.every((x, i) => to[i] === x)) return tree;
  const copy = structuredClone(tree);
  // The target is held by reference, so taking the node out first doesn't lose it.
  const target = childrenOf(copy, to);
  const [node] = childrenOf(copy, from.slice(0, -1)).splice(from[from.length - 1], 1);
  target.push(node);
  return copy;
}

/** How ⇧J ⇧K ⇧H ⇧L move a feed or folder, as in an outline: down or up past a neighbour (out of
 * its folder at the ends), into the folder just above it, or out of its folder. */
export type Shift = "down" | "up" | "in" | "out";

/** The tree with the node at `path` shifted, and where it is now; null if it can't go that way. */
export function shift(tree: FeedNode[], path: Path, how: Shift): { tree: FeedNode[]; path: Path } | null {
  const copy = structuredClone(tree);
  const parent = path.slice(0, -1);
  const i = path[path.length - 1];
  const siblings = childrenOf(copy, parent);
  const node = siblings[i];
  // The folder holding this one, and where this one is in it: the way out.
  const outer = parent.length ? childrenOf(copy, parent.slice(0, -1)) : null;
  const p = parent[parent.length - 1];
  let dest: FeedNode[];
  let at: number;
  if (how === "up" && i > 0) [dest, at] = [siblings, i - 1];
  else if (how === "down" && i < siblings.length - 1) [dest, at] = [siblings, i + 1];
  else if (how === "in") {
    const above = siblings[i - 1];
    if (above?.kind !== "folder") return null;
    [dest, at] = [above.children, above.children.length];
  } else if (outer) [dest, at] = [outer, how === "up" ? p : p + 1];
  else return null;
  // Arrays are held by reference, so taking the node out first leaves `dest` and `at` right.
  siblings.splice(i, 1);
  dest.splice(at, 0, node);
  return { tree: copy, path: pathOf(copy, node)! };
}

function pathOf(nodes: FeedNode[], target: FeedNode): Path | null {
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (n === target) return [i];
    const inner = n.kind === "folder" ? pathOf(n.children, target) : null;
    if (inner) return [i, ...inner];
  }
  return null;
}

/** Imported feeds and folders added at the end, leaving out feeds already in the tree and folders left empty. */
export function mergeImport(tree: FeedNode[], imported: FeedNode[]): FeedNode[] {
  const have = new Set(feedUrls(tree));
  const keep = (nodes: FeedNode[]): FeedNode[] =>
    nodes.flatMap((n): FeedNode[] => {
      if (n.kind === "feed") {
        if (have.has(n.url)) return [];
        have.add(n.url);
        return [n];
      }
      const children = keep(n.children);
      return children.length ? [{ ...n, children }] : [];
    });
  return [...tree, ...keep(imported)];
}

/** Whether a title has every word of a search in it, in any order, ignoring case and accents. */
export function matches(title: string, query: string): boolean {
  const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  const t = plain(title);
  return plain(query).split(/\s+/).filter(Boolean).every((w) => t.includes(w));
}
