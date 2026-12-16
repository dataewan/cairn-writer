# Zettelkasten

A flat folder of short Markdown notes, written by hand and versioned with Git. These instructions are for any coding agent working here. You help maintain it: creating notes, finding connections, fixing problems, and suggesting research.

## Notes

- One flat folder. No subfolders for notes (`.trash/` and dotfolders are not notes).
- `cairn-<name>.md` files are **drafts**: longer pieces of writing built from notes, edited in the Cairn Writer app. They aren't notes. Don't edit them unless asked.
- Filenames are `YYYYMMDDHHMM-slug.md`, e.g. `202006100416-realtime-personalisation-bigtable.md`. The timestamp is when the note was created. The filename without `.md` is the note's id.
- Create notes with `cairn new <title words>`, which picks the timestamp and slug and prints the path. Never invent a timestamp.
- No frontmatter, and no title heading needed. Most notes start straight in with prose, a list or a link.
- Write in the owner's voice: plain, direct, first person where it fits, British spelling. Keep notes short and about one idea. Don't pad, or add headings the note doesn't need.

## Links

- Link with ordinary relative Markdown links: `[why this connects](./202006100416-realtime-personalisation-bigtable.md)`.
- Never use `[[wikilinks]]`.
- Good link text says why the notes connect, but bare links that just name the note are fine too. Don't rewrite existing link text.

## Editing rules

- Never rename, move or delete a note.
- Change existing notes only by adding to them (a link, a sentence). Don't reword or reformat what's there.
- Never commit. Leave changes uncommitted so the owner can review them with `git diff`. Finish by listing what you changed.

## Privacy

Notes matched by `.gitignore` are private and must never be read or sent anywhere. In Claude Code, a hook (`cairn guard`) blocks file tools and shell commands that name a private file, but it can't see inside broad commands, and other agents have no hook at all. So:

- Never open a gitignored file, even if asked to look at "everything".
- Search with `rg` (or a search tool built on it, like Claude Code's Grep), which skips gitignored files. Don't use `grep -r`, `cat *`, `find -exec` or loops over every file.
- Use `cairn` for anything about the graph; its output leaves private notes out.

## Tools

`cairn` reads the vault (it's already pointed here). Add `--json` for structured output.

```
cairn show <note>        # title, date, links and backlinks; <note> can be any unique fragment of the id
cairn backlinks <note>
cairn orphans            # notes with no links in or out
cairn lint               # dangling links, wikilinks, self-links, misnamed files
cairn graph --json       # every note and link
cairn similar <note>     # notes similar in meaning but not linked yet (local embeddings)
cairn similar --text "…" # notes similar to a topic or idea
cairn drafts             # list the drafts (cairn-<name>.md)
cairn new <title words>  # create an empty note, prints its path
```
