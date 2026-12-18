export type View = "drafts" | "outline" | "ask" | "shelf" | "capture";

export const VIEWS: { id: View; icon: string; label: string; key: string }[] = [
  { id: "drafts", icon: "▤", label: "Drafts", key: "1" },
  { id: "outline", icon: "☰", label: "Outline", key: "2" },
  { id: "ask", icon: "?", label: "Ask Claude", key: "4" },
  { id: "shelf", icon: "◫", label: "Shelf", key: "5" },
  { id: "capture", icon: "⤓", label: "Capture", key: "6" },
];

/** ⌃⌥ and this switches the editor area to the Map and back. */
export const MAP_KEY = "3";
/** ⌃⌥ and this shows the Landscape of the whole vault, and back. */
export const LANDSCAPE_KEY = "7";

type Props = { active: View | null; busy?: View[]; map: boolean; onChoose: (view: View) => void; onMap: () => void; landscape: boolean; onLandscape: () => void; onQuickOpen: () => void };

export default function ActivityBar({ active, busy = [], map, onChoose, onMap, landscape, onLandscape, onQuickOpen }: Props) {
  const button = (v: (typeof VIEWS)[number]) => (
    <button key={v.id} className={active === v.id ? "on" : ""} title={`${v.label} (⌃⌥${v.key})`} onClick={() => onChoose(v.id)}>
      {v.icon}
      {busy.includes(v.id) && <span className="busy" />}
    </button>
  );
  // The Map sits in number order, between the views that come before and after it.
  return (
    <nav className="activity">
      {VIEWS.filter((v) => v.key < MAP_KEY).map(button)}
      <button className={map ? "on map-button" : "map-button"} title={`Map: links and similar notes (⌃⌥${MAP_KEY})`} onClick={onMap}>
        ◎
      </button>
      {VIEWS.filter((v) => v.key > MAP_KEY).map(button)}
      <button className={landscape ? "on map-button" : "map-button"} title={`Landscape: the whole vault, by topic (⌃⌥${LANDSCAPE_KEY})`} onClick={onLandscape}>
        ⁘
      </button>
      <div className="spacer" />
      <button title="Find a note or draft (⌘P)" onClick={onQuickOpen}>
        ⌘P
      </button>
    </nav>
  );
}
