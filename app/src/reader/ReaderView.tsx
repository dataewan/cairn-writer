// The Reader: feeds in a tree of folders on the left, the chosen feeds' articles beside them,
// and the article being read: h l (or Tab) move between the columns; j k (or arrows) within one.
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { confirm, open, save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import * as ipc from "../ipc";
import Shortcuts from "../Shortcuts";
import ArticleView, { type ArticleHandle } from "./ArticleView";
import { quotes, togglePart } from "./highlights";
import { feedTitles, feedUrls, matches, folderFor, folderKeysTo, insert, mergeImport, move, nodeAt, remove, rename, rows, shift, type Path, type Row, type Shift } from "./tree";

const COLLAPSED = "cairn.readerCollapsed";

type Props = {
  /** Hidden rather than closed when you leave, so it comes back as it was left. */
  visible: boolean;
  onClose: () => void;
  onSay: (text: string) => void;
  /** n: a new note for an article: its title, a link to it, its highlights as quotes, and TODO. */
  onNewNote: (article: { title: string; link: string; quotes: string }) => void;
  /** Space c: the article's address to Capture, for Claude to draft a note from. */
  onCapture: (url: string) => void;
};
type Focus = "tree" | "list" | "article";
/** A change u can take back: what to say, and how. */
type Undo = { say: string; run: () => void };
/** Modal editing's keys that edit or start typing: nothing to do in an article, which can't be changed. */
const EDITING = new Set(["i", "a", "o", "O", "c", "d", "x", "p", "P", "U", "~", ">", "<", "m"]);
/** The article being read: its text once it has come (null while it's fetched), or what went wrong. */
type Reading = {
  article: ipc.ArticleSummary;
  text: string | null;
  parts: string[];
  error?: string;
};

/** Unread first, then the read ones (Older), each newest first. */
const unreadFirst = (list: ipc.ArticleSummary[]) => [...list.filter((a) => !a.read), ...list.filter((a) => a.read)];
/** Typing a name: a feed's address to add, a new folder's name, or a new name for the node at `path`. */
type Typing = {
  kind: "feed" | "folder" | "rename";
  path: Path | null;
  text: string;
};

function storedCollapsed(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(COLLAPSED) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}

/** A short date: the time today, the day this year, or the day and year. */
function when(iso: string | null): string {
  if (!iso) return "";
  const d = new Date(iso);
  const now = new Date();
  if (d.toDateString() === now.toDateString())
    return d.toLocaleTimeString(undefined, {
      hour: "2-digit",
      minute: "2-digit",
    });
  return d.toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    ...(d.getFullYear() === now.getFullYear() ? {} : { year: "numeric" }),
  });
}

