import { describe, expect, it } from "vitest";
import MarkdownIt from "markdown-it";
import { caption, imageSrc, setVaultRoot, withImages } from "./images";

const file = (path: string) => `asset://${path}`;

describe("where an image is loaded from", () => {
  setVaultRoot("/notes/");

  it("uses web addresses and data as they are", () => {
    expect(imageSrc("https://example.com/a.png", null, file)).toBe("https://example.com/a.png");
    expect(imageSrc("data:image/png;base64,xyz", null, file)).toBe("data:image/png;base64,xyz");
    expect(imageSrc("//cdn.example.com/a.png", null, file)).toBe("https://cdn.example.com/a.png");
  });

  it("finds a note's relative image in the notes folder", () => {
    expect(imageSrc("diagram.png", null, file)).toBe("asset:///notes/diagram.png");
    expect(imageSrc("./images/a%20b.png", null, file)).toBe("asset:///notes/images/a b.png");
    expect(imageSrc("<./my diagram.png>", null, file)).toBe("asset:///notes/my diagram.png");
  });

  it("takes absolute paths as they are", () => {
    expect(imageSrc("/Users/me/Pictures/x.jpg", null, file)).toBe("asset:///Users/me/Pictures/x.jpg");
    expect(imageSrc("file:///Users/me/x%20y.jpg", null, file)).toBe("asset:///Users/me/x y.jpg");
  });

  it("finds an article's relative image from the article's address", () => {
    expect(imageSrc("/img/a.png", "https://blog.example.com/2026/post/", file)).toBe("https://blog.example.com/img/a.png");
    expect(imageSrc("a.png", "https://blog.example.com/2026/post/", file)).toBe("https://blog.example.com/2026/post/a.png");
  });

  it("is used by rendered Markdown, which loads images lazily", () => {
    const md = withImages(new MarkdownIt());
    expect(md.render("![a diagram](https://e.org/a.png)")).toContain('loading="lazy"');
    expect(withImages(new MarkdownIt(), () => "https://x.org/p/").render("![x](a.png)")).toContain('src="https://x.org/p/a.png"');
  });

  it("captions an image alone in its paragraph, numbering them from 1 in each text", () => {
    const md = withImages(new MarkdownIt());
    const text = '![first](https://e.org/a.png)\n\nSome text with ![a badge](https://e.org/b.png) in it.\n\n![second](https://e.org/c.png "The tooltip")\n';
    const html = md.render(text);
    expect(html).toContain('<span class="figure-caption">Figure 1: first</span>');
    expect(html).toContain('<span class="figure-caption">Figure 2: The tooltip</span>');
    expect(html.match(/figure-caption/g)).toHaveLength(2);
    // A second text starts again at 1.
    expect(md.render("![again](https://e.org/a.png)")).toContain("Figure 1: again");
  });
});

describe("captions", () => {
  it("use the title, else the alt text, else just the number", () => {
    expect(caption(3, "The tooltip", "alt text")).toBe("Figure 3: The tooltip");
    expect(caption(1, "", "  configurations of\n firm ")).toBe("Figure 1: configurations of firm");
    expect(caption(2, "", "")).toBe("Figure 2");
  });
});
