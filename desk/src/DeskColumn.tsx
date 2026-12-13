import { useCallback, useLayoutEffect, useRef, useState } from "react";
import MarkdownIt from "markdown-it";
import * as ipc from "./ipc";
import { arcPath } from "./arcs";

const md = new MarkdownIt({ linkify: true });
const ARC_MAX = 110;
const ARC_X = 6;

type Size = "line" | "excerpt" | "full";
const NEXT: Record<Size, Size> = { line: "excerpt", excerpt: "full", full: "line" };

type Props = {
  desk: ipc.Desk;
  notes: Map<string, ipc.NoteSummary>;
  onOpen: (path: string, line?: number) => void;
};

export default function DeskColumn({ desk, notes, onOpen }: Props) {
  const container = useRef<HTMLDivElement>(null);
  const cards = useRef(new Map<number, HTMLElement>());
  const [sizes, setSizes] = useState<Record<string, Size>>({});
  const [ys, setYs] = useState<Map<number, number>>(new Map());
  const [hover, setHover] = useState<number | null>(null);

  const measure = useCallback(() => {
    const box = container.current?.getBoundingClientRect();
    if (!box) return;
    const next = new Map<number, number>();
    cards.current.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      next.set(i, r.top - box.top + Math.min(r.height / 2, 18));
    });
    setYs(next);
  }, []);

  useLayoutEffect(() => {
    measure();
    const observer = new ResizeObserver(measure);
    if (container.current) observer.observe(container.current);
    return () => observer.disconnect();
  }, [desk, sizes, measure]);

  let depth = 0;
  const height = container.current?.scrollHeight ?? 0;

  return (
    <div className="column" ref={container}>
      {desk.items.map((item, i) => {
        if (item.kind === "heading") {
          depth = item.level;
          const Tag = `h${Math.min(item.level, 4)}` as "h1";
          return (
            <Tag key={i} className="heading" onClick={() => onOpen(desk.path, item.line)}>
              {item.text}
            </Tag>
          );
        }
        const indent = { marginLeft: `${Math.max(depth - 1, 0) * 1.25}rem` };
        if (item.kind === "prose") {
          const first = item.text.split("\n")[0];
          return (
            <p key={i} className="prose-stub" style={indent} onClick={() => onOpen(desk.path, item.line)} title="Open in Neovim">
              ¶ {first.length > 90 ? first.slice(0, 90) + "…" : first}
            </p>
          );
        }
        const note = item.note ? notes.get(item.note) : undefined;
        const register = (el: HTMLElement | null) => {
          if (el) cards.current.set(i, el);
          else cards.current.delete(i);
        };
        if (!note) {
          return (
            <div key={i} ref={register} className="card missing" style={indent} onClick={() => onOpen(desk.path, item.line)}>
              <span className="title">Missing note</span>
              <span className="excerpt">{item.target}</span>
            </div>
          );
        }
        const size = sizes[`${i}`] ?? "excerpt";
        return (
          <Card
            key={i}
            ref={register}
            note={note}
            size={size}
            style={indent}
            linked={hover !== null && (desk.arcs[hover].from === i || desk.arcs[hover].to === i)}
            onResize={() => setSizes((s) => ({ ...s, [`${i}`]: NEXT[size] }))}
            onOpen={() => onOpen(note.path)}
          />
        );
      })}
      <svg className="arcs" width={ARC_MAX + 20} height={height}>
        {desk.arcs.map((a, k) => {
          const y1 = ys.get(a.from);
          const y2 = ys.get(a.to);
          if (y1 === undefined || y2 === undefined) return null;
          return (
            <g key={k} className={hover === k ? "arc hover" : "arc"} onMouseEnter={() => setHover(k)} onMouseLeave={() => setHover(null)}>
              <path d={arcPath(ARC_X, y1, y2, ARC_MAX)} />
              <path className="hit" d={arcPath(ARC_X, y1, y2, ARC_MAX)} />
              <title>{a.label}</title>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

type CardProps = {
  ref: (el: HTMLElement | null) => void;
  note: ipc.NoteSummary;
  size: Size;
  style: React.CSSProperties;
  linked: boolean;
  onResize: () => void;
  onOpen: () => void;
};

function Card({ ref, note, size, style, linked, onResize, onOpen }: CardProps) {
  const [body, setBody] = useState<string | null>(null);
  useLayoutEffect(() => {
    if (size === "full") ipc.noteBody(note.id).then(setBody);
  }, [size, note.id, note.excerpt]);

  return (
    <article ref={ref} className={`card ${size}${note.private ? " private" : ""}${linked ? " linked" : ""}`} style={style}>
      <header onClick={onOpen} title="Open in Neovim">
        <span className="title">
          {note.title}
          {note.private && " 🔒"}
        </span>
        <span className="date">{note.created}</span>
      </header>
      {size === "excerpt" && note.excerpt && (
        <p className="excerpt" onClick={onOpen}>
          {note.excerpt}
        </p>
      )}
      {size === "full" && body !== null && <div className="body" onClick={onOpen} dangerouslySetInnerHTML={{ __html: md.render(body) }} />}
      <button className="size" onClick={onResize} title={`Show ${NEXT[size] === "line" ? "one line" : NEXT[size]}`}>
        {size === "line" ? "▸" : size === "excerpt" ? "▾" : "▴"}
      </button>
    </article>
  );
}
