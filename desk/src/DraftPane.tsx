import MarkdownIt from "markdown-it";
import type { Desk } from "./ipc";

const md = new MarkdownIt({ linkify: true });

/** The desk file as a reader would see it: headings and prose, without the cards. */
export default function DraftPane({ desk, onOpen }: { desk: Desk; onOpen: (path: string, line?: number) => void }) {
  const blocks = desk.items.filter((i) => i.kind !== "card");
  const words = blocks.reduce((n, i) => (i.kind === "prose" ? n + i.text.split(/\s+/).filter(Boolean).length : n), 0);
  return (
    <div className="preview">
      <div className="meta">
        Draft · {words} words
        <button className="link" onClick={() => onOpen(desk.path, 1)}>
          Open in Neovim
        </button>
      </div>
      {blocks.length === 0 && <p className="muted">No prose yet.</p>}
      {blocks.map((item, i) => {
        if (item.kind === "heading") {
          const Tag = `h${Math.min(item.level, 4)}` as "h1";
          return (
            <Tag key={i} onClick={() => onOpen(desk.path, item.line)}>
              {item.text}
            </Tag>
          );
        }
        if (item.kind !== "prose") return null;
        return <div key={i} className="block" onClick={() => onOpen(desk.path, item.line)} dangerouslySetInnerHTML={{ __html: md.render(item.text) }} />;
      })}
    </div>
  );
}
