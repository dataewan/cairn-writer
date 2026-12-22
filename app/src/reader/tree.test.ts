import { describe, expect, it } from "vitest";
import type { FeedNode } from "../ipc";
import { feedUrls, folderFor, insert, mergeImport, move, remove, matches, rename, rows, shift } from "./tree";

const feed = (title: string, url = `https://${title}.example/feed`): FeedNode => ({ kind: "feed", title, url, site: null });
const folder = (name: string, children: FeedNode[]): FeedNode => ({ kind: "folder", name, children });
const tree: FeedNode[] = [folder("Tech", [feed("a"), folder("Deeper", [feed("b")])]), feed("c")];

describe("the feed tree", () => {
  it("lists rows top to bottom, hiding collapsed folders' insides", () => {
    expect(rows(tree, new Set()).map((r) => `${r.depth}:${r.path.join(".")}`)).toEqual(["0:0", "1:0.0", "1:0.1", "2:0.1.0", "0:1"]);
    expect(rows(tree, new Set(["folder:Tech/Deeper"])).length).toBe(4);
    expect(rows(tree, new Set(["folder:Tech"])).length).toBe(2);
  });

  it("adds into a folder, or a feed's folder, or the top", () => {
    expect(folderFor(tree, [0, 1])).toEqual([0, 1]);
    expect(folderFor(tree, [0, 0])).toEqual([0]);
    expect(folderFor(tree, null)).toEqual([]);
    expect(feedUrls(insert(tree, [0, 1], feed("d")))).toContain("https://d.example/feed");
    expect(insert(tree, [], feed("d"))[2]).toEqual(feed("d"));
  });

  it("removes and renames, leaving the original alone", () => {
    expect(feedUrls(remove(tree, [0, 1]))).toEqual(["https://a.example/feed", "https://c.example/feed"]);
    expect(rename(tree, [0], "Code")[0]).toMatchObject({ name: "Code" });
    expect(rename(tree, [1], "See")[1]).toMatchObject({ title: "See" });
    expect(tree[0]).toMatchObject({ name: "Tech" });
  });

  it("moves a feed or folder into another folder, but not into itself", () => {
    const moved = move(tree, [1], [0, 1]);
    expect(moved.length).toBe(1);
    expect(feedUrls(moved)).toEqual(["https://a.example/feed", "https://b.example/feed", "https://c.example/feed"]);
    // Moving the first of two siblings into the second still finds it.
    const two: FeedNode[] = [feed("x"), folder("Y", [])];
    expect(move(two, [0], [1])).toEqual([folder("Y", [feed("x")])]);
    expect(move(tree, [0], [0, 1])).toBe(tree);
  });

  it("imports only feeds it doesn't have, without empty folders", () => {
    const merged = mergeImport(tree, [folder("Old", [feed("a")]), folder("New", [feed("e"), feed("e")]), feed("c")]);
    expect(merged.slice(2)).toEqual([folder("New", [feed("e")])]);
  });

  it("shifts a feed or folder as in an outline", () => {
    const feed = (t: string): FeedNode => ({ kind: "feed", title: t, url: t, site: null });
    const tree: FeedNode[] = [feed("a"), { kind: "folder", name: "F", children: [feed("b"), feed("c")] }, feed("d")];
    const names = (nodes: FeedNode[]): string => nodes.map((n) => (n.kind === "feed" ? n.title : `${n.name}(${names(n.children)})`)).join(" ");
    const go = (path: number[], how: "up" | "down" | "in" | "out") => {
      const r = shift(tree, path, how);
      return r && `${names(r.tree)} @${r.path.join(".")}`;
    };
    expect(go([1, 1], "up")).toBe("a F(c b) d @1.0");
    expect(go([1, 0], "up")).toBe("a b F(c) d @1");
    expect(go([1, 1], "down")).toBe("a F(b) c d @2");
    expect(go([2], "in")).toBe("a F(b c d) @1.2");
    expect(go([1, 0], "out")).toBe("a F(c) b d @2");
    expect(go([0], "up")).toBeNull();
    expect(go([0], "in")).toBeNull();
    expect(go([0], "out")).toBeNull();
    expect(names(tree)).toBe("a F(b c) d");
  });

  it("finds titles with every word searched for", () => {
    expect(matches("Building Évals for Document AI", "evals doc")).toBe(true);
    expect(matches("Building Évals for Document AI", "doc speculative")).toBe(false);
    expect(matches("Anything", "  ")).toBe(true);
  });
});
