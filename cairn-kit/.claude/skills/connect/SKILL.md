---
name: connect
description: Find notes that should be linked but aren't, using cairn similar, and add the links the owner approves.
disable-model-invocation: true
argument-hint: "[note | topic | orphans]"
---

Find missing links for: $ARGUMENTS

1. **Pick the targets.**
   - A note (any unique fragment of its id): just that note.
   - A topic in words: run `cairn similar --text "<topic>" -n 10 --json`, and use those notes as targets.
   - `orphans` or nothing: run `cairn orphans --json` and take the 10 most recent.
2. **Find candidates.** For each target, run `cairn similar <id> -n 8 --json`. It leaves out notes that are already linked. Read the target and the likely candidates.
   - Scores are only a hint. They bunch together (often 0.65–0.75), so judge by reading, not by the number.
   - Keep only real connections: one note explains, supports, contradicts, extends or is an example of the other. Sharing a word or a broad theme isn't enough. It's fine to propose nothing for a target.
3. **Propose, numbered.** For each link: which note it goes in (usually the newer one, linking back to the older), the target, and the exact line to add, e.g. `- [Boyd's law is the same argument about iteration speed](./202104051243-boyds-law-iteration.md)`. The link text says why they connect.
4. **Wait** for the owner to choose ("1, 3, 5", "all", "none"). Don't edit anything before that.
5. **Apply** the chosen links by adding the line at the end of the note. If the note already ends with a list of links, add to that list. Only add; never reword anything.
6. **Report** what you added. Changes stay uncommitted (`git diff` to review).
