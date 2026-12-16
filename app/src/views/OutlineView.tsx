import { useMemo, useState } from "react";
import { headings, parentOf } from "../editor/structure";

type Props = {
  doc: string;
  /** The cursor's line, to highlight the section it's in. */
  line: number;
  onGoto: (line: number) => void;
  /** Move the section headed at `line` past `steps` sibling sections. */
  onMove: (line: number, steps: number) => void;
};

export default function OutlineView({ doc, line, onGoto, onMove }: Props) {
  const list = useMemo(() => headings(doc), [doc]);
  const [depth, setDepth] = useState(6);
  const [dragging, setDragging] = useState<number | null>(null);
  const [over, setOver] = useState<number | null>(null);

  const current = list.reduce((found, h, i) => (h.line <= line ? i : found), -1);
  // Only sections with the same parent can swap places.
  const siblings = (i: number) => list.map((_, j) => j).filter((j) => list[j].level === list[i].level && parentOf(list, j) === parentOf(list, i));
  const canDrop = (from: number, to: number) => from !== to && siblings(from).includes(to);

  const drop = (to: number) => {
    if (dragging === null || !canDrop(dragging, to)) return;
    const sibs = siblings(dragging);
    onMove(list[dragging].line, sibs.indexOf(to) - sibs.indexOf(dragging));
  };

  if (list.length === 0) {
    return (
      <div className="view">
        <p className="muted small">No headings yet</p>
      </div>
    );
  }

  const minLevel = Math.min(...list.map((h) => h.level));
  return (
    <div className="view outline-view">
      <div className="depth">
        Show levels
        {[1, 2, 3, 4, 5, 6].map((d) => (
          <button key={d} className={d === depth ? "on" : ""} onClick={() => setDepth(d)}>
            {d}
          </button>
        ))}
      </div>
      <ul className="outline">
        {list.map((h, i) =>
          h.level - minLevel + 1 > depth ? null : (
            <li
              key={`${h.line}-${h.text}`}
              className={[i === current ? "current" : "", over === i && dragging !== null && canDrop(dragging, i) ? "drop" : ""].join(" ")}
              style={{ paddingLeft: `${(h.level - minLevel) * 14 + 6}px` }}
              draggable
              onDragStart={(e) => {
                setDragging(i);
                e.dataTransfer.effectAllowed = "move";
              }}
              onDragOver={(e) => {
                if (dragging !== null && canDrop(dragging, i)) {
                  e.preventDefault();
                  setOver(i);
                }
              }}
              onDragLeave={() => setOver((o) => (o === i ? null : o))}
              onDrop={(e) => {
                e.preventDefault();
                drop(i);
                setDragging(null);
                setOver(null);
              }}
              onDragEnd={() => {
                setDragging(null);
                setOver(null);
              }}
              onClick={() => onGoto(h.line)}
              title="Click to jump · drag onto a sibling to move the section there"
            >
              {h.text || <span className="muted">(untitled)</span>}
            </li>
          ),
        )}
      </ul>
    </div>
  );
}
