---
name: research
description: Look across the Zettelkasten for gaps, open questions and under-connected ideas, and suggest topics worth researching or writing about.
disable-model-invocation: true
argument-hint: "[topic]"
---

Suggest research directions for: $ARGUMENTS

If no topic is given, look across the whole vault.

1. **Gather the area.**
   - With a topic: find notes about it with `cairn similar --text "<topic>" -n 15`, `rg -il` on a few related terms, and `cairn show`; follow their links and backlinks one step out. Read the notes that matter.
   - Without a topic: use `cairn graph --json` to find the most-linked notes and the densest clusters, and `cairn orphans` for isolated ones. Look at recent notes (`ls -t | head -40`) for what the owner is currently thinking about.
2. **Look for:**
   - **Open questions**: lines ending in `?`, `TODO`, "not sure", "need to find out".
   - **Thin spots**: ideas mentioned or linked repeatedly but with little written about them.
   - **Islands**: orphan notes that clearly belong to a cluster.
   - **Tensions**: notes that disagree or pull in different directions.
   - **Bridges**: two clusters that should connect but don't.
3. **Report** 5–8 suggestions, each with: the question or topic, the notes it comes from (as links), why it's worth pursuing, and one concrete next step (something to read, a note to write, or notes to link). Where it helps, search the web for one or two good sources.
4. Don't edit any notes. Offer to capture any suggestion as a note with `/new-note`.
