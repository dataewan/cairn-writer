// Topics: groups of notes about the same thing, found the way BERTopic does it. The vectors are
// centred, reduced to a few dimensions with UMAP (for clustering, not drawing), and clustered
// with HDBSCAN, which finds the number of topics itself and leaves notes that fit none alone.
import { UMAP } from "umap-js";
import { hdbscan } from "./hdbscan";
import { centred, seeded } from "./project";

export type Topic = {
  /** Indexes of the notes in it. */
  members: number[];
  /** The note nearest the topic's average: the most typical of it. */
  central: number;
};

export type Topics = {
  /** Each note's topic (an index into `topics`), or -1 for a loner. */
  of: number[];
  /** Biggest first. */
  topics: Topic[];
};

/** The topics among `vectors`. `minSize` is the fewest notes that make a topic; fewer `minSamples` leaves fewer notes alone. */
/**
 * Tuned on the vault: 8 and 3 gave about 30 topics, a quarter of notes alone, and 71% of links
 * within one topic. Bigger minimums swallowed half the vault into one topic; smaller ones made
 * 50 or more, too many to read.
 */
export async function findTopics(vectors: number[][], minSize = 8, onProgress?: (done: number) => void, seed = 7, minSamples = 3): Promise<Topics> {
  if (vectors.length < minSize * 2) return { of: vectors.map(() => -1), topics: [] };
  const c = centred(vectors);
  const umap = new UMAP({ nComponents: 5, nNeighbors: Math.min(15, vectors.length - 1), minDist: 0, random: seeded(seed) });
  const epochs = umap.initializeFit(c);
  for (let i = 0; i < epochs; i++) {
    umap.step();
    if (i % 20 === 0) {
      onProgress?.(i / epochs);
      await new Promise((r) => setTimeout(r, 0));
    }
  }
  const labels = hdbscan(umap.getEmbedding(), minSize, minSamples);

  // Number topics biggest first, and find each one's most typical note.
  const groups = new Map<number, number[]>();
  labels.forEach((l, i) => l >= 0 && groups.set(l, [...(groups.get(l) ?? []), i]));
  const ordered = [...groups.values()].sort((a, b) => b.length - a.length || a[0] - b[0]);
  const topics = ordered.map((members) => {
    const mean = c[0].map((_, d) => members.reduce((s, i) => s + c[i][d], 0));
    let central = members[0];
    let bestScore = -Infinity;
    for (const i of members) {
      const score = c[i].reduce((s, x, d) => s + x * mean[d], 0);
      if (score > bestScore) [bestScore, central] = [score, i];
    }
    return { members, central };
  });
  const of = vectors.map(() => -1);
  topics.forEach((t, ti) => t.members.forEach((i) => (of[i] = ti)));
  return { of, topics };
}
