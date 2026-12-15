import { useState } from "react";

/** The selected text becomes the title if it's this short and on one line; otherwise the body. */
const TITLE_CHARS = 60;

export function splitSelection(selection: string): { title: string; body?: string } {
  const text = selection.trim();
  if (!text) return { title: "" };
  if (text.length <= TITLE_CHARS && !text.includes("\n")) return { title: text };
  return { title: "", body: text };
}

type Props = {
  selection: string;
  onCreate: (title: string, body?: string) => Promise<void>;
  onClose: () => void;
};

/** ⌘⇧N: name a new note; it's linked where the cursor is (taking the selected text with it). */
export default function NewNote({ selection, onCreate, onClose }: Props) {
  const initial = splitSelection(selection);
  const [title, setTitle] = useState(initial.title);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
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
        <p className="muted small">{initial.body ? "The selected text moves into the note and is replaced by a link." : "A link to it goes where the cursor is."}</p>
        {error && <p className="error small">{error}</p>}
      </form>
    </div>
  );
}
