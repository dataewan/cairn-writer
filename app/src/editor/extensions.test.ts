import { describe, expect, it } from "vitest";
import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import type { NoteSummary } from "../ipc";
import { linkSource } from "./extensions";

const note = (id: string, title: string): NoteSummary => ({ id, title, created: "2020-01-01", private: false, excerpt: "", path: `/v/${id}.md` });
const notes = {
  current: new Map(
    [note("202001010900-systems-thinking", "Systems thinking"), note("202001021000-stocks-and-flows", "stocks and flows")].map((n) => [n.id, n]),
  ),
};

/** Runs the [[ link search at the end of `doc`. */
const complete = (doc: string) => linkSource(notes)(new CompletionContext(EditorState.create({ doc }), doc.length, false));

describe("[[ link search", () => {
  it("only starts after [[", () => {
    expect(complete("plain text [")).toBeNull();
  });

  it("offers matching notes, newest first, as Markdown links", () => {
    const all = complete("see [[")!;
    expect(all.from).toBe(4);
    expect(all.options.map((o) => o.label)).toEqual(["stocks and flows", "Systems thinking"]);

    const one = complete("see [[syst")!;
    expect(one.options.map((o) => o.apply)).toEqual(["[Systems thinking](./202001010900-systems-thinking.md)"]);
  });
});
