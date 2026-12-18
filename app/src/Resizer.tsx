type Props = {
  width: number;
  onChange: (width: number) => void;
  /** Called with the final width when dragging stops, to remember it. */
  onDone: (width: number) => void;
  /** Which edge of its container it sits on. Dragging away from the container widens it. */
  edge: "left" | "right";
  min?: number;
  max?: number;
  reset: number;
};

/** A draggable edge that resizes its container; double-click resets it. */
export default function Resizer({ width, onChange, onDone, edge, min = 220, max = 700, reset }: Props) {
  const start = (e: React.PointerEvent) => {
    e.preventDefault();
    const x0 = e.clientX;
    const w0 = width;
    let last = w0;
    const move = (m: PointerEvent) => {
      const dx = m.clientX - x0;
      last = Math.min(max, Math.max(min, edge === "right" ? w0 + dx : w0 - dx));
      onChange(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("resizing");
      onDone(last);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    document.body.classList.add("resizing");
  };
  return (
    <div
      className={`resizer ${edge}`}
      onPointerDown={start}
      onDoubleClick={() => {
        onChange(reset);
        onDone(reset);
      }}
      title="Drag to resize · double-click to reset"
    />
  );
}
