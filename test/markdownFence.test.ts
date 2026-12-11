/**
 * @fileoverview Mermaidコードフェンスの軽量検出と入れ子コード除外、および「draw.ioに変換」で本文のブロックを特定する列挙を検証する。
 */
import { describe, expect, it } from "vitest";
import { findMermaidFenceBlocks, hasMermaidFence, mermaidFenceReplacement } from "../src/shared/markdownFence";
import { highlightCode } from "../src/webview/markdown/codeHighlighter";
import { renderMarkdownUnsafe } from "../src/webview/markdown/markdownRendererCore";

describe("Mermaid code fence detection", () => {
  it.each([
    ["backtick fence", "```mermaid\ngraph LR\n  A --> B\n```"],
    ["uppercase language label", "```Mermaid\nflowchart TD\n  A --> B\n```"],
    ["tilde fence with options", "~~~mermaid\nflowchart LR\n~~~"],
    ["indented fence", "   ```mermaid\ngraph TD\n   ```"],
    ["long fence with CRLF", "````mermaid title\r\ngraph LR\r\n````\r\n"],
  ])("detects %s", (_label, markdown) => {
    expect(hasMermaidFence(markdown)).toBe(true);
  });

  it("detects a Mermaid fence when its body is within the preload limit", () => {
    expect(hasMermaidFence("```mermaid\nA-->B\n```", 96)).toBe(true);
  });

  it("does not select a Mermaid fence for preload when its body exceeds the limit", () => {
    const markdown = `\`\`\`mermaid\n${"A".repeat(97)}\n\`\`\``;

    expect(hasMermaidFence(markdown, 96)).toBe(false);
    expect(hasMermaidFence(markdown)).toBe(true);
  });

  it.each([
    ["plain text", "A Mermaid diagram is discussed here."],
    ["inline code", "Use `mermaid` as the language label."],
    ["another language", "```yaml\nmermaid: true\n```"],
    ["nested fence in a longer code fence", "````markdown\n```mermaid\ngraph LR\n```\n````"],
    ["backtick in backtick fence info", "```md` text\nmermaid\n```"],
  ])("ignores %s", (_label, markdown) => {
    expect(hasMermaidFence(markdown)).toBe(false);
  });
});

/**
 * プレビューの描画が図へ渡すMermaidソースを、描画結果の data-mermaid-source 属性から出現順に取り出す。
 * 「draw.ioに変換」ボタンはこのソースで本文のフェンスを探すため、findMermaidFenceBlocks と一致する必要がある。
 * @param markdown - 描画するMarkdown本文。
 * @returns 描画された図のソースの一覧。
 */
function renderedMermaidSources(markdown: string): string[] {
  const html = renderMarkdownUnsafe(
    markdown,
    { remoteImagesEnabled: false, language: "ja", renderFormat: "markdown" },
    highlightCode,
  );
  return Array.from(
    html.matchAll(/data-mermaid-source="([^"]*)"/g),
    /**
     * 属性値を復号する。
     * @param match - 属性の一致。
     * @returns 図のソース。
     */
    (match) => decodeURIComponent(match[1].replace(/&amp;/g, "&").replace(/&quot;/g, '"')),
  );
}

