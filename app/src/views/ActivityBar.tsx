export type View = "drafts" | "outline" | "explore" | "related" | "ask" | "shelf" | "capture";

export const VIEWS: { id: View; icon: string; label: string; key: string }[] = [
  { id: "drafts", icon: "▤", label: "Drafts", key: "1" },
  { id: "outline", icon: "☰", label: "Outline", key: "2" },
  { id: "explore", icon: "⌕", label: "Explore notes", key: "3" },
  { id: "related", icon: "✦", label: "Related notes", key: "4" },
  { id: "ask", icon: "?", label: "Ask Claude", key: "5" },
  { id: "shelf", icon: "◫", label: "Shelf", key: "6" },
  { id: "capture", icon: "⤓", label: "Capture", key: "7" },
];

/** ⌃⌥ and this switches the editor area to the Map and back. */
export const MAP_KEY = "8";

type Props = { active: View | null; busy?: View[]; map: boolean; onChoose: (view: View) => void; onMap: () => void; onQuickOpen: () => void };

export default function ActivityBar({ active, busy = [], map, onChoose, onMap, onQuickOpen }: Props) {
  return (
    <nav className="activity">
      {VIEWS.map((v) => (
        <button key={v.id} className={active === v.id ? "on" : ""} title={`${v.label} (⌃⌥${v.key})`} onClick={() => onChoose(v.id)}>
          {v.icon}
          {busy.includes(v.id) && <span className="busy" />}
        </button>
      ))}
      <button className={map ? "on map-button" : "map-button"} title={`Map: links and similar notes (⌃⌥${MAP_KEY})`} onClick={onMap}>
        ◎
      </button>
      <div className="spacer" />
      <button title="Open a note or draft (⌘P)" onClick={onQuickOpen}>
        ⌘P
      </button>
    </nav>
  );
}
