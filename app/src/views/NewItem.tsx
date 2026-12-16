import { useState } from "react";

/** An inline title field for creating a note or draft. */
export default function NewItem({ placeholder, onCreate, onDone }: { placeholder: string; onCreate: (title: string) => Promise<void>; onDone: () => void }) {
  const [title, setTitle] = useState("");
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return onDone();
    try {
      await onCreate(title);
      onDone();
    } catch (err) {
      setError(String(err));
    }
  };
  return (
    <form className="new-item" onSubmit={submit}>
      <input
        autoFocus
        placeholder={placeholder}
        value={title}
        onChange={(e) => {
          setTitle(e.target.value);
          setError(null);
        }}
        onKeyDown={(e) => e.key === "Escape" && onDone()}
        onBlur={() => !title.trim() && onDone()}
      />
      {error && <p className="error small">{error}</p>}
    </form>
  );
}
