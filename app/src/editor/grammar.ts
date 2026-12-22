// Grammar and style checking with Harper (https://writewithharper.com), which runs entirely on
// this machine in a background worker. Spelling is left to macOS's own checker, so Harper's
// spell check is switched off and the two never underline the same word.
import { type Action, type Diagnostic, forceLinting, linter } from "@codemirror/lint";
import type { EditorView } from "@codemirror/view";
import { Dialect, type Lint, WorkerLinter } from "harper.js";
import { binary } from "harper.js/binary";

const WAIT_MS = 800;

/** Kinds of finding shown as warnings; everything else (style, readability…) is a softer note. */
const WARNINGS = new Set(["Agreement", "BoundaryError", "Capitalization", "Eggcorn", "Grammar", "Malapropism", "Punctuation", "Repetition", "Usage", "WordChoice", "WordOrder"]);

/** Harper's spelling rules, switched off because macOS checks spelling (with your dictionary). */
const SPELLING_RULES = ["SpellCheck", "Misspell"];

let harper: Promise<WorkerLinter> | null = null;

/** One Harper for the whole app, set up the first time it's needed. */
function getHarper(): Promise<WorkerLinter> {
  harper ??= (async () => {
    const h = new WorkerLinter({ binary, dialect: Dialect.British });
    await h.setup();
    const config = await h.getLintConfig();
    for (const rule of SPELLING_RULES) if (rule in config) config[rule] = false;
    await h.setLintConfig(config);
    return h;
  })();
  return harper;
}

/**
 * Harper counts positions in characters, but JavaScript strings (and CodeMirror) count UTF-16
 * units, which differ after emoji and other characters outside the basic plane. Returns a
 * function from Harper's positions to CodeMirror's.
 */
export function charToUtf16(text: string): (char: number) => number {
  if (!/[\uD800-\uDBFF]/.test(text)) return (c) => c;
  const offsets: number[] = [];
  let unit = 0;
  for (const ch of text) {
    offsets.push(unit);
    unit += ch.length;
  }
  offsets.push(unit);
  return (c) => offsets[Math.min(c, offsets.length - 1)];
}

/**
 * Whether `pos` is on a Markdown heading line ("# …" to "###### …"). Headings here are often
 * lowercase on purpose, so Harper's capitalisation findings are dropped there.
 */
export function onHeading(text: string, pos: number): boolean {
  const start = text.lastIndexOf("\n", pos - 1) + 1;
  return /^#{1,6}\s/.test(text.slice(start, start + 8));
}

async function diagnostics(view: EditorView): Promise<Diagnostic[]> {
  const text = view.state.doc.toString();
  if (!text.trim()) return [];
  const h = await getHarper();
  const lints: Lint[] = await h.lint(text, { language: "markdown" });
  const pos = charToUtf16(text);
  // The document may have changed while Harper worked; drop findings that no longer fit.
  if (view.state.doc.toString() !== text) return [];
  const kept = lints.filter((lint) => !(lint.lint_kind() === "Capitalization" && onHeading(text, pos(lint.span().start))));
  return kept.map((lint) => {
    const span = lint.span();
    const from = pos(span.start);
    const to = pos(span.end);
    const actions: Action[] = lint.suggestions().map((s) => {
      const replacement = s.get_replacement_text();
      return {
        name: replacement ? `“${replacement}”` : "Remove",
        apply: (v, f, t) => v.dispatch({ changes: { from: f, to: t, insert: replacement } }),
      };
    });
    actions.push({
      name: "Ignore",
      apply: (v) => {
        h.ignoreLint(text, lint).then(() => forceLinting(v));
      },
    });
    return {
      from,
      to,
      severity: WARNINGS.has(lint.lint_kind()) ? "warning" : "info",
      source: lint.lint_kind_pretty(),
      message: lint.message(),
      actions,
    };
  });
}

/** The CodeMirror extension: wavy underlines, with fixes when you hover. */
export const grammar = linter(diagnostics, { delay: WAIT_MS });
