/**
 * @fileoverview Markdownコードフェンス内の描画言語を軽量に判定する。
 */

/**
 * MarkdownのコードフェンスにMermaid図が含まれるかを調べる。
 *
 * @param markdown - Mermaidコードフェンスの有無を調べるMarkdown本文。
 * @param maxBodyLength - Mermaidフェンス本文へ許可する最大文字数。
 * @returns Mermaid図のフェンスがある場合はtrue。
 */
export function hasMermaidFence(
  markdown: string,
  maxBodyLength = Number.POSITIVE_INFINITY,
): boolean {
  if (!/mermaid/i.test(markdown)) return false;

  let fenceCharacter: "`" | "~" | undefined;
  let fenceLength = 0;
  let mermaidBodyStart = -1;
  let lineStart = 0;
  while (lineStart <= markdown.length) {
    const lineFeed = markdown.indexOf("\n", lineStart);
    const lineEnd = lineFeed < 0 ? markdown.length : lineFeed;
    const line = markdown.slice(lineStart, lineEnd).replace(/\r$/, "");

    if (fenceCharacter) {
      const closingFence = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)?.[1];
      if (
        closingFence?.[0] === fenceCharacter &&
        closingFence.length >= fenceLength
      ) {
        if (
          mermaidBodyStart >= 0 &&
          lineStart - mermaidBodyStart <= maxBodyLength
        ) {
          return true;
        }
        fenceCharacter = undefined;
        fenceLength = 0;
        mermaidBodyStart = -1;
      }
    } else {
      const openingFence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
      if (openingFence) {
        const marker = openingFence[1];
        const info = openingFence[2];
        if (marker[0] === "`" && info.includes("`")) {
          lineStart = lineFeed < 0 ? markdown.length + 1 : lineFeed + 1;
          continue;
        }
        if (info.trimStart().split(/[ \t]/, 1)[0].toLowerCase() === "mermaid") {
          mermaidBodyStart = lineFeed < 0 ? markdown.length : lineFeed + 1;
        }
        fenceCharacter = marker[0] as "`" | "~";
        fenceLength = marker.length;
      }
    }

    if (lineFeed < 0) break;
    lineStart = lineFeed + 1;
  }

  return (
    mermaidBodyStart >= 0 &&
    markdown.length - mermaidBodyStart <= maxBodyLength
  );
}

/**
 * 本文中のMermaidコードフェンス1件の位置と中身。
 */
export interface MermaidFenceBlock {
  /** 開始フェンス行の先頭の文字位置。 */
  start: number;
  /**
   * 終了フェンス行の末尾（行末の改行の手前）の文字位置。終了フェンスのない（文書末まで続く）ブロックは、
   * 文書末の改行を含めない最後の行の末尾。`markdown.slice(start, end)` を置き換えても前後の改行は変わらない。
   */
  end: number;
  /**
   * プレビューの描画（marked）がMermaidへ渡す中身と同じ文字列。改行はLFにそろえ、
   * 開始フェンスの字下げと同じ数までの先頭空白を各行から取り除く。
   */
  source: string;
}

/**
 * 本文の最上位にあるMermaidコードフェンスを出現順に列挙する。
 * CommonMarkのフェンス規則（3文字以上の ` または ~、字下げ3まで、同じ文字で同じ長さ以上の終了フェンス、
 * バッククォートのフェンスの情報文字列にはバッククォートを含めない）に従い、別のフェンスの中にある ```mermaid は数えない。
 * 引用やリストの中のフェンスは対象外とする。引用の中のフェンスは行頭が `>` のため開始フェンスにならない。
 * リストの中のフェンスは、直前のリスト項目の内容の字下げ以上に字下げされた開始フェンスとして判定する（trackListContext）。
 * プレビューでは図として描かれるため、呼出元が図の数との一致で取り違えを検出する。
 * @param markdown - 対象のMarkdown本文。改行はLF・CRLF・CRのいずれも受け付ける。
 * @returns Mermaidフェンスの位置と中身の一覧。
 */
