export type View = "drafts" | "outline" | "ask" | "shelf" | "capture";

export const VIEWS: { id: View; icon: string; label: string; key: string }[] = [
  { id: "drafts", icon: "▤", label: "Drafts", key: "1" },
  { id: "outline", icon: "☰", label: "Outline", key: "2" },
  { id: "shelf", icon: "◫", label: "Shelf", key: "3" },
  { id: "ask", icon: "?", label: "Ask Claude", key: "6" },
  { id: "capture", icon: "⤓", label: "Capture", key: "7" },
];

/** ⌃⌥ and this switches the editor area to the Map and back. */
export const MAP_KEY = "4";
/** ⌃⌥ and this shows the Landscape of the whole vault, and back. */
export const LANDSCAPE_KEY = "5";
/** ⌃⌥ and this shows the Reader, and back. */
export const READER_KEY = "8";

type Props = { active: View | null; busy?: View[]; map: boolean; onChoose: (view: View) => void; onMap: () => void; landscape: boolean; onLandscape: () => void; reader: boolean; onReader: () => void; onQuickOpen: () => void };

export default function ActivityBar({ active, busy = [], map, onChoose, onMap, landscape, onLandscape, reader, onReader, onQuickOpen }: Props) {
  const button = (v: (typeof VIEWS)[number]) => (
    <button key={v.id} className={active === v.id ? "on" : ""} title={`${v.label} (⌃⌥${v.key})`} onClick={() => onChoose(v.id)}>
      {v.icon}
      {busy.includes(v.id) && <span className="busy" />}
    </button>
  );
  // The Map and the Landscape sit in number order, between the panels before and after them.
  return (
    <nav className="activity">
      {VIEWS.filter((v) => v.key < MAP_KEY).map(button)}
      <button className={map ? "on map-button" : "map-button"} title={`Map: links and similar notes (⌃⌥${MAP_KEY})`} onClick={onMap}>
        ◎
      </button>
      <button className={landscape ? "on map-button" : "map-button"} title={`Landscape: the whole vault, by topic (⌃⌥${LANDSCAPE_KEY})`} onClick={onLandscape}>
        ⁘
      </button>
      {VIEWS.filter((v) => v.key > LANDSCAPE_KEY).map(button)}
      <button className={reader ? "on map-button" : "map-button"} title={`Reader: your feeds (⌃⌥${READER_KEY})`} onClick={onReader}>
        ≋
      </button>
      <div className="spacer" />
      <button title="Find a note or draft (⌘P)" onClick={onQuickOpen}>
        ⌘P
      </button>
    </nav>
  );
}