describe("Mermaid fence blocks for the draw.io conversion", () => {
  /** 置き換え範囲はフェンス行の先頭から終了フェンス行の末尾までで、前後の改行を含めない。 */
  it("returns the range of each fence without the surrounding line breaks", () => {
    const markdown = "# Title\r\n\r\n```mermaid\r\ngraph LR\r\n  A --> B\r\n```\r\n\r\nafter\r\n";
    const [block] = findMermaidFenceBlocks(markdown);

    expect(block.source).toBe("graph LR\n  A --> B");
    expect(markdown.slice(block.start, block.end)).toBe("```mermaid\r\ngraph LR\r\n  A --> B\r\n```");
    expect(markdown.slice(0, block.start) + "X" + markdown.slice(block.end)).toBe("# Title\r\n\r\nX\r\n\r\nafter\r\n");
  });

  /** 同じソースの図が複数あっても出現順で区別でき、別の言語・入れ子のフェンスは数えない。 */
  it("lists Mermaid fences in order and skips other or nested fences", () => {
    const markdown = [
      "```mermaid", "A-->B", "```",
      "````markdown", "```mermaid", "X-->Y", "```", "````",
      "~~~mermaid", "A-->B", "~~~",
      "```js", "mermaid()", "```",
    ].join("\n");
    const blocks = findMermaidFenceBlocks(markdown);

    expect(blocks.map((block) => block.source)).toEqual(["A-->B", "A-->B"]);
    expect(markdown.slice(blocks[1].start, blocks[1].end)).toBe("~~~mermaid\nA-->B\n~~~");
  });

  /** 終了フェンスがない場合は文書末までを中身とし、文書末の改行は置き換え範囲に含めない。 */
  it("treats an unclosed fence as running to the end of the document", () => {
    const markdown = "text\n\n```mermaid\nA-->B\n";
    const [block] = findMermaidFenceBlocks(markdown);

    expect(block.source).toBe("A-->B");
    expect(markdown.slice(block.end)).toBe("\n");
  });

  /**
   * リスト項目の中身として字下げされたフェンスは変換の対象にしない（置き換えるとリストの構造が崩れるため）。
   * リストの後でも、空行の後の字下げのないフェンスや、内容の字下げより浅いフェンスは最上位として扱う。
   */
  it.each([
    ["bullet item", "- item\n  ```mermaid\n  graph TD\n  A-->B\n  ```\n- next\n", 0],
    ["ordered item", "1. item\n   ```mermaid\n   graph TD\n   ```\n", 0],
    ["item after a blank line", "- item\n\n  ```mermaid\n  graph TD\n  ```\n", 0],
    ["nested item", "- a\n  - b\n    ```mermaid\n    graph TD\n    ```\n", 0],
    ["fence right after a list", "- item\n```mermaid\ngraph TD\n```\n", 1],
    ["fence after a list and a blank line", "- item\n\n```mermaid\ngraph TD\n```\n", 1],
    ["indented fence after the list ended", "- item\n\npara\n\n  ```mermaid\n  graph TD\n  ```\n", 1],
  ])("skips Mermaid fences inside list items (%s)", (_name, markdown, count) => {
    expect(findMermaidFenceBlocks(markdown)).toHaveLength(count);
  });

  /**
   * 置き換えた画像の行が隣の段落に取り込まれないよう、隣が空行でなければ空行を補う。
   * 補った本文をプレビューの描画にかけ、画像が独立した段落になることまで確かめる。
   */
  it.each([
    ["paragraphs on both sides", "before\n```mermaid\nA-->B\n```\nafter\n", "before\n\n![d](p.svg)\n\nafter\n"],
    ["blank lines already present", "before\n\n```mermaid\nA-->B\n```\n\nafter\n", "before\n\n![d](p.svg)\n\nafter\n"],
    ["CRLF document", "before\r\n```mermaid\r\nA-->B\r\n```\r\nafter", "before\r\n\r\n![d](p.svg)\r\n\r\nafter"],
    ["start and end of the document", "```mermaid\nA-->B\n```", "![d](p.svg)"],
  ])("keeps the replaced image in its own paragraph (%s)", (_name, markdown, expected) => {
    const [block] = findMermaidFenceBlocks(markdown);
    const replaced = markdown.slice(0, block.start) + mermaidFenceReplacement(markdown, block, "![d](p.svg)") + markdown.slice(block.end);

    expect(replaced).toBe(expected);
    const html = renderMarkdownUnsafe(replaced, { remoteImagesEnabled: false, language: "ja", renderFormat: "markdown" }, highlightCode);
    expect(html).not.toMatch(/before\s*<img|<img[^>]*>\s*after/);
  });

  /** 本文にMermaidのフェンスがなければ空の一覧を返す。 */
  it("returns an empty list for documents without Mermaid fences", () => {
    expect(findMermaidFenceBlocks("")).toEqual([]);
    expect(findMermaidFenceBlocks("Mermaid is mentioned only in prose.")).toEqual([]);
  });

  /**
   * 字下げ・長いフェンス・情報文字列・空行・CRLF・終了フェンスなしの各書き方で、
   * プレビューが図へ渡すソースと一致する（一致しないとボタンから本文のブロックを特定できない）。
   */
  it.each([
    ["plain fence", "```mermaid\ngraph TD\n  A --> B\n```\n"],
    ["indented fence", "  ```mermaid\n  graph TD\n    A --> B\n   C\n  ```\n"],
    ["tilde fence with info", "~~~~Mermaid title\nsequenceDiagram\n\n  A->>B: hi\n~~~~\n"],
    ["CRLF line breaks", "```mermaid\r\npie\r\n  \"a\" : 1\r\n```\r\n"],
    ["unclosed fence", "intro\n\n```mermaid\nA-->B\n  C-->D\n"],
    ["two identical diagrams", "```mermaid\nA-->B\n```\n\n```mermaid\nA-->B\n```\n"],
  ])("matches the preview source for %s", (_label, markdown) => {
    expect(findMermaidFenceBlocks(markdown).map((block) => block.source)).toEqual(
      renderedMermaidSources(markdown),
    );
  });
});