export function findMermaidFenceBlocks(markdown: string): MermaidFenceBlock[] {
  const blocks: MermaidFenceBlock[] = [];
  if (!/mermaid/i.test(markdown)) return blocks;
  const linePattern = /[^\r\n]*(?:\r\n|\r|\n|$)/g;
  let open:
    | { character: string; length: number; indent: number; start: number; mermaid: boolean; lines: string[] }
    | undefined;
  let lastContentEnd = 0;
  // リスト項目の文脈。内容の字下げ（マーカーの後の本文が始まる桁）と、直前の行が空行だったかを持つ。
  // 空行の後に内容の字下げより浅い行が来るとリストは終わる。空行のない浅い行は段落の継続（遅延継続行）として扱う。
  let listContentIndent: number | undefined;
  let previousBlank = false;
  for (let match = linePattern.exec(markdown); match && match.index < markdown.length; match = linePattern.exec(markdown)) {
    const raw = match[0];
    const line = raw.replace(/(?:\r\n|\r|\n)$/, "");
    const lineEnd = match.index + line.length;
    if (open) {
      const closing = /^( {0,3})(`{3,}|~{3,})[ \t]*$/.exec(line);
      if (closing && closing[2][0] === open.character && closing[2].length >= open.length) {
        if (open.mermaid) blocks.push({ start: open.start, end: lineEnd, source: open.lines.join("\n") });
        open = undefined;
      } else if (open.mermaid) {
        open.lines.push(stripFenceIndent(line, open.indent));
      }
    } else {
      const opening = /^( {0,3})(`{3,}|~{3,})(.*)$/.exec(line);
      if (opening && !(opening[2][0] === "`" && opening[3].includes("`"))) {
        const inList = listContentIndent !== undefined && opening[1].length >= listContentIndent;
        // リストの内容より浅い開始フェンスは段落の継続にならないため、リストを終わらせて最上位のフェンスになる。
        if (!inList) listContentIndent = undefined;
        open = {
          character: opening[2][0],
          length: opening[2].length,
          indent: opening[1].length,
          start: match.index,
          mermaid: !inList && opening[3].trimStart().split(/[ \t]/, 1)[0].toLowerCase() === "mermaid",
          lines: [],
        };
      } else {
        listContentIndent = trackListContext(line, listContentIndent, previousBlank);
      }
      previousBlank = /^[ \t]*$/.test(line);
    }
    lastContentEnd = lineEnd;
    if (!raw) break;
  }
  if (open?.mermaid) {
    // 終了フェンスがない場合、markedは文書末までを中身とする。文書末の改行で生じる空行は中身に含めない。
    blocks.push({ start: open.start, end: lastContentEnd, source: open.lines.join("\n") });
  }
  return blocks;
}

/**
 * Mermaidフェンスを1行の画像リンク（draw.io SVGへのリンク）へ置き換える文字列を作る。
 * フェンスは段落を途中で終わらせられるが、画像リンクの行はできないため、前後の行が空行でなければ
 * 空行を1つずつ補い、置き換えた画像が隣の段落に取り込まれないようにする。補う改行は隣の改行と同じ種類（CRLF/LF/CR）にする。
 * @param markdown - 本文。
 * @param block - 置き換えるフェンス（findMermaidFenceBlocks の結果）。
 * @param image - 画像リンクのMarkdown（改行を含まない1行）。
 * @returns `markdown.slice(block.start, block.end)` の代わりに入れる文字列。
 */
export function mermaidFenceReplacement(markdown: string, block: MermaidFenceBlock, image: string): string {
  const before = markdown.slice(0, block.start);
  const previousNewline = /(\r\n|\r|\n)$/.exec(before)?.[1];
  const previousLine = previousNewline ? /[^\r\n]*$/.exec(before.slice(0, -previousNewline.length))?.[0] ?? "" : "";
  const after = markdown.slice(block.end);
  const nextNewline = /^(\r\n|\r|\n)/.exec(after)?.[1];
  const nextLine = nextNewline ? /^[^\r\n]*/.exec(after.slice(nextNewline.length))?.[0] ?? "" : "";
  const prefix = previousNewline && /\S/.test(previousLine) ? previousNewline : "";
  const suffix = nextNewline && /\S/.test(nextLine) ? nextNewline : "";
  return `${prefix}${image}${suffix}`;
}

/**
 * フェンスの外の1行を読み、リスト項目の文脈を更新する。リストマーカーの行は新しい項目として内容の字下げを求め、
 * 内容の字下げ以上の行と、空行を挟まない行（遅延継続行）は同じ項目に留まる。空行の後の浅い行や区切り線はリストを終える。
 * 行頭が `>` の行（引用）も浅い行として扱う。引用の中のフェンスはもともと開始フェンスにならない。
 * @param line - 改行を除いた行。
 * @param current - 現在のリスト項目の内容の字下げ。リストの外なら undefined。
 * @param previousBlank - 直前の行が空行だったか。
 * @returns 更新後の内容の字下げ。リストの外なら undefined。
 */
function trackListContext(line: string, current: number | undefined, previousBlank: boolean): number | undefined {
  if (/^[ \t]*$/.test(line)) return current;
  if (/^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(line)) return undefined;
  const marker = /^( {0,3})([-+*]|\d{1,9}[.)])( {1,4}(?=\S)|[ \t]*$)/.exec(line);
  if (marker) return marker[1].length + marker[2].length + Math.max(1, marker[3].length);
  if (current === undefined) return undefined;
  const indent = /^ */.exec(line)?.[0].length ?? 0;
  if (indent >= current) return current;
  return previousBlank ? undefined : current;
}

/**
 * フェンス内の1行から、開始フェンスの字下げと同じ数までの先頭空白を取り除く（CommonMarkの規則）。
 * @param line - 改行を除いた行。
 * @param indent - 開始フェンスの字下げ（0から3）。
 * @returns 字下げを取り除いた行。
 */
function stripFenceIndent(line: string, indent: number): string {
  let index = 0;
  while (index < indent && line[index] === " ") index += 1;
  return line.slice(index);
}
