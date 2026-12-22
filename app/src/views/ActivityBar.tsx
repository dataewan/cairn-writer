export type View = "drafts" | "outline" | "ask" | "shelf" | "capture";

export const VIEWS: { id: View; label: string; key: string }[] = [
  { id: "drafts", label: "Drafts", key: "1" },
  { id: "outline", label: "Outline", key: "2" },
  { id: "shelf", label: "Shelf", key: "3" },
  { id: "ask", label: "Ask Claude", key: "6" },
  { id: "capture", label: "Capture", key: "7" },
];

/** ⌃⌥ and this switches the editor area to the Map and back. */
export const MAP_KEY = "4";
/** ⌃⌥ and this shows the Landscape of the whole vault, and back. */
export const LANDSCAPE_KEY = "5";
/** ⌃⌥ and this shows the Reader, and back. */
export const READER_KEY = "8";

/** One set of line icons, drawn on a 24-unit grid with the same stroke, so they match in weight. */
const ICONS: Record<View | "map" | "landscape" | "reader" | "find", React.ReactNode> = {
  drafts: (
    <>
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4M9 12h6M9 16h6" />
    </>
  ),
  outline: <path d="M5 6h14M8 11h11M8 16h11M5 21h14" />,
  shelf: (
    <>
      <path d="M4 20h16" />
      <path d="M6 20V6h3v14M11 20V4h3v16M16 20l1.5-12 2.5.4L18.6 20" />
    </>
  ),
  ask: (
    <>
      <path d="M4 5h16v11H10l-4 4v-4H4z" />
      <path d="M10 9.2a2 2 0 1 1 2.6 1.9c-.4.1-.6.5-.6.9M12 13.6v.1" />
    </>
  ),
  capture: (
    <>
      <path d="M12 3v11M7.5 9.5 12 14l4.5-4.5" />
      <path d="M4 15v5h16v-5" />
    </>
  ),
  map: (
    <>
      <circle cx="12" cy="12" r="2.2" />
      <circle cx="12" cy="12" r="8.5" />
      <path d="M12 9.8V3.5M14 13l5.7 3.4M10 13l-5.7 3.4" />
    </>
  ),
  landscape: (
    <>
      <circle cx="6" cy="8" r="1.3" />
      <circle cx="10" cy="5.5" r="1.3" />
      <circle cx="9" cy="10.5" r="1.3" />
      <circle cx="16" cy="13" r="1.3" />
      <circle cx="18.5" cy="17.5" r="1.3" />
      <circle cx="14" cy="18" r="1.3" />
      <circle cx="17" cy="6" r="1.3" />
    </>
  ),
  reader: (
    <>
      <path d="M5 4.5a14.5 14.5 0 0 1 14.5 14.5M5 10a9 9 0 0 1 9 9" />
      <circle cx="6" cy="18" r="1.4" />
    </>
  ),
  find: (
    <>
      <circle cx="10.5" cy="10.5" r="6" />
      <path d="m15 15 5 5" />
    </>
  ),
};

const icon = (name: keyof typeof ICONS) => (
  <svg viewBox="0 0 24 24" aria-hidden="true">
    {ICONS[name]}
  </svg>
);

type Props = { active: View | null; busy?: View[]; map: boolean; onChoose: (view: View) => void; onMap: () => void; landscape: boolean; onLandscape: () => void; reader: boolean; onReader: () => void; onQuickOpen: () => void };

/**
 * Two groups: the side panels, which open beside the editor, and below a divider the views that
 * take the editor's place. Each group is in its keys' number order.
 */
export default function ActivityBar({ active, busy = [], map, onChoose, onMap, landscape, onLandscape, reader, onReader, onQuickOpen }: Props) {
  const button = (v: (typeof VIEWS)[number]) => (
    <button key={v.id} className={active === v.id ? "on" : ""} title={`${v.label} (⌃⌥${v.key})`} aria-label={v.label} aria-pressed={active === v.id} onClick={() => onChoose(v.id)}>
      {icon(v.id)}
      {busy.includes(v.id) && <span className="busy" />}
    </button>
  );
  const mode = (name: "map" | "landscape" | "reader", on: boolean, label: string, hint: string, key: string, onClick: () => void) => (
    <button className={on ? "on map-button" : "map-button"} title={`${label}: ${hint} (⌃⌥${key})`} aria-label={label} aria-pressed={on} onClick={onClick}>
      {icon(name)}
    </button>
  );
  return (
    <nav className="activity" aria-label="Views">
      {VIEWS.map(button)}
      <div className="divider" role="separator" />
      {mode("map", map, "Map", "links and similar notes", MAP_KEY, onMap)}
      {mode("landscape", landscape, "Landscape", "the whole vault, by topic", LANDSCAPE_KEY, onLandscape)}
      {mode("reader", reader, "Reader", "your feeds", READER_KEY, onReader)}
      <div className="spacer" />
      <button title="Find a note or draft (⌘P)" aria-label="Find a note or draft" onClick={onQuickOpen}>
        {icon("find")}
      </button>
    </nav>
  );
}
