// The Shortcuts list, showing only what applies where you are: writing, modal editing's normal
// mode, or the Map. A few app-wide keys follow in every list.
import { LANDSCAPE_KEY, MAP_KEY } from "./views/ActivityBar";

type List = [string, string][];

const EVERYWHERE: List = [
  ["⌘P", "find a note or draft by title or text"],
  ["⌘[  ⌘]", "back and forward to where you were"],
  ["⌃⌥1 … ⌃⌥8", "Drafts, Outline, Shelf, Map, Landscape, Ask Claude, Capture, Reader"],
];

const WRITING: List = [
  [`⌃⌥${MAP_KEY}`, "Map: the open note's links and similar notes"],
  [`⌃⌥${LANDSCAPE_KEY}`, "Landscape: the whole vault, notes close in meaning together"],
  ["⌘\\", "show or hide the side panel (drag its edge to resize)"],
  ["⌘B  ⌘I  ⌘E", "bold, italic, code"],
  ["⌘1 … ⌘6  ⌘0", "heading level 1–6, or plain text"],
  ["⌘K  or  [[", "link a note"],
  ["Link, or drag a note card", "link it in the text (clicking its title opens it)"],
  ["click a link", "open it: notes here, web links in your browser"],
  ["arrow into a link", "edit it (⌘-click always opens)"],
  ["⌄ after a link, or ⌘⇧E", "show the linked note here, to read or copy in"],
  ["Tab  ⇧Tab", "in a list, nest the item under the one above, or move it out (numbered lists renumber themselves as you edit)"],
  ["⌥↑  ⌥↓", "move paragraph or list item; on a heading, its whole section"],
  ["⌥⇧↑  ⌥⇧↓", "move section, with its subsections"],
  ["⌘.  ⌘⇧.", "collapse or expand this section; everything"],
  ["⌘N  ⌘⇧N", "new note; new note linked at the cursor (selected text moves in)"],
  ["⌘⇧S", "shelve the open note, or the note linked at the cursor"],
  ["⌘⇧K", "Ask Claude about this section"],
  ["⌘V a CSV or spreadsheet cells", "paste it as a table (⌘Z straight after for the text as copied)"],
  ["⌘S", "save (it also saves as you type)"],
];

const NORMAL: List = [
  ["← → or h l", "step out of and into section, paragraph, sentence, word"],
  ["↑ ↓ or k j", "previous or next at the same level (gg ge: first, last)"],
  ["/  n N", "search the note (Esc goes back); next and previous match"],
  ["v  ⇧↓ ⇧↑", "select several: v then j k to grow it (Esc stops), or Shift-arrows"],
  ["i a o O", "type at the start, end, new paragraph (or list item) after, before (Esc back)"],
  ["J K", "move the paragraph or section down or up"],
  ["> <", "indent or outdent a list item (a nested numbered item becomes a bullet); demote or promote a section"],
  ["~", "switch the list between numbers and bullets"],
  ["3j  5J  2>", "a number first repeats a move, J K or > < (one undo)"],
  ["d c y p P", "cut, change, copy, paste after, before"],
  ["u U", "undo, redo"],
  ["Space n", "new note from this (a section keeps its heading, with a link under it)"],
  ["Space l  gd", "link this to a note; follow the link"],
  ["Space h", "go to a heading, picked from a list"],
  ["Space p s m", "peek at, or shelve, the linked note; the Map"],
  ["ms* ms_ ms\" ms` ms(", "wrap in bold, italic, quotes, code, brackets"],
  ["md", "unlink the link, or remove the wrapping around this"],
  [`⌃⌥${MAP_KEY}  ⌘\\  ⌘S`, "the Map, the side panel, save"],
];

const MAP: List = [
  ["← → ↑ ↓ or h l k j", "round a ring; out and in between rings"],
  ["Enter", "centre on the note, or open it if it's the centre"],
  ["⇧S  ⇧L", "shelve the note; link it"],
  ["click a dashed line", "link the centre to that note (or link back, on a one-way link)"],
  ["drag from a note to another", "link the first to the second"],
  ["Esc", "back to the editor"],
];

