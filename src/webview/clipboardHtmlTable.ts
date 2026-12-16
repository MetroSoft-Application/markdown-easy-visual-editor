/**
 * @fileoverview WebviewのHTMLクリップボード表を、セル境界とセル内改行を保つ文字列行列へ変換する。
 * DOMParserでHTMLを不活性に解析し、HTML表を含まない場合はundefinedを返す。
 */

/**
 * HTMLクリップボード表を、Excelのセル境界とセル内改行を保つ行列へ変換する。
 * @param html - Excelなどがクリップボードへ格納したHTML断片。
 * @returns 表のセル行列。HTMLに表がない場合はundefined。
 */
export function readClipboardHtmlTable(html: string): string[][] | undefined {
  if (!html) return undefined;
  const table = new DOMParser().parseFromString(html, "text/html").querySelector("table");
  if (!table) return undefined;

  /**
   * HTMLセル内の明示改行を保ち、Excelが示す連続空白を通常の空白へ復元する。
   * @param nodes - セルまたは子要素のDOMノード一覧。
   * @returns 改行を保持したセル本文。
   */
  function readNodes(nodes: NodeListOf<ChildNode>): string {
    const children = Array.from(nodes);
    let value = "";
    children.forEach(
    /**
     * @param node - HTMLセル内でソース順に処理する子ノード。
     * @param index - ブロック要素の後に改行を補う位置かを判定する子ノード番号。
     */
    (node, index) => {
      if (node.nodeType === Node.TEXT_NODE) {
        let text = node.textContent ?? "";
        // ExcelのHTML形式では<br>後に整形用改行と4空白が入るため、その接頭部だけを除く。
        if (value.endsWith("\n")) {
          const indentation = text.match(/^(?:\r\n|\r|\n) {4}/);
          if (indentation) text = text.slice(indentation[0].length);
        }
        value += text;
        return;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) return;

      const element = node as Element;
      if (element.tagName === "BR") {
        value += "\n";
        return;
      }
      if (element.tagName === "SCRIPT" || element.tagName === "STYLE") return;
      if (element.tagName === "SPAN" && /mso-spacerun\s*:\s*yes/i.test(element.getAttribute("style") ?? "")) {
        // mso-spacerunは連続する通常空白を改行不可空白で表すため、セル文字列の空白へ戻す。
        value += (element.textContent ?? "").replace(/\u00a0/g, " ");
        return;
      }

      const isBlock = element.tagName === "DIV" || element.tagName === "P";
      if (isBlock && value && !value.endsWith("\n")) value += "\n";
      value += readNodes(element.childNodes);
      if (isBlock && index < children.length - 1 && !value.endsWith("\n")) value += "\n";
    });
    return value;
  }

  const tableRows = Array.from(table.rows);
  /** 行グループごとの末尾行を記録し、rowspan=0も同じグループ内で展開する。 */
  const rowGroupEnds = new Map<Element, number>();
  for (let rowIndex = 0; rowIndex < tableRows.length; rowIndex += 1) {
    rowGroupEnds.set(tableRows[rowIndex].parentElement ?? table, rowIndex);
  }
  /** セル結合が占有する列と、占有が続く末尾行を記録する。 */
  const rowSpans = new Map<number, number>();
  const rows: string[][] = [];
  for (let rowIndex = 0; rowIndex < tableRows.length; rowIndex += 1) {
    const rowElement = tableRows[rowIndex];
    const rowGroup = rowElement.parentElement ?? table;
    const rowGroupEnd = rowGroupEnds.get(rowGroup) ?? rowIndex;
    for (const [column, lastRow] of rowSpans) {
      if (lastRow < rowIndex) rowSpans.delete(column);
    }

    const cells: string[] = [];
    let column = 0;
    for (const cell of Array.from(rowElement.cells)) {
      const columnSpan = Math.max(1, cell.colSpan);
      let overlapsRowSpan = true;
      while (overlapsRowSpan) {
        overlapsRowSpan = false;
        for (let offset = 0; offset < columnSpan; offset += 1) {
          if (rowSpans.has(column + offset)) {
            const occupiedColumn = column + offset;
            while (cells.length <= occupiedColumn) cells.push("");
            column = occupiedColumn + 1;
            overlapsRowSpan = true;
            break;
          }
        }
      }

      const requestedRows = cell.rowSpan === 0
        ? rowGroupEnd - rowIndex + 1
        : Math.max(1, cell.rowSpan);
      const lastRow = Math.min(rowGroupEnd, rowIndex + requestedRows - 1);
      for (let offset = 0; offset < columnSpan; offset += 1) {
        const spanColumn = column + offset;
        cells[spanColumn] = offset === 0 ? readNodes(cell.childNodes) : "";
        if (lastRow > rowIndex) rowSpans.set(spanColumn, lastRow);
      }
      column += columnSpan;
    }

    for (const spanColumn of rowSpans.keys()) {
      while (cells.length <= spanColumn) cells.push("");
    }
    rows.push(cells);
  }
  return rows.some(
  /**
   * @param row - 読み取った表の行。
   * @returns セルが1個以上ある場合はtrue。
   */
  (row) => row.length > 0) ? rows : undefined;
}
