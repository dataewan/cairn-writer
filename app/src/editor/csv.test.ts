import { describe, expect, it } from "vitest";
import { parseTable, tableAt, toMarkdownTable } from "./csv";

describe("pasting CSV as a table", () => {
  it("reads cells copied from a spreadsheet (tab-separated)", () => {
    expect(parseTable("Name\tAge\nAda\t36\nAlan\t41\n")).toEqual([
      ["Name", "Age"],
      ["Ada", "36"],
      ["Alan", "41"],
    ]);
  });

  it("reads CSV, with quoted fields holding commas, quotes and new lines", () => {
    expect(parseTable('city,note\r\n"Paris, France","the ""city of light"""\nLeeds,"two\nlines"')).toEqual([
      ["city", "note"],
      ["Paris, France", 'the "city of light"'],
      ["Leeds", "two\nlines"],
    ]);
  });

  it("reads semicolon-separated values", () => {
    expect(parseTable("a;b\n1;2")).toEqual([
      ["a", "b"],
      ["1", "2"],
    ]);
  });

  it("leaves ordinary text alone", () => {
    expect(parseTable("Hello, world")).toBeNull();
    expect(parseTable("First, a thought.\nThen another line, with two, commas.")).toBeNull();
    expect(parseTable("| a | b |\n| - | - |")).toBeNull();
    expect(parseTable('a,"open\nb,c')).toBeNull();
  });

  it("makes a Markdown table, lined up, with numbers right-aligned and pipes escaped", () => {
    expect(
      toMarkdownTable([
        ["Item", "Cost"],
        ["Tea | coffee", "£3.50"],
        ["Cake", "12"],
      ]),
    ).toBe(["| Item          |  Cost |", "| ------------- | ----: |", "| Tea \\| coffee | £3.50 |", "| Cake          |    12 |"].join("\n"));
  });

  it("puts new lines in a cell as <br>", () => {
    expect(toMarkdownTable([["a", "b"], ["two\nlines", "x"]])).toContain("two<br>lines");
  });

  it("stands the table apart from the text around it", () => {
    expect(tableAt("", 0, "T")).toBe("T\n");
    expect(tableAt("Intro", 5, "T")).toBe("\n\nT\n");
    expect(tableAt("Intro\n", 6, "T")).toBe("\nT\n");
    expect(tableAt("Intro\n\nMore", 7, "T")).toBe("T\n\n");
    expect(tableAt("Intro\n\n\nMore", 7, "T")).toBe("T\n");
  });
});
