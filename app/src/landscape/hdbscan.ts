// HDBSCAN: finds clusters of any shape and number, and leaves points that fit none as noise.
// Small enough to write here (the vault has hundreds of notes, so the O(n²) steps are fine):
//  1. each point's core distance: how far to its `minSamples`-th nearest neighbour;
//  2. mutual reachability: two points are at least as far apart as either one's core distance;
//  3. a minimum spanning tree over that, merged into a hierarchy (single linkage);
//  4. the hierarchy condensed: a split only counts when both sides have `minClusterSize` points;
//  5. the clusters that persist longest (most stable) are chosen, none inside another.

/** -1 for noise, else the cluster's number (0, 1, …). */
export type Labels = number[];

const dist = (a: number[], b: number[]) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += (a[i] - b[i]) ** 2;
  return Math.sqrt(s);
};

/** Clusters `points`; `minClusterSize` is the smallest group that counts as a cluster. */
export function hdbscan(points: number[][], minClusterSize: number, minSamples = minClusterSize): Labels {
  const n = points.length;
  if (n < minClusterSize || n < 2) return new Array(n).fill(-1);

  // 1. Core distances.
  const d: Float64Array[] = points.map((p) => Float64Array.from(points, (q) => dist(p, q)));
  const k = Math.min(minSamples, n - 1);
  const core = d.map((row) => [...row].sort((a, b) => a - b)[k]);

  // 2–3. Prim's minimum spanning tree over mutual reachability distances.
  const reach = (i: number, j: number) => Math.max(core[i], core[j], d[i][j]);
  const inTree = new Uint8Array(n);
  const best = new Float64Array(n).fill(Infinity);
  const from = new Int32Array(n).fill(-1);
  const edges: [number, number, number][] = [];
  let current = 0;
  inTree[0] = 1;
  for (let added = 1; added < n; added++) {
    let next = -1;
    for (let j = 0; j < n; j++) {
      if (inTree[j]) continue;
      const r = reach(current, j);
      if (r < best[j]) {
        best[j] = r;
        from[j] = current;
      }
      if (next < 0 || best[j] < best[next]) next = j;
    }
    edges.push([from[next], next, best[next]]);
    inTree[next] = 1;
    current = next;
  }
  edges.sort((a, b) => a[2] - b[2]);

  // Single linkage: merging along the tree's edges, shortest first. Nodes n… are merges.
  const parent = Int32Array.from({ length: 2 * n - 1 }, (_, i) => i);
  const find = (x: number): number => {
    while (parent[x] !== x) x = parent[x] = parent[parent[x]];
    return x;
  };
  const left = new Int32Array(n - 1);
  const right = new Int32Array(n - 1);
  const height = new Float64Array(n - 1);
  const size = new Int32Array(2 * n - 1).fill(1);
  edges.forEach(([a, b, h], i) => {
    const ra = find(a);
    const rb = find(b);
    const node = n + i;
    left[i] = ra;
    right[i] = rb;
    height[i] = h;
    size[node] = size[ra] + size[rb];
    parent[ra] = parent[rb] = node;
  });
  const leaves = (node: number): number[] => {
    const out: number[] = [];
    const stack = [node];
    while (stack.length) {
      const x = stack.pop()!;
      if (x < n) out.push(x);
      else stack.push(left[x - n], right[x - n]);
    }
    return out;
  };

  // 4. The condensed tree. Clusters are numbered from 0 (the root); each records when it was born
  // (λ = 1 / distance) and its parent. Points record the cluster they fell out of, and when.
  const birth: number[] = [0];
  const parentOf: number[] = [-1];
  const stability: number[] = [0];
  const pointCluster = new Int32Array(n);
  const pointLambda = new Float64Array(n);
  const fallOut = (node: number, cluster: number, lambda: number) => {
    for (const p of leaves(node)) {
      pointCluster[p] = cluster;
      pointLambda[p] = lambda;
      stability[cluster] += lambda - birth[cluster];
    }
  };
  const stack: [number, number][] = [[2 * n - 2, 0]];
  while (stack.length) {
    const [node, cluster] = stack.pop()!;
    if (node < n) {
      // A single point left on its own: it falls out where it joined.
      fallOut(node, cluster, birth[cluster]);
      continue;
    }
    const i = node - n;
    // Identical points are at distance 0; cap λ so stability stays finite.
    const lambda = 1 / Math.max(height[i], 1e-9);
    const [a, b] = [left[i], right[i]];
    const big = (x: number) => size[x] >= minClusterSize;
    if (big(a) && big(b)) {
      // A real split: the cluster ends here, and two new ones begin.
      for (const child of [a, b]) {
        stability[cluster] += size[child] * (lambda - birth[cluster]);
        birth.push(lambda);
        parentOf.push(cluster);
        stability.push(0);
        stack.push([child, birth.length - 1]);
      }
    } else {
      // Small pieces fall away; the cluster carries on in whatever's big enough.
      for (const child of [a, b]) {
        if (big(child)) stack.push([child, cluster]);
        else fallOut(child, cluster, lambda);
      }
    }
  }

  // 5. Choose clusters by stability: a cluster wins over its descendants when it's more stable
  // than the best of them put together. The root never counts (it's everything).
  const count = birth.length;
  const children: number[][] = Array.from({ length: count }, () => []);
  for (let c = 1; c < count; c++) children[parentOf[c]].push(c);
  const chosen = new Uint8Array(count);
  const subtree = new Float64Array(count);
  const unchoose = (c: number) => {
    for (const x of children[c]) {
      chosen[x] = 0;
      unchoose(x);
    }
  };
  // Children are numbered after their parents, so going backwards visits them first.
  for (let c = count - 1; c >= 1; c--) {
    const below = children[c].reduce((s, x) => s + subtree[x], 0);
    if (!children[c].length || stability[c] >= below) {
      chosen[c] = 1;
      unchoose(c);
      subtree[c] = stability[c];
    } else subtree[c] = below;
  }

  // A point belongs to the chosen cluster it fell out of, or one above that; otherwise it's noise.
  const label = new Map<number, number>();
  for (let c = 1; c < count; c++) if (chosen[c]) label.set(c, label.size);
  return Array.from(pointCluster, (c) => {
    for (let x = c; x > 0; x = parentOf[x]) if (chosen[x]) return label.get(x)!;
    return -1;
  });
}
