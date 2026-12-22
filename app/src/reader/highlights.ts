// The parts of an article marked interesting, shown in its text. Kept as the parts' text, so
// they're found again wherever they are.
import { RangeSetBuilder, StateEffect, StateField } from "@codemirror/state";
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view";

/** Where each part is in `text`: its first appearance, in order; parts not found are left out. */
export function findParts(text: string, parts: string[]): { from: number; to: number }[] {
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => {
      const from = text.indexOf(p);
      return from < 0 ? null : { from, to: from + p.length };
    })
    .filter((r): r is { from: number; to: number } => r !== null)
    .sort((a, b) => a.from - b.from || b.to - a.to);
}

/** The highlights in the order they come in the article (any no longer found go last), as quotes:
 * each line of each part after "> ", the parts kept apart by a blank line. */
export function quotes(text: string, parts: string[]): string {
  const found = findParts(text, parts).map((r) => text.slice(r.from, r.to));
  const lost = parts.map((p) => p.trim()).filter((p) => p && !found.includes(p));
  return [...found, ...lost].map((p) => p.split("\n").map((line) => (line.trim() ? `> ${line}` : ">")).join("\n")).join("\n\n");
}

/** Toggles a part: removed if it's marked, added if not. */
export function togglePart(parts: string[], part: string): string[] {
  const p = part.trim();
  return parts.includes(p) ? parts.filter((x) => x !== p) : [...parts, p];
}

export const setParts = StateEffect.define<string[]>();
const mark = Decoration.mark({ class: "cm-interesting" });
const line = Decoration.line({ class: "cm-interesting-line" });

/** Marks the parts in the text: a tint over the words, and a bar beside their lines. */
export const highlights = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    const effect = tr.effects.find((e) => e.is(setParts));
    if (!effect) return value.map(tr.changes);
    const doc = tr.state.doc;
    const builder = new RangeSetBuilder<Decoration>();
    // Line bars and word tints have to go in order of where they start, so gather them first.
    const all: { from: number; to: number; deco: Decoration }[] = [];
    for (const r of findParts(doc.toString(), effect.value)) {
      for (let pos = r.from; pos <= r.to; ) {
        const l = doc.lineAt(pos);
        all.push({ from: l.from, to: l.from, deco: line });
        pos = l.to + 1;
      }
      all.push({ from: r.from, to: r.to, deco: mark });
    }
    all.sort((a, b) => a.from - b.from || (a.to === a.from ? -1 : 0) - (b.to === b.from ? -1 : 0));
    let lastLine = -1;
    for (const d of all) {
      if (d.deco === line) {
        if (d.from === lastLine) continue;
        lastLine = d.from;
      }
      builder.add(d.from, d.to, d.deco);
    }
    return builder.finish();
  },
  provide: (f) => EditorView.decorations.from(f),
});
