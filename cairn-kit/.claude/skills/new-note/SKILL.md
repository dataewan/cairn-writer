---
name: new-note
description: Create a new Zettelkasten note from an idea, link it to related notes, and suggest links back. Use when the owner wants to capture an idea or says "make a note about…".
argument-hint: <idea or title>
---

Create a note for: $ARGUMENTS

If that's empty, use the idea from the conversation. If there's no clear idea, ask for one.

1. **Find related notes.** Run `cairn similar --text "<the idea in a sentence>" -n 10`, and search for 2–4 distinctive terms with `rg -il '<term>' --glob '*.md'` (or the Grep tool). Look at likely matches with `cairn show <id>`. Read the most promising few. Aim for notes that genuinely connect, not ones that merely share a word.
2. **Create the note.** Run `cairn new <short title words>` and write the body into the path it prints.
   - Use only what the owner said. Don't add facts, examples or conclusions they didn't give.
   - Keep it short. No frontmatter, no title heading.
   - Link related notes inline where they fit naturally, or as a short list at the end: `- [why it connects](./<id>.md)`.
3. **Suggest backlinks.** For the 1–3 strongest connections, list a one-line addition to the other note that would link back. Add them only if the owner agrees.
4. **Report** the new note's path, the links you made and why, and the suggested backlinks.