function ReaderView({ visible, onClose, onSay, onNewNote, onCapture }: Props) {
  const [lib, setLib] = useState<ipc.Library | null>(null);
  const [collapsed, setCollapsed] = useState(storedCollapsed);
  /** The chosen row in the tree: null for All feeds. */
  const [chosen, setChosen] = useState<Path | null>(null);
  /** The Highlights row is chosen: every article marked, across the feeds. */
  const [showMarked, setShowMarked] = useState(false);
  /** / on the feeds or the list: a search of every feed's article titles (null when not searching). */
  const [search, setSearch] = useState<string | null>(null);
  const searchBox = useRef<HTMLInputElement>(null);
  const [focus, setFocus] = useState<Focus>("tree");
  const [articles, setArticles] = useState<ipc.ArticleSummary[]>([]);
  const [current, setCurrent] = useState(0);
  const [typing, setTyping] = useState<Typing | null>(null);
  const [adding, setAdding] = useState(false);
  const [help, setHelp] = useState(false);
  const [dragging, setDragging] = useState<Path | null>(null);
  const [reading, setReading] = useState<Reading | null>(null);
  /** What u takes back, newest last: read marks, highlights, and changes to the feeds. */
  const [undos, setUndos] = useState<Undo[]>([]);
  const remember = (u: Undo) => setUndos((h) => [...h.slice(-50), u]);
  const articleHandle = useRef<ArticleHandle | null>(null);
  const tree = lib?.tree ?? [];

  // The app's onSay changes every render; loading mustn't (it would fetch every feed again).
  const sayRef = useRef(onSay);
  sayRef.current = onSay;
  const load = useCallback(() => ipc.readerLibrary().then(setLib, (e) => sayRef.current(String(e))), []);
  // Load, fetch every feed, and follow the feeds as they come in (a moment after the last, so a
  // refresh of many feeds doesn't reload for each).
  useEffect(() => {
    load();
    ipc.readerRefresh().catch(() => {});
    let timer: number | undefined;
    const unlisten = ipc.onReaderChanged(() => {
      window.clearTimeout(timer);
      timer = window.setTimeout(load, 300);
    });
    return () => {
      window.clearTimeout(timer);
      unlisten.then((f) => f());
    };
  }, [load]);

  /** Changes the feeds and folders; u puts them back as they were (fetching any feeds that come back). */
  const changeTree = async (next: ipc.FeedNode[], undoable = true) => {
    const before = tree;
    if (undoable)
      remember({
        say: "Put the feeds back as they were",
        run: () => {
          changeTree(before, false);
          const back = feedUrls(before).filter((u) => !feedUrls(next).includes(u));
          if (back.length) ipc.readerRefresh(back).catch(() => {});
        },
      });
    setLib((l) => (l ? { ...l, tree: next } : l));
    await ipc.readerSaveTree(next).catch((e) => onSay(String(e)));
  };

  const shown = useMemo(() => rows(tree, collapsed), [tree, collapsed]);
  const chosenNode = chosen ? nodeAt(tree, chosen) : null;
  const urls = useMemo(() => (chosenNode ? feedUrls([chosenNode]) : feedUrls(tree)), [chosenNode, tree]);
  const titles = useMemo(() => feedTitles(tree), [tree]);

  // The chosen feeds' articles, newest first.
  const urlsKey = urls.join("\n");
  useEffect(() => {
    if (search !== null)
      ipc.readerArticles(feedUrls(tree)).then(
        (list) => setArticles(unreadFirst(list.filter((a) => matches(a.title, search)))),
        () => setArticles([]),
      );
    else if (showMarked) ipc.readerMarked().then(setArticles, () => setArticles([]));
    else
      ipc.readerArticles(urls).then(
        (list) => setArticles(unreadFirst(list)),
        () => setArticles([]),
      );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlsKey, lib, showMarked, search]);
  useEffect(() => setCurrent(0), [urlsKey, showMarked, search]);

  /** /: the search box, at the top of the list. */
  const startSearch = () => {
    setSearch((s) => s ?? "");
    setFocus("list");
    window.setTimeout(() => searchBox.current?.focus());
  };

  const count = (urls: string[]) => urls.reduce((n, u) => n + (lib?.counts[u] ?? 0), 0);

  const toggleFolder = (key: string, open?: boolean) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (open ?? next.has(key)) next.delete(key);
      else next.add(key);
      localStorage.setItem(COLLAPSED, JSON.stringify([...next]));
      return next;
    });

  /** Unfolds these folders, so what's inside them shows. */
  const unfold = (keys: string[]) =>
    keys.some((k) => collapsed.has(k)) &&
    setCollapsed((c) => {
      const next = new Set([...c].filter((k) => !keys.includes(k)));
      localStorage.setItem(COLLAPSED, JSON.stringify([...next]));
      return next;
    });

  /** a and ⇧A: a box for the new feed or folder, where it will go (its folder unfolded to show it). */
  const startAdding = (kind: "feed" | "folder") => {
    setTyping({ kind, path: chosen, text: "" });
    unfold(folderKeysTo(tree, [...folderFor(tree, chosen), 0]));
  };

  // The tree's rows for the keys: All feeds first (path null), then the rest.
  const allRows: (Row | "all" | "interesting")[] = ["all", "interesting", ...shown];
  const rowIndex = showMarked ? 1 : chosen ? shown.findIndex((r) => r.path.join(".") === chosen.join(".")) + 2 : 0;
  const choose = (r: Row | "all" | "interesting" | undefined) => {
    setShowMarked(r === "interesting");
    setSearch(null);
    setChosen(r && typeof r === "object" ? r.path : null);
  };

  const addFeed = async (address: string) => {
    if (!address.trim()) return;
    setAdding(true);
    try {
      const node = await ipc.readerAddFeed(address);
      if (node.kind === "feed" && feedUrls(tree).includes(node.url)) return onSay(`Already following “${node.title}”`);
      await changeTree(insert(tree, folderFor(tree, chosen), node));
      onSay(`Following “${node.kind === "feed" ? node.title : ""}”`);
      load();
    } catch (e) {
      onSay(`Couldn't add it: ${e}`);
    } finally {
      setAdding(false);
    }
  };

  const finishTyping = async () => {
    const t = typing;
    setTyping(null);
    if (!t || !t.text.trim()) return;
    if (t.kind === "feed") return addFeed(t.text);
    if (t.kind === "folder")
      return changeTree(
        insert(tree, folderFor(tree, t.path), {
          kind: "folder",
          name: t.text.trim(),
          children: [],
        }),
      );
    if (t.path) return changeTree(rename(tree, t.path, t.text.trim()));
  };

  const removeChosen = async () => {
    if (!chosen || !chosenNode) return;
    const what = chosenNode.kind === "folder" ? `the folder “${chosenNode.name}” and its ${feedUrls(chosenNode.children).length} feeds` : `“${chosenNode.title}”`;
    if (
      !(await confirm(`Stop following ${what}?`, {
        title: "Remove",
        kind: "warning",
      }))
    )
      return;
    await changeTree(remove(tree, chosen));
    setChosen(null);
  };

  const importOpml = async () => {
    const path = await open({
      filters: [{ name: "OPML", extensions: ["opml", "xml"] }],
    });
    if (typeof path !== "string") return;
    try {
      const imported = await ipc.readerReadOpml(path);
      const next = mergeImport(tree, imported);
      const added = feedUrls(next).length - feedUrls(tree).length;
      await changeTree(next);
      onSay(added ? `Imported ${added} feed${added === 1 ? "" : "s"}; fetching them now` : "Nothing new to import");
      if (added) ipc.readerRefresh(feedUrls(next).filter((u) => !feedUrls(tree).includes(u)));
    } catch (e) {
      onSay(`Couldn't import it: ${e}`);
    }
  };

  const exportOpml = async () => {
    const path = await save({
      defaultPath: "feeds.opml",
      filters: [{ name: "OPML", extensions: ["opml"] }],
    });
    if (!path) return;
    await ipc.readerWriteOpml(path).then(
      () => onSay(`Saved ${feedUrls(tree).length} feeds`),
      (e) => onSay(`Couldn't save it: ${e}`),
    );
  };

  const refresh = () => {
    ipc.readerRefresh(urls);
    onSay(`Fetching ${urls.length} feed${urls.length === 1 ? "" : "s"}`);
  };

  const openInBrowser = (a: ipc.ArticleSummary | undefined) => a?.link && openUrl(a.link).catch(() => {});

  /** Reads an article in the third column, and moves there. */
  const openArticle = (a: ipc.ArticleSummary | undefined) => {
    if (!a) return;
    setFocus("article");
    show(a);
  };

  /** The article shown in the third column; `wanted` is the last one asked for, so a slow one coming late is dropped. */
  const wanted = useRef("");
  const show = (a: ipc.ArticleSummary) => {
    const k = a.feed + "\u0001" + a.id;
    if (reading && reading.article.feed + "\u0001" + reading.article.id === k && reading.text !== null) return;
    wanted.current = k;
    // The last article stays until this one comes, unless it takes a moment (a page being fetched).
    const slow = window.setTimeout(() => wanted.current === k && setReading({ article: a, text: null, parts: [] }), 150);
    ipc.readerArticle(a.feed, a.id).then(
      ({ text, highlights }) => {
        window.clearTimeout(slow);
        if (wanted.current === k) setReading({ article: a, text, parts: highlights });
      },
      (e) => {
        window.clearTimeout(slow);
        if (wanted.current === k) setReading({ article: a, text: "", parts: [], error: String(e) });
      },
    );
  };

  // Stepping through the list shows each article beside it, from the top, without leaving the list.
  const currentArticle = articles[current];
  useEffect(() => {
    if (focus !== "list" || !currentArticle) return;
    const t = window.setTimeout(() => show(currentArticle), 120);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, currentArticle?.feed, currentArticle?.id]);

  /** x: marks an article read (to Older), or back to unread. The list keeps its place, so the next one is current. */
  const markRead = (a: ipc.ArticleSummary | undefined, read = !a?.read) => {
    if (!a) return;
    setRead([a], read);
    remember({ say: read ? `Back to unread: “${a.title}”` : `Read again: “${a.title}”`, run: () => setRead([a], !read) });
  };

  /** x on the feeds: every unread article of the chosen feed or folder (or all of them) read. */
  const markAllRead = () => {
    const unread = articles.filter((a) => !a.read);
    if (!unread.length) return onSay("Nothing unread here");
    setRead(unread, true);
    onSay(`${unread.length} read (u takes it back)`);
    remember({ say: `${unread.length} back to unread`, run: () => setRead(unread, false) });
  };

  /** Marks articles read or unread, here and in the store, with the unread counts to match. */
  const setRead = (list: ipc.ArticleSummary[], read: boolean) => {
    const changing = list.filter((a) => a.read !== read);
    if (!changing.length) return;
    ipc.readerSetRead(changing, read).catch((e) => onSay(String(e)));
    const keys = new Set(changing.map((a) => a.feed + "\u0001" + a.id));
    const hit = (x: ipc.ArticleSummary) => keys.has(x.feed + "\u0001" + x.id);
    setArticles((all) => unreadFirst(all.map((x) => (hit(x) ? { ...x, read } : x))));
    setReading((r) => (r && hit(r.article) ? { ...r, article: { ...r.article, read } } : r));
    setLib((l) => {
      if (!l) return l;
      const counts = { ...l.counts };
      for (const a of changing) counts[a.feed] = (counts[a.feed] ?? 0) + (read ? -1 : 1);
      return { ...l, counts };
    });
  };
  /** Changes an article in the list and in the article column. */
  const update = (a: ipc.ArticleSummary, change: Partial<ipc.ArticleSummary>) => {
    const same = (x: ipc.ArticleSummary) => x.id === a.id && x.feed === a.feed;
    setArticles((list) => list.map((x) => (same(x) ? { ...x, ...change } : x)));
    setReading((r) => (r && same(r.article) ? { ...r, article: { ...r.article, ...change } } : r));
  };

  /** i on an article in the list: highlights it, or not. */
  const toggleInteresting = (a: ipc.ArticleSummary | undefined) => {
    if (!a) return;
    const on = !a.interesting;
    setInteresting(a, on);
    remember({ say: on ? `Highlight taken off “${a.title}”` : `Highlighted “${a.title}” again`, run: () => setInteresting(a, !on) });
  };
  const setInteresting = (a: ipc.ArticleSummary, on: boolean) => {
    update(a, { interesting: on });
    ipc.readerSetInteresting(a.feed, a.id, on).then(load, (e) => onSay(String(e)));
  };

  /** i in an article: highlights the paragraph or section selected, or not. */
  const togglePartHere = () => {
    const text = articleHandle.current?.selectedText();
    if (!reading || !text) return toggleInteresting(reading?.article);
    const { article, parts: before } = reading;
    const parts = togglePart(before, text);
    setParts(article, parts);
    remember({ say: parts.length > before.length ? "Highlight taken off" : "Highlight put back", run: () => setParts(article, before) });
  };
  /** Sets an article's highlighted parts, here (if it's being read) and in the store. */
  const setParts = (a: ipc.ArticleSummary, parts: string[]) => {
    setReading((r) => (r && r.article.id === a.id && r.article.feed === a.feed ? { ...r, parts } : r));
    update(a, { marked: parts.length });
    ipc.readerSetHighlights(a.feed, a.id, parts).then(load, (e) => onSay(String(e)));
  };

  /** n: a new note for an article. */
  const newNote = async (a: ipc.ArticleSummary | undefined) => {
    if (!a) return;
    if (!a.link) return onSay("This article has no link to make a note from");
    // Its highlights: from the article being read, or else from its saved text.
    const open = reading && reading.article.id === a.id && reading.article.feed === a.feed && reading.text !== null ? { text: reading.text, highlights: reading.parts } : null;
    const got = open ?? (a.marked ? await ipc.readerArticle(a.feed, a.id).catch(() => null) : null);
    onNewNote({ title: a.title, link: a.link, quotes: got ? quotes(got.text, got.highlights) : "" });
    // Dealt with: it moves to Older (u takes that back).
    if (!a.read) markRead(a, true);
  };

  /** Space was pressed: the next key is a Reader command (Space c). */
  const space = useRef(false);
  /** Space c: the article to Capture, where Claude drafts a note from its page. */
  const capture = (a: ipc.ArticleSummary | undefined) => {
    if (!a) return;
    if (!a.link) return onSay("This article has no link to capture");
    onCapture(a.link);
    if (!a.read) markRead(a, true);
    onSay(`Capturing “${a.title}”: the draft will be in Capture (⌃⌥7)`);
  };

  /** u: takes back the last change: a read mark, a highlight, or a change to the feeds. A new note
   * stays (notes in the vault are only ever added to); u after n takes back its read mark. */
  const undo = () => {
    const last = undos[undos.length - 1];
    if (!last) return onSay("Nothing to undo");
    setUndos((h) => h.slice(0, -1));
    last.run();
    onSay(last.say);
  };
  /** The article x and n act on: the one being read, from the article; else the current one in the list. */
  const target = () => (focus === "article" ? reading?.article : articles[current]);

  // Keys: Tab between the tree and the list; j k (arrows) within; h l fold and unfold folders.
  const act = useRef<(e: KeyboardEvent) => boolean>(() => false);
  act.current = (e) => {
    const plain = !e.metaKey && !e.ctrlKey && !e.altKey;
    const columns: Focus[] = reading ? ["tree", "list", "article"] : ["tree", "list"];
    const sideways = (dir: 1 | -1) => setFocus((f) => columns[Math.max(0, Math.min(columns.length - 1, columns.indexOf(f) + dir))]);
    // Space, then a key: Space c captures. Anything else after Space does nothing.
    if (space.current) {
      space.current = false;
      if (e.key === "c" && focus !== "tree") capture(target());
      return true;
    }
    if (!e.metaKey && !e.ctrlKey && !e.altKey && e.key === " " && focus !== "tree") return (space.current = true), true;
    // ⌘R fetches the feeds again (rather than reloading the app).
    if (e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "r") return refresh(), true;
    if (e.key === "Tab" && !e.metaKey && !e.ctrlKey && !e.altKey) return setFocus((f) => columns[(columns.indexOf(f) + (e.shiftKey ? columns.length - 1 : 1)) % columns.length]), true;
    if (!plain) return false;
    // Esc steps out: from the article to the list, and from the list or the feeds back to the
    // editor, as Esc leaves the Map and the Landscape.
    if (e.key === "Escape") {
      if (focus === "article") {
        if (articleHandle.current?.midCommand()) return false;
        return setFocus("list"), true;
      }
      // Showing search results: Esc stops searching first.
      if (search !== null) return setSearch(null), true;
      return onClose(), true;
    }
    if (e.key === "h" || e.key === "ArrowLeft") return sideways(-1), true;
    if (focus === "article") {
      // In the article, modal editing's keys read it (j k, / n N, gd); these are the Reader's.
      if (e.key === "l" || e.key === "ArrowRight") return true;
      if (e.key === "J" || e.key === "K") return articleHandle.current?.section(e.key === "J" ? 1 : -1), true;
      if (e.key === "u") return undo(), true;
      if (e.key === "x") return markRead(target()), true;
      if (e.key === "i") return togglePartHere(), true;
      if (e.key === "n") return newNote(target()), true;
      // Articles can't be changed: modal editing's editing keys do nothing here, unless they
      // finish a command already started (the d of gd).
      if (articleHandle.current?.midCommand()) return false;
      if (e.key === "o") return openInBrowser(reading?.article), true;
      return EDITING.has(e.key);
    }
    const down = e.key === "j" || e.key === "ArrowDown";
    const up = e.key === "k" || e.key === "ArrowUp";
    if (e.key === "/") return startSearch(), true;
    if (e.key === "a") return startAdding("feed"), true;
    if (e.key === "A") return startAdding("folder"), true;
    if (focus === "list") {
      if (down) setCurrent((c) => Math.min(c + 1, articles.length - 1));
      else if (up) setCurrent((c) => Math.max(c - 1, 0));
      else if (e.key === "Enter" || e.key === "l" || e.key === "ArrowRight") openArticle(articles[current]);
      else if (e.key === "o") openInBrowser(articles[current]);
      else if (e.key === "u") undo();
      else if (e.key === "x") markRead(target());
      else if (e.key === "i") toggleInteresting(articles[current]);
      else if (e.key === "n") newNote(target());
      else return false;
      return true;
    }
    const at = allRows[rowIndex];
    const row = typeof at === "object" ? at : null;
    if (down || up) choose(allRows[Math.max(0, Math.min(allRows.length - 1, rowIndex + (down ? 1 : -1)))]);
    else if (e.key === "l" || e.key === "ArrowRight") setFocus("list");
    else if (e.key === "Enter") {
      // Enter folds and unfolds a folder; on a feed (or All feeds), it goes to the articles.
      if (row?.node.kind === "folder") toggleFolder(row.key);
      else setFocus("list");
    } else if (e.key === "J" || e.key === "K" || e.key === "<" || e.key === ">") {
      // Moves the chosen feed or folder, as in an outline (> < as they nest list items in the
      // editor); its folder unfolds so it stays in view.
      const how: Shift = ({ J: "down", K: "up", "<": "out", ">": "in" } as const)[e.key];
      const moved = chosen && shift(tree, chosen, how);
      if (!moved) return true;
      changeTree(moved.tree);
      setChosen(moved.path);
      unfold(folderKeysTo(moved.tree, moved.path));
    } else if (e.key === "g") choose(allRows[0]);
    else if (e.key === "G") choose(allRows[allRows.length - 1]);
    else if (e.key === "z") {
      // Folds every folder, or unfolds them all if they're all folded.
      const keys = rows(tree, new Set())
        .filter((r) => r.node.kind === "folder")
        .map((r) => r.key);
      const next = keys.every((k) => collapsed.has(k)) ? new Set<string>() : new Set(keys);
      localStorage.setItem(COLLAPSED, JSON.stringify([...next]));
      setCollapsed(next);
      // A feed hidden inside a folded folder: choose its outermost folder instead.
      if (chosen && chosen.length > 1 && next.size) setChosen(chosen.slice(0, 1));
    } else if (e.key === "c" && chosen && chosenNode)
      setTyping({
        kind: "rename",
        path: chosen,
        text: chosenNode.kind === "folder" ? chosenNode.name : chosenNode.title,
      });
    else if (e.key === "d") removeChosen();
    else if (e.key === "x") markAllRead();
    else if (e.key === "u") undo();
    else return false;
    return true;
  };
  const visibleRef = useRef(visible);
  visibleRef.current = visible;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!visibleRef.current || (e.target as HTMLElement).closest?.("input, textarea, .overlay")) return;
      if (act.current(e)) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  // Keep the current row and article in view.
  useEffect(() => document.querySelector(".reader-tree .row.chosen")?.scrollIntoView({ block: "nearest" }), [rowIndex]);
  useEffect(() => document.querySelector(".reader-list .article.current")?.scrollIntoView({ block: "nearest" }), [current]);

  const drop = (to: Path) => {
    if (dragging) changeTree(move(tree, dragging, to));
    setDragging(null);
  };

  const typingBox = typing && (
    <input
      autoFocus
      className="reader-typing"
      autoComplete="off"
      autoCorrect="off"
      spellCheck={false}
      placeholder={typing.kind === "feed" ? "Feed or site address" : typing.kind === "folder" ? "Folder name" : "New name"}
      value={typing.text}
      onChange={(e) => setTyping({ ...typing, text: e.target.value })}
      onKeyDown={(e) => {
        if (e.key === "Enter") finishTyping();
        else if (e.key === "Escape") setTyping(null);
        e.stopPropagation();
      }}
      onBlur={() => setTyping(null)}
    />
  );

  const fetchedError = (url: string) => lib?.fetched[url]?.error;

  // A new feed or folder's box goes where it will be: after the last row in its folder.
  const newIn = typing && typing.kind !== "rename" ? folderFor(tree, typing.path) : null;
  const addAfter = newIn ? shown.reduce((at, r, i) => (newIn.every((x, d) => r.path[d] === x) ? i : at), -1) : -2;
  const addingRow = newIn && (
    <div className="row adding" style={{ paddingLeft: 10 + newIn.length * 14 }}>
      <span className="fold">{typing?.kind === "folder" ? "▸" : ""}</span>
      {typingBox}
    </div>
  );

  return (
    <div className="map reader">
      <header className="pane-head">
        <span className="crumb current">
          Reader
          {lib && (
            <span className="muted small">
              {" "}
              · {feedUrls(tree).length} feeds{adding ? " · adding…" : ""}
            </span>
          )}
        </span>
        <div className="actions">
          <div className="seg" role="group" aria-label="Add">
            <button className="toggle" title="Follow a feed, or a site's feed (a)" onMouseDown={(e) => e.preventDefault()} onClick={() => startAdding("feed")}>
              Add feed
            </button>
            <button className="toggle" title="A new folder (⇧A)" onMouseDown={(e) => e.preventDefault()} onClick={() => startAdding("folder")}>
              Folder
            </button>
          </div>
          <button className="toggle" title="Fetch the chosen feeds again (⌘R)" onClick={refresh}>
            Refresh
          </button>
          <div className="seg" role="group" aria-label="OPML">
            <button className="toggle" title="Add the feeds from an OPML file" onClick={importOpml}>
              Import
            </button>
            <button className="toggle" title="Save every feed, in its folders, as an OPML file" onClick={exportOpml}>
              Export
            </button>
          </div>
          <span className="sep" />
          <button className={help ? "toggle on" : "toggle"} title="Keyboard shortcuts" onClick={() => setHelp((h) => !h)}>
            Shortcuts
          </button>
          <button className="toggle" title="Back to the editor (Esc)" onClick={onClose}>
            Done
          </button>
        </div>
      </header>
      {help && <Shortcuts where="reader" onClose={() => setHelp(false)} />}
      <div className="reader-body">
        <nav className={focus === "tree" ? "reader-tree focused" : "reader-tree"} onMouseDown={() => setFocus("tree")}>
          <div className={["row", "all", chosen === null && !showMarked ? "chosen" : ""].join(" ")} onClick={() => choose("all")} onDragOver={(e) => e.preventDefault()} onDrop={() => drop([])}>
            <span className="name">All feeds</span>
            <span className="count">{count(feedUrls(tree)) || ""}</span>
          </div>
          <div className={["row", "all", showMarked ? "chosen" : ""].join(" ")} onClick={() => choose("interesting")} title="Articles highlighted, or with parts highlighted (i)">
            <span className="name">★ Highlights</span>
            <span className="count">{lib?.marked || ""}</span>
          </div>
          {addAfter === -1 && addingRow}
          {shown.map((r, i) => {
            const isChosen = chosen?.join(".") === r.path.join(".");
            const folder = r.node.kind === "folder";
            const error = r.node.kind === "feed" ? fetchedError(r.node.url) : null;
            const name = r.node.kind === "folder" ? r.node.name : r.node.title;
            return (
              <Fragment key={r.key + r.path.join(".")}>
                <div
                  className={["row", folder ? "folder" : "feed", isChosen ? "chosen" : "", error ? "failed" : ""].join(" ")}
                  style={{ paddingLeft: 10 + r.depth * 14 }}
                  draggable
                  onDragStart={() => setDragging(r.path)}
                  onDragEnd={() => setDragging(null)}
                  onDragOver={(e) => folder && e.preventDefault()}
                  onDrop={() => folder && drop(r.path)}
                  onClick={() => choose(r)}
                  onDoubleClick={() => setTyping({ kind: "rename", path: r.path, text: name })}
                  title={error ? `Couldn't fetch it: ${error}` : r.node.kind === "feed" ? r.node.url : undefined}
                >
                  {folder ? (
                    <button
                      className="fold"
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleFolder(r.key);
                      }}
                    >
                      {collapsed.has(r.key) ? "▸" : "▾"}
                    </button>
                  ) : (
                    <span className="fold" />
                  )}
                  {typing?.kind === "rename" && typing.path?.join(".") === r.path.join(".") ? typingBox : <span className="name">{name}</span>}
                  {error && <span className="warn">!</span>}
                  <span className="count">{count(r.node.kind === "feed" ? [r.node.url] : feedUrls(r.node.children)) || ""}</span>
                </div>
                {i === addAfter && addingRow}
              </Fragment>
            );
          })}
          {lib && tree.length === 0 && !typing && <p className="muted small empty">No feeds yet. Add one (a), or import an OPML file.</p>}
        </nav>
        <section className={focus === "list" ? "reader-list focused" : "reader-list"} onMouseDown={() => setFocus("list")}>
          {search !== null && (
            <div className="reader-search">
              <input
                ref={searchBox}
                autoFocus
                className="reader-typing"
                autoComplete="off"
                autoCorrect="off"
                spellCheck={false}
                placeholder="Search every feed's titles"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  // Enter or ↓ goes down to what was found; Esc stops searching.
                  if (e.key === "Enter" || e.key === "ArrowDown") e.currentTarget.blur();
                  else if (e.key === "Escape") {
                    e.currentTarget.blur();
                    setSearch(null);
                  }
                  e.stopPropagation();
                }}
              />
              <span className="muted small">{articles.length || "None"} found</span>
            </div>
          )}
          {articles.map((a, i) => (
            <div key={a.feed + a.id}>
              {a.read && (i === 0 || !articles[i - 1].read) && <div className="older muted small">Older</div>}
              <div
                className={["article", i === current ? "current" : "", a.read ? "read" : "", reading?.article.id === a.id && reading.article.feed === a.feed ? "open" : ""].join(" ")}
                onClick={() => {
                  setCurrent(i);
                  openArticle(a);
                }}
                title={a.link ?? undefined}
              >
                <span className="title">
                  {a.interesting && <span className="star">★ </span>}
                  {a.title}
                </span>
                <span className="meta muted small">
                  {chosenNode?.kind === "feed" ? "" : `${titles.get(a.feed) ?? ""} · `}
                  {when(a.published)}
                  {a.marked ? ` · ${a.marked} highlighted` : ""}
                </span>
              </div>
            </div>
          ))}
          {lib && search === null && articles.length === 0 && <p className="muted small empty">{urls.length ? "No articles yet" : ""}</p>}
        </section>
        <article className={focus === "article" ? "reader-article focused" : "reader-article"} onMouseDown={() => reading && setFocus("article")}>
          {reading ? (
            <>
              <div className="reader-article-head small">
                <span className="muted">
                  {titles.get(reading.article.feed) ?? ""}
                  {reading.article.published ? ` · ${when(reading.article.published)}` : ""}
                  {reading.article.read ? " · read" : ""}
                </span>
                {reading.article.link && (
                  <button className="toggle" title="Open it in the browser (o)" onClick={() => openInBrowser(reading.article)}>
                    Browser
                  </button>
                )}
                {reading.article.link && (
                  <button className="toggle" title="A new note for it: its title, a link to it, its highlights as quotes, and TODO (n)" onClick={() => newNote(reading.article)}>
                    Note
                  </button>
                )}
                <button
                  className={reading.article.interesting ? "toggle on" : "toggle"}
                  title="Highlight the whole article (i in the list; in the article, i highlights the paragraph or section)"
                  onClick={() => toggleInteresting(reading.article)}
                >
                  ★
                </button>
                <button className="toggle" title={reading.article.read ? "Back to unread (x)" : "Mark it read, moving it to Older (x)"} onClick={() => markRead(reading.article)}>
                  {reading.article.read ? "Unread" : "Read"}
                </button>
              </div>
              {reading.text === null && <p className="muted small empty">Reading…</p>}
              {reading.error && <p className="error small empty">{reading.error}</p>}
              {reading.text !== null && !reading.error && <ArticleView text={reading.text} base={reading.article.link ?? null} parts={reading.parts} focused={visible && focus === "article"} handle={articleHandle} />}
            </>
          ) : (
            <p className="muted small empty">Choose an article to read it here</p>
          )}
        </article>
      </div>
    </div>
  );
}

// While hidden it doesn't follow the app's every change (typing in the editor re-renders the app).
export default memo(ReaderView, (before, after) => !before.visible && !after.visible);
