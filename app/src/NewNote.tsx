import { useState } from "react";

/** The selected text becomes the title if it's this short and on one line; otherwise the body. */
const TITLE_CHARS = 60;

export function splitSelection(selection: string): { title: string; body?: string } {
  const text = selection.trim();
  if (!text) return { title: "" };
  if (text.length <= TITLE_CHARS && !text.includes("\n")) return { title: text };
  return { title: "", body: text };
}

/**
 * A title as it goes in a filename, the same way `cairn new` does it: lowercase ASCII words joined
 * by `-`, apostrophes dropped. "Boehm's Curve: revisited" → "boehms-curve-revisited".
 */
export function slugify(title: string): string {
  return title
    .replace(/['’]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** The filename a note made now with this title will get: `YYYYMMDDHHMM-slug.md`. */
export function noteFilename(title: string, now = new Date()): string {
  const two = (n: number) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${two(now.getMonth() + 1)}${two(now.getDate())}${two(now.getHours())}${two(now.getMinutes())}`;
  return `${stamp}-${slugify(title)}.md`;
}

type Props = {
  /** "link" (⌘⇧N): link the note where the cursor is. "open" (⌘N): just make it and open it. */
  mode: "link" | "open";
  selection: string;
  /** A suggested title and body, and what will happen, instead of working them out from the selection. */
  suggested?: { title: string; body?: string; hint: string };
  onCreate: (title: string, body?: string) => Promise<void>;
  onClose: () => void;
};

/** Names a new note, showing the filename it will get. */
export default function NewNote({ mode, selection, suggested, onCreate, onClose }: Props) {
  const initial = suggested ?? splitSelection(selection);
  const [title, setTitle] = useState(initial.title);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!slugify(title)) return;
    try {
      await onCreate(title, initial.body);
      onClose();
    } catch (err) {
      setError(String(err));
    }
  };

  return (
    <div className="overlay" onMouseDown={onClose}>
      <form className="quick-open new-note" onMouseDown={(e) => e.stopPropagation()} onSubmit={submit}>
        <input autoFocus placeholder="New note title" value={title} onChange={(e) => setTitle(e.target.value)} onKeyDown={(e) => e.key === "Escape" && onClose()} />
        <p className="muted small filename-preview">{slugify(title) ? noteFilename(title) : "Type a title"}</p>
        {mode === "link" && (
          <p className="muted small">{suggested?.hint ?? (initial.body ? "The selected text moves into the note and is replaced by a link." : "A link to it goes where the cursor is.")}</p>
        )}
        {error && <p className="error small">{error}</p>}
      </form>
    </div>
  );
}
