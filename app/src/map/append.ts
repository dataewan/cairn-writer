// Linking from the Map to a note that isn't open in the editor: the link goes at the end of
// the centre note, as a list item, so links added this way collect together.

/** `text` with a link to `id` added at the end, as a list item after any list items already there. */
export function appendLink(text: string, id: string, title: string): string {
  const line = `- [${title}](./${id}.md)`;
  const body = text.replace(/\s+$/, "");
  if (!body) return `${line}\n`;
  const last = body.slice(body.lastIndexOf("\n") + 1);
  return `${body}${/^\s*[-*+] /.test(last) ? "\n" : "\n\n"}${line}\n`;
}
