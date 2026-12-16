// The shelf: notes you've set aside while writing, kept between sessions.
import { useEffect, useRef, useState } from "react";
import * as ipc from "./ipc";

export function useShelf() {
  const [ids, setIds] = useState<string[]>([]);
  const loaded = useRef(false);

  useEffect(() => {
    ipc.loadStore("shelf").then((json) => {
      try {
        const saved = JSON.parse(json);
        if (Array.isArray(saved)) setIds(saved.filter((x): x is string => typeof x === "string"));
      } catch {
        // A damaged shelf file starts empty rather than breaking the app.
      }
      loaded.current = true;
    });
  }, []);

  useEffect(() => {
    if (loaded.current) ipc.saveStore("shelf", JSON.stringify(ids)).catch(() => {});
  }, [ids]);

  return {
    ids,
    has: (id: string) => ids.includes(id),
    /** Puts a note on top of the shelf, or takes it off if it's already there. */
    toggle: (id: string) => setIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : [id, ...s])),
    /** Puts a note on top of the shelf (it stays if it's already there). */
    add: (id: string) => setIds((s) => (s.includes(id) ? s : [id, ...s])),
    remove: (id: string) => setIds((s) => s.filter((x) => x !== id)),
    clear: () => setIds([]),
  };
}

export type Shelf = ReturnType<typeof useShelf>;

/**
 * What a dragged note carries: a Markdown link, which the editor inserts where it's dropped.
 * While dragging, it shows as a small link chip rather than a picture of the whole card.
 */
export const dragLink = (e: React.DragEvent, note: ipc.NoteSummary) => {
  e.dataTransfer.setData("text/plain", `[${note.title}](./${note.id}.md)`);
  e.dataTransfer.effectAllowed = "copy";
  const chip = document.createElement("div");
  chip.className = "drag-chip";
  chip.textContent = `🔗 ${note.title}`;
  document.body.append(chip);
  e.dataTransfer.setDragImage(chip, 12, chip.offsetHeight / 2);
  // The browser has taken its picture once this returns; the element can go.
  window.setTimeout(() => chip.remove(), 0);
};
