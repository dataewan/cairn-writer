// Images in Markdown, wherever it's shown: the editor, previews and cards, and Reader articles.
// A web address is used as it is. A relative one is found from where the text came from: a
// note's folder (the vault) through Tauri's asset protocol, or an article's own address.
import { Facet } from "@codemirror/state";
import { convertFileSrc } from "@tauri-apps/api/core";
import type { RenderRule } from "markdown-it/lib/renderer.mjs";

let vaultRoot = "";

/** The notes folder, which relative image paths in notes and drafts start from. */
export function setVaultRoot(root: string) {
  vaultRoot = root.replace(/\/+$/, "");
}

/**
 * Where to load an image from. `base` is a web address (an article's) or a folder; with none,
 * the notes folder. `toFile` turns a file path into something the window can load.
 */
export function imageSrc(src: string, base: string | null = null, toFile: (path: string) => string = convertFileSrc): string {
  const s = src.trim().replace(/^<(.*)>$/, "$1");
  if (/^(https?:|data:|blob:|asset:)/i.test(s)) return s;
  if (s.startsWith("//")) return `https:${s}`;
  const from = base ?? vaultRoot;
  if (/^https?:/i.test(from)) {
    try {
      return new URL(s, from).href;
    } catch {
      return s;
    }
  }
  if (s.startsWith("file://")) return toFile(decodeURI(s.slice(7)));
  if (s.startsWith("/")) return toFile(decodeURI(s));
  if (!from) return s;
  // "./a b.png", "images/a%20b.png": decoded, and joined to the folder without "./" or "../" steps.
  const parts = from.split("/");
  for (const part of safeDecode(s).split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return toFile(parts.join("/"));
}

function safeDecode(s: string): string {
  try {
    return decodeURI(s);
  } catch {
    return s;
  }
}

/**
 * The caption under an image that has a line (or paragraph) to itself: its number in the text,
 * then its title (the tooltip, `![alt](src "title")`), or its alt text if it has no title.
 */
export function caption(n: number, title: string, alt: string): string {
  const text = (title.trim() || alt.trim()).replace(/\s+/g, " ");
  return text ? `Figure ${n}: ${text}` : `Figure ${n}`;
}

/** Where images in an editor's text are found from: an article's address; the vault if not given. */
export const imageBase = Facet.define<string | null, string | null>({ combine: (values) => values[values.length - 1] ?? null });

/** Images always show, even where the cursor is: for text that's read, not edited (Reader articles). */
export const imagesAlways = Facet.define<boolean, boolean>({ combine: (values) => values.some(Boolean) });

/** Makes a markdown-it renderer load images from the right place, lazily, and fit them to the width. */
export function withImages<T extends { renderer: { rules: { image?: RenderRule } }; utils: { escapeHtml: (s: string) => string } }>(md: T, base: () => string | null = () => null): T {
  const render: RenderRule = md.renderer.rules.image ?? ((tokens, i, options, _env, self) => self.renderToken(tokens, i, options));
  const rule: RenderRule = (tokens, i, options, env, self) => {
    const token = tokens[i];
    token.attrSet("src", imageSrc(token.attrGet("src") ?? "", base()));
    token.attrSet("loading", "lazy");
    const html = render(tokens, i, options, env, self);
    // Alone in its paragraph (spaces and line breaks aside), it gets a numbered caption. The count
    // lives in this render's env, so it starts again at 1 for each text rendered.
    const alone = tokens.every((t, j) => j === i || t.type === "softbreak" || t.type === "hardbreak" || (t.type === "text" && !t.content.trim()));
    if (!alone || !env || typeof env !== "object") return html;
    env.figures = (env.figures ?? 0) + 1;
    const text = caption(env.figures, token.attrGet("title") ?? "", self.renderInlineAsText(token.children ?? [], options, env));
    return `${html}<span class="figure-caption">${md.utils.escapeHtml(text)}</span>`;
  };
  md.renderer.rules.image = rule;
  return md;
}
