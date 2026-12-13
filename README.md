# cairn-writer

Tools for a Zettelkasten of short Markdown notes: find links and problems, maintain notes with Claude, and eventually turn notes into writing on a desk.

The notes are a single flat folder of `YYYYMMDDHHMM-slug.md` files, linked with ordinary Markdown links (`[text](./202006100416-some-note.md)`). Notes are written in any editor and versioned with Git. cairn only reads them.

See [PLAN.md](PLAN.md) for the full design.

## Install

```sh
cargo install --path crates/cli
export ZETTELKASTENDIR=~/path/to/notes   # or pass --vault
```

## Usage

```sh
cairn lint                  # broken links, wikilinks, self-links, misnamed files
cairn orphans               # notes with no links in or out
cairn backlinks <note>      # notes that link to <note>
cairn show <note>           # title, date, links and backlinks for one note
cairn graph --json          # every note and link, for scripts and Claude
```

`<note>` can be a filename, an id, or any fragment that matches a single note, e.g. `cairn show bigtable`.

Add `--json` to any command for machine-readable output.

Notes matched by the vault's `.gitignore` are private. They're marked 🔒 and left out of `graph --json` unless you pass `--include-private`.

## Development

```sh
cargo test                                         # unit + snapshot tests against fixtures/vault
cargo test -- --ignored                            # smoke test against $ZETTELKASTENDIR
```

Snapshots use [insta](https://insta.rs). After an intended output change, run `cargo insta review` or `INSTA_UPDATE=always cargo test`.

## Status

- [x] Milestone 1: parser and `cairn` CLI ([MILESTONE-1.md](MILESTONE-1.md))
- [ ] Milestone 2: maintenance with Claude Code (`cairn new`, privacy hook, skills)
- [ ] Milestone 3: embeddings and `cairn similar`
- [ ] Milestones 4–6: the desk