const LANDSCAPE: List = [
  ["← → ↑ ↓ or h l k j", "the nearest note that way"],
  ["Tab  ⇧Tab", "the next or previous topic, biggest first"],
  ["scroll  drag", "zoom; move around"],
  ["drag from a dot to another", "link the first to the second"],
  ["click a month or year", "show only its notes (click again for all)"],
  ["drag across the timeline", "show only notes from then (click it to show all again); scroll on it to zoom in time"],
  ["+ −  0", "zoom in, out; see the whole vault"],
  ["click  double-click", "make it the open note, and read it alongside; go to it in the editor"],
  ["d  ⇧D", "the next or previous discovery: loners, bridges, strangers, islands (chosen at the top)"],
  ["click a strangers' line", "link them"],
  ["hover a topic's name", "light up its notes (the tooltip has its most typical note)"],
  ["Enter  m", "open the selected note; see it on the Map"],
  ["⇧S", "shelve it"],
  ["Esc", "back to the editor"],
];

const READER: List = [
  ["h l  or  ← →", "between the columns: feeds, articles, the article (Tab too)"],
  ["j k  or  ↓ ↑", "the next or previous feed or article; in an article, paragraph"],
  ["⇧J  ⇧K", "in an article, the next or previous section (/ searches, gd follows a link)"],
  ["Enter  or  l", "fold or unfold a folder; read the article (o opens it in the browser)"],
  ["/", "on the feeds or the list, search every feed's article titles (Enter to the results, Esc to stop); in an article, search its text"],
  ["x", "mark the article read, moving it to Older (again: back to unread); on the feeds, all of the chosen feed or folder"],
  ["i", "highlight the article (★); in an article, the paragraph or section you're on"],
  ["Space c", "send the article to Capture, for Claude to draft a note from its page"],
  ["n", "a new note for the article: its title, a link to it, its highlights as quotes, and TODO"],
  ["u", "take back the last read mark, highlight or change to the feeds (not a new note)"],
  ["a  ⇧A", "follow a feed (or a site's feed); a new folder, in the chosen one"],
  ["c  or double-click", "rename the chosen feed or folder"],
  ["d", "stop following the chosen feed or folder"],
  ["drag a feed onto a folder", "move it there (onto All feeds for the top)"],
  ["⇧J  ⇧K", "in the feeds, move the feed or folder down or up"],
  ["> <", "into the folder above it, or out of its folder"],
  ["g  G", "the first or last feed"],
  ["z", "fold every folder, or unfold them all"],
  ["⌘R", "fetch the chosen feeds again (they're fetched on opening, and every 30 minutes)"],
  ["Esc", "out of the article to the list; then stop searching; then back to the editor (so does ⌃⌥8)"],
];

export type Where = "writing" | "insert" | "normal" | "map" | "landscape" | "reader";

const LISTS: Record<Where, { title: string; list: List }> = {
  writing: { title: "Writing", list: WRITING },
  insert: { title: "Insert mode · Esc for normal mode", list: WRITING },
  normal: { title: "Normal mode · i to type", list: NORMAL },
  map: { title: "Map", list: MAP },
  landscape: { title: "Landscape", list: LANDSCAPE },
  reader: { title: "Reader", list: READER },
};

/** The shortcuts for where you are; click to close. */
export default function Shortcuts({ where, onClose }: { where: Where; onClose: () => void }) {
  const { title, list } = LISTS[where];
  return (
    <dl className="help" onClick={onClose}>
      <div className="help-title">{title}</div>
      {[...list, ...EVERYWHERE].map(([keys, what]) => (
        <div key={keys}>
          <dt>{keys}</dt>
          <dd>{what}</dd>
        </div>
      ))}
    </dl>
  );
}
