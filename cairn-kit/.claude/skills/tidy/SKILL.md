---
name: tidy
description: Fix problems reported by cairn lint — dangling links, wikilinks, self-links — leaving changes uncommitted for review.
disable-model-invocation: true
---

Tidy the vault.

1. Run `cairn lint --json`.
2. For each finding:
   - **dangling-link**: look for the note that was meant (`cairn show <fragment>`, or `rg -l` on the link text). If one candidate is clearly right, point the link at it. If not, list it for the owner with your best guesses, and don't change it.
   - **wikilink**: replace it with the Markdown link given in the finding's message.
   - **self-link**: list it. Remove it only if it's obviously a mistake.
   - **invalid-date** and **loose-file**: list them. Never rename files.
3. Make only those edits. Don't touch anything else in the notes.
4. Run `cairn lint` again and report what you fixed, what's left and why, and that the changes are uncommitted (`git diff` to review).
