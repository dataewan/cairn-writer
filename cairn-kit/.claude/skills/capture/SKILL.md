---
name: capture
description: Turn a web page or a file (e.g. a PDF) into one Zettelkasten note, with the source as its first line. Use when the owner gives a URL or file and asks for a note or summary of it.
argument-hint: <url or file path>
---

Capture this source as a note: $ARGUMENTS

1. **Check for a placeholder.** Search for the URL with `rg -l '<url>' --glob '*.md'`. If a note already holds it (often a note containing only the URL), fill that note in below what's there instead of making a new one.
2. **Read the source.** Fetch the URL, or read the file. If you can't read it, say so and stop.
3. **Make the note** (unless filling in a placeholder): `cairn new <short title words>`, where the title names the idea in 2–8 words.
4. **Keep the source.**
   - For a URL, the note's first line is the URL.
   - For a PDF, copy it into the vault with the same name as the note but `.pdf` (`cp <file> <note-id>.pdf`), and make the first line a link to it: `[<original filename>](./<note-id>.pdf)`.
   - For any other file, the first line is its path.
5. **Write the note** below the source line:
   - A one-line reference: author, title in italics, date if known.
   - The key ideas in plain words, as short paragraphs or bullets. Explain any term the source coins.
   - The thinkers, examples and evidence it leans on, briefly.
   - A short closing paragraph starting "What I take from it:", tentative, for the owner to rewrite.
   - 150–400 words, British English, no title heading. Nothing the source doesn't say.
6. **Link it.** Run `cairn similar --text "<the note's main idea>" -n 8`, read the likely matches, and link the 2–3 that genuinely connect, inline or as `- [why](./<id>.md)` lines at the end.
7. **Report** the note's filename and the links you made. Leave everything uncommitted.
