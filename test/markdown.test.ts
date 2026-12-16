/**
 * @fileoverview Markdown編集コマンド、表とTSVの変換、目次移動、診断、リソース抽出の境界条件を検証する。
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    clearBlockFormatting,
    clearInlineFormatting,
    collectLocalResourceReferences,
    collectDiagnostics,
    createTableMarkdown,
    applyMarkdownTableAction,
    applyMarkdownTableRows,
    applyMarkdownTableTsv,
    canMoveOutlineSection,
    formatMarkdown,
    getOutline,
    moveOutlineSection,
    indentSelectedLines,
    imageMarkdown,
    isMarkdownCodeFencePosition,
    isMarkdownTableClipboard,
    markdownTableToTsv,
    prefixOrderedList,
    prefixSelectedLines,
    splitMarkdownBlocks,
    summarizeDiagnostics,
    wordStats,
    wrapSelection
} from '../src/shared/markdown';

describe('Markdown source editing',
    () => {
        it('wraps only the selected text',
            () => {
                const result = wrapSelection('alpha beta', { from: 6, to: 10 }, '**');
                expect(result.text).toBe('alpha **beta**');
                expect(result.selection).toEqual({ from: 8, to: 12 });
            });

        it('separates inline formatting from adjacent text with half-width spaces',
            () => {
                const result = wrapSelection('前後の文字列', { from: 2, to: 4 }, '**');
                expect(result.text).toBe('前後 **の文** 字列');
                expect(result.selection).toEqual({ from: 5, to: 7 });
            });

        it('toggles line prefixes as one edit',
            () => {
                const quoted = prefixSelectedLines('a\nb', { from: 0, to: 3 }, '> ');
                expect(quoted.text).toBe('> a\n> b');
                expect(prefixSelectedLines(quoted.text, quoted.selection, '> ').text).toBe('a\nb');
                expect(prefixSelectedLines('item', { from: 2, to: 2 }, '- ').text).toBe('- item');
                expect(prefixSelectedLines('- first\nsecond', { from: 0, to: 14 }, '- ').text).toBe('- first\n- second');
                expect(prefixSelectedLines('', { from: 0, to: 0 }, '- ').text).toBe('- ');
                expect(prefixSelectedLines('item\n', { from: 5, to: 5 }, '- ').text).toBe('item\n- ');
            });

        it('keeps caret-only bullet, task, and quote actions on the current line',
            () => {
                for (const prefix of ['- ', '- [ ] ', '> ']) {
                    let source = 'line 14\n\nline 16';
                    let selection = { from: 3, to: 3 };
                    for (let index = 0; index < 3; index += 1) {
                        const edit = prefixSelectedLines(source, selection, prefix);
                        source = edit.text;
                        selection = edit.selection;
                        expect(selection.from).toBe(selection.to);
                    }
                    expect(source).toContain(`${prefix}line 14`);
                    expect(source).toContain('\n\nline 16');
                }
            });

        it('adds indentation without toggling existing indentation',
            () => {
                expect(indentSelectedLines('item', { from: 0, to: 4 }).text).toBe('  item');
                expect(indentSelectedLines('  item', { from: 0, to: 6 }).text).toBe('    item');
                expect(indentSelectedLines('a\n  b', { from: 0, to: 5 }).text).toBe('  a\n    b');
            });

        it('keeps a caret-only indent on one line across repeated actions',
            () => {
                let source = 'line 14\n\nline 16';
                let selection = { from: 3, to: 3 };
                for (let index = 0; index < 3; index += 1) {
                    const edit = indentSelectedLines(source, selection);
                    source = edit.text;
                    selection = edit.selection;
                }
                expect(source).toBe('      line 14\n\nline 16');
                expect(selection.from).toBe(selection.to);
            });

        it('keeps multi-line selection endpoints stable across repeated indentation',
            () => {
                let source = 'alpha\nbeta\ngamma';
                let selection = { from: 2, to: 8 };
                for (let index = 0; index < 3; index += 1) {
                    const edit = indentSelectedLines(source, selection);
                    source = edit.text;
                    selection = edit.selection;
                    expect(source.split('\n')[2]).toBe('gamma');
                }
                expect(source).toBe('      alpha\n      beta\ngamma');
                expect(selection).toEqual({ from: 8, to: 20 });
            });

        it('keeps multi-line selection endpoints stable for list actions',
            () => {
                let source = 'alpha\nbeta\ngamma';
                let selection = { from: 2, to: 8 };
                for (let index = 0; index < 3; index += 1) {
                    const edit = prefixSelectedLines(source, selection, '- ');
                    source = edit.text;
                    selection = edit.selection;
                    expect(source.split('\n')[2]).toBe('gamma');
                }
                expect(source).toBe('- alpha\n- beta\ngamma');
                expect(selection).toEqual({ from: 4, to: 12 });
            });

        it('keeps multi-line selection endpoints for quote, task, and numbered lists',
            () => {
                const cases = [
                    { prefix: '> ', expected: { from: 4, to: 12 }, expectedText: '> alpha\n> beta\ngamma' },
                    { prefix: '- [ ] ', expected: { from: 8, to: 20 }, expectedText: '- [ ] alpha\n- [ ] beta\ngamma' }
                ];
                for (const item of cases) {
                    let source = 'alpha\nbeta\ngamma';
                    let selection = { from: 2, to: 8 };
                    for (let index = 0; index < 3; index += 1) {
                        const edit = prefixSelectedLines(source, selection, item.prefix);
                        source = edit.text;
                        selection = edit.selection;
                    }
                    expect(source).toBe(item.expectedText);
                    expect(selection).toEqual(item.expected);
                }

                let source = 'alpha\nbeta\ngamma';
                let selection = { from: 2, to: 8 };
                for (let index = 0; index < 3; index += 1) {
                    const edit = prefixOrderedList(source, selection);
                    source = edit.text;
                    selection = edit.selection;
                }
                expect(source).toBe('1. alpha\n2. beta\ngamma');
                expect(selection).toEqual({ from: 5, to: 14 });
            });

        it('applies numbered lists at the caret and numbers selected lines',
            () => {
                expect(prefixOrderedList('alpha', { from: 2, to: 2 }).text).toBe('1. alpha');
                expect(prefixOrderedList('alpha\nbeta', { from: 0, to: 10 }).text).toBe('1. alpha\n2. beta');
                expect(prefixOrderedList('1. alpha\n2. beta', { from: 4, to: 4 }).text).toBe('alpha\n2. beta');
                expect(prefixOrderedList('', { from: 0, to: 0 }).text).toBe('1. ');
                expect(prefixOrderedList('item\n', { from: 5, to: 5 }).text).toBe('item\n1. ');
            });

        it('keeps caret-only numbered-list actions on the current line',
            () => {
                let source = 'line 14\n\nline 16';
                let selection = { from: 3, to: 3 };
                for (let index = 0; index < 3; index += 1) {
                    const edit = prefixOrderedList(source, selection);
                    source = edit.text;
                    selection = edit.selection;
                    expect(selection.from).toBe(selection.to);
                }
                expect(source).toBe('1. line 14\n\nline 16');
            });

        it('clears inline formatting without removing link targets',
            () => {
                const source = '**太字**と[~~リンク~~](https://example.com/a_b)';
                const result = clearInlineFormatting(source, { from: 0, to: source.length });
                expect(result.text).toBe('太字と[リンク](https://example.com/a_b)');
            });

        it('clears heading, quote and list prefixes',
            () => {
                const source = '# 見出し\n> 引用\n- [ ] タスク';
                expect(clearBlockFormatting(source, { from: 0, to: source.length }).text).toBe('見出し\n引用\nタスク');
            });

        it('does not alter block formatting without a selection',
            () => {
                const source = '# 見出し';
                expect(clearBlockFormatting(source, { from: 3, to: 3 }).text).toBe(source);
            });

        it('turns a fenced code block into a paragraph',
            () => {
                const source = '```ts\nconst value = 1;\n```';
                expect(clearBlockFormatting(source, { from: 0, to: source.length }).text).toBe('const value = 1;');
            });
    });

describe('Markdown structures',
    () => {
        it('creates a valid GFM table',
            () => {
                expect(createTableMarkdown(3, 2)).toBe('| 列1 | 列2 |\n| --- | --- |\n|  |  |\n|  |  |');
            });

        /** 以前の50行・20列を超える表を、指定寸法のまま生成できることを確認する。 */
        it('creates a table with more than 50 rows and 20 columns without truncating dimensions',
            () => {
                const table = createTableMarkdown(51, 21);
                const lines = table.split('\n');
                const cells = lines[0].split('|').slice(1, -1);

                expect(lines).toHaveLength(52);
                expect(cells).toHaveLength(21);
                expect(lines.at(-1)).toBe(`| ${Array.from({ length: 21 }, () => '').join(' | ')} |`);
            });

        it('edits the selected Markdown table row and column',
            () => {
                const source = '| A | B |\n| --- | --- |\n| 1 | 2 |';
                const cell = source.indexOf('1');
                expect(applyMarkdownTableAction(source, { from: cell, to: cell }, 'rowAfter')?.text).toBe(
                    '| A | B |\n| --- | --- |\n| 1 | 2 |\n|  |  |'
                );
                expect(applyMarkdownTableAction(source, { from: source.indexOf('B'), to: source.indexOf('B') }, 'alignCenter')?.text).toBe(
                    '| A | B |\n| --- | :---: |\n| 1 | 2 |'
                );
            });

        it('adds a named header when inserting a table column',
            () => {
                const source = '| A | B |\n| --- | --- |\n| 1 | 2 |';
                const cell = source.indexOf('2');
                expect(applyMarkdownTableAction(source, { from: cell, to: cell }, 'colAfter', { headerName: '合計' })?.text).toBe(
                    '| A | B | 合計 |\n| --- | --- | --- |\n| 1 | 2 |  |'
                );
            });

        it('pads table columns with half-width spaces',
            () => {
                const source = '| Name | Value |\n| --- | --- |\n| A | 100 |\n| Longer | 2 |';
                const cell = source.indexOf('100');
                expect(applyMarkdownTableAction(source, { from: cell, to: cell }, 'alignColumns')?.text).toBe(
                    '| Name   | Value |\n| ---    | ---   |\n| A      | 100   |\n| Longer | 2     |'
                );
            });

        it('aligns full-width table cells and separator pipes by display width',
            () => {
                const source = '| \u9805\u76ee | \u5024 |\n| --- | --- |\n| \u9577\u3044\u540d\u524d | 1 |';
                const cell = source.indexOf('1');
                const aligned = applyMarkdownTableAction(source, { from: cell, to: cell }, 'alignColumns')?.text;
                const lines = aligned?.split('\n') ?? [];


                const pipeColumns = /**
     * Markdown表の行に含まれる各セル区切りの文字位置を返す。
     * @param line セル区切り位置を調べるMarkdown表の行。
     * @returns 行頭から数えた縦棒の文字位置一覧。
     */ (line: string): number[] => {
                        let column = 0;
                        const positions: number[] = [];
                        for (const character of line) {
                            if (character === '|') positions.push(column);
                            column += character.codePointAt(0)! > 0xff ? 2 : 1;
                        }
                        return positions;
                    };
                expect(new Set(lines.map(
                    (line) => pipeColumns(line)[1])).size).toBe(1);
                expect(new Set(lines.map(
                    (line) => pipeColumns(line)[2])).size).toBe(1);
            });

        it('promotes a selected data row to the Markdown table header',
            () => {
                const source = '| A | B |\n| --- | --- |\n| 1 | 2 |';
                const cell = source.indexOf('1');
                expect(applyMarkdownTableAction(source, { from: cell, to: cell }, 'header')?.text).toBe(
                    '| 1 | 2 |\n| --- | --- |\n| A | B |'
                );
            });

        it('pastes quoted TSV into the selected cell and preserves the surrounding Markdown',
            () => {
                const source = '前\r\n| H1 | H2 |\r\n| --- | --- |\r\n| old | old2 |\r\n後';
                const cell = source.indexOf('old');
                const edit = applyMarkdownTableTsv(source, { from: cell, to: cell }, 'A|B\t日本語\r\n"複数\n行"\t絵文字✅');
                expect(edit?.text).toBe('前\r\n| H1 | H2 |\r\n| --- | --- |\r\n| A\\|B | 日本語 |\r\n| 複数<br>行 | 絵文字✅ |\r\n後');
            });

        it('pastes multiline cells from HTML rows without quoted TSV fields',
            () => {
                const rows = [
                    ['ID', 'Notes', 'Status'],
                    ['A-01', 'first line\nsecond line\n\nfourth line', 'open'],
                    ['A-02', '\nstarts here\n\nends here\n', 'closed']
                ];
                const edit = applyMarkdownTableRows('', { from: 0, to: 0 }, rows);

                expect(edit?.text).toBe(
                    '| ID | Notes | Status |\n| --- | --- | --- |\n| A-01 | first line<br>second line<br><br>fourth line | open |\n| A-02 | <br>starts here<br><br>ends here<br> | closed |'
                );
            });

        it('recognizes tab-separated clipboard text when non-table HTML is also present',
            () => {
                const html = '<p>formatted text</p>';
                const tsv = 'Header\tValue\r\n"first\nsecond"\t42';
                expect(isMarkdownTableClipboard(html, tsv, [])).toBe(true);
                expect(isMarkdownTableClipboard(html, 'formatted text', [])).toBe(false);
                expect(isMarkdownTableClipboard('', 'Header\tValue', ['text/tsv'])).toBe(true);
                expect(isMarkdownTableClipboard('<table><tr><td>one</td></tr></table>', 'one', [])).toBe(true);
                expect(applyMarkdownTableTsv('', { from: 0, to: 0 }, tsv)?.text).toBe(
                    '| Header | Value |\n| --- | --- |\n| first<br>second | 42 |'
                );
            });

        /** TSV貼り付けで以前の50行・20列を超えても、末尾の行と列まで保持する。 */
        it('pastes every row and column when TSV exceeds the previous table size limit',
            () => {
                const tsv = Array.from({ length: 51 },
                    (_, row) => Array.from({ length: 21 },
                        (_, column) => `r${row + 1}c${column + 1}`).join('\t')).join('\n');
                const edit = applyMarkdownTableTsv('', { from: 0, to: 0 }, tsv);
                const lines = edit?.text.split('\n') ?? [];

                expect(lines).toHaveLength(52);
                expect(lines[0].split('|').slice(1, -1)).toHaveLength(21);
                expect(lines.at(-1)).toContain('r51c21');
            });

        /** 行数がJavaScriptの関数引数展開上限を超えても、末尾データまで保持する。 */
        it('pastes rows beyond the JavaScript spread argument limit',
            () => {
                const source = '| Header |\n| --- |\n| old |';
                const selectionOffset = source.indexOf('old');
                const rows = Array.from({ length: 130_000 },
                    (_, index) => [`row-${index + 1}`]);
                const edit = applyMarkdownTableRows(source, {
                    from: selectionOffset,
                    to: selectionOffset,
                }, rows);

                expect(edit?.text).toContain('| row-130000 |');
            });

        it('converts multiple clipboard TSV sample patterns into Markdown tables',
            () => {
                /**
                 * UTF-8のTSV fixtureを読み、欠落時はテストを失敗させる。
                 * @param name - clipboard-tsvフォルダー内のfixture名。
                 * @returns fixtureファイル全体のUTF-8テキスト。
                 */
                const fixture = (name: string): string => readFileSync(
                    path.join(__dirname, 'fixtures', 'clipboard-tsv', name), 'utf8');
                const basic = fixture('basic-multiple-rows.tsv');
                const multiline = fixture('multiline-cell-patterns.tsv');
                /** 条件別のサンプルにより、失敗した入力特性を特定しやすくする。 */
                const samples = [
                    {
                        name: 'basic multiple rows with LF separators',
                        tsv: basic,
                        expected: '| ID | Name | Count |\n| --- | --- | --- |\n| A-01 | Widget | 3 |\n| A-02 | Gadget | 0 |'
                    },
                    {
                        name: 'basic multiple rows with CRLF separators',
                        tsv: basic.replace(/\n/g, '\r\n'),
                        expected: '| ID | Name | Count |\n| --- | --- | --- |\n| A-01 | Widget | 3 |\n| A-02 | Gadget | 0 |'
                    },
                    {
                        name: 'quoted multiline cells become hard breaks and preserve following columns',
                        tsv: multiline,
                        expected: '| ID | Notes | State |\n| --- | --- | --- |\n| A-01 | first line<br>second line | open |\n| A-02 | 日本語: 日本語<br>location: 東京 | closed |'
                    },
                    {
                        name: 'quoted multiline cell with CRLF separators and content',
                        tsv: multiline.replace(/\n/g, '\r\n'),
                        expected: '| ID | Notes | State |\n| --- | --- | --- |\n| A-01 | first line<br>second line | open |\n| A-02 | 日本語: 日本語<br>location: 東京 | closed |'
                    },
                    {
                        name: 'blank lines inside a quoted cell remain consecutive hard breaks',
                        tsv: fixture('multiline-empty-line.tsv'),
                        expected: '| ID | Notes |\n| --- | --- |\n| A-01 | before<br><br>after |'
                    },
                    {
                        name: 'a quoted tab stays inside one cell',
                        tsv: fixture('quoted-tab.tsv'),
                        expected: '| ID | Notes |\n| --- | --- |\n| A-01 | left\tright |'
                    },
                    {
                        name: 'doubled quotes decode to one quote inside a cell',
                        tsv: fixture('escaped-quotes.tsv'),
                        expected: '| ID | Quote |\n| --- | --- |\n| A-01 | He said "ready" |'
                    },
                    {
                        name: 'leading, interior, and trailing empty cells remain present',
                        tsv: fixture('empty-cells.tsv'),
                        expected: '| A | B | C | D |\n| --- | --- | --- | --- |\n|  | value |  | (no value) |\n| last |  | here |  |'
                    },
                    {
                        name: 'a pipe in an unquoted cell is escaped for Markdown',
                        tsv: fixture('pipe-cell.tsv'),
                        expected: '| Label | Value |\n| --- | --- |\n| separator | left \\| right |'
                    },
                    {
                        name: 'a one-column TSV becomes a one-column table',
                        tsv: fixture('one-column.tsv'),
                        expected: '| Name |\n| --- |\n| Widget |\n| Gadget |'
                    },
                    {
                        name: 'a wide TSV retains all sample columns and its first record',
                        tsv: fixture('many-columns.tsv'),
                        expected: '| ID | C1 | C2 | C3 | C4 | C5 | C6 | C7 | C8 |\n| --- | --- | --- | --- | --- | --- | --- | --- | --- |\n| ROW-001 | V001-1 | V001-2 | V001-3 | V001-4 | V001-5 | V001-6 | V001-7 | V001-8 |'
                    },
                    {
                        name: 'a header-only TSV still creates a separator row',
                        tsv: 'ID\tName\tStatus',
                        expected: '| ID | Name | Status |\n| --- | --- | --- |'
                    },
                    {
                        name: 'an unquoted blank record remains an empty table row',
                        tsv: fixture('blank-row.tsv'),
                        expected: '| ID | Value |\n| --- | --- |\n| A-01 | 1 |\n|  |  |\n| A-03 | 3 |'
                    },
                    {
                        name: 'a multiline value in the first column keeps the next column aligned',
                        tsv: fixture('multiline-first-column.tsv'),
                        expected: '| Notes | Status |\n| --- | --- |\n| first line<br>second line | open |'
                    },
                    {
                        name: 'a multiline value in the last column keeps the previous column aligned',
                        tsv: fixture('multiline-last-column.tsv'),
                        expected: '| ID | Notes |\n| --- | --- |\n| A-01 | first line<br>second line |'
                    },
                    {
                        name: 'a newline at the start of a quoted cell is preserved',
                        tsv: fixture('multiline-leading-break.tsv'),
                        expected: '| ID | Notes |\n| --- | --- |\n| A-01 | <br>starts here |'
                    },
                    {
                        name: 'a newline at the end of a quoted cell is preserved',
                        tsv: fixture('multiline-trailing-break.tsv'),
                        expected: '| ID | Notes |\n| --- | --- |\n| A-01 | ends here<br> |'
                    },
                    {
                        name: 'multiple blank lines inside one cell preserve every break',
                        tsv: fixture('multiline-many-breaks.tsv'),
                        expected: '| ID | Notes |\n| --- | --- |\n| A-01 | before<br><br>middle<br><br>after |'
                    },
                    {
                        name: 'an explicitly quoted empty cell remains empty',
                        tsv: fixture('empty-quoted-cell.tsv'),
                        expected: '| ID | Name | Status |\n| --- | --- | --- |\n| A-01 |  | active |'
                    },
                    {
                        name: 'escaped quotes at both cell boundaries are decoded',
                        tsv: fixture('quote-boundaries.tsv'),
                        expected: '| ID | Quote |\n| --- | --- |\n| A-01 | "ready" |'
                    },
                    {
                        name: 'rows of different widths are padded to the widest row',
                        tsv: fixture('ragged-rows.tsv'),
                        expected: '| A | B | C |  |\n| --- | --- | --- | --- |\n| first | 1 |  |  |\n| second | 2 | 3 | 4 |'
                    },
                    {
                        name: 'leading and trailing spaces inside cell values are retained',
                        tsv: fixture('whitespace.tsv'),
                        expected: '| Key | Value |\n| --- | --- |\n|  padded  |  trailing |'
                    },
                    {
                        name: 'mixed CRLF and LF record separators are accepted',
                        tsv: basic.replace(/\n/g, '\r\n').replace('A-01\tWidget\t3\r\n', 'A-01\tWidget\t3\n'),
                        expected: '| ID | Name | Count |\n| --- | --- | --- |\n| A-01 | Widget | 3 |\n| A-02 | Gadget | 0 |'
                    },
                    {
                        name: 'lone CR record separators are accepted',
                        tsv: basic.replace(/\n/g, '\r'),
                        expected: '| ID | Name | Count |\n| --- | --- | --- |\n| A-01 | Widget | 3 |\n| A-02 | Gadget | 0 |'
                    }
                ];

                for (const sample of samples) {
                    expect(applyMarkdownTableTsv('', { from: 0, to: 0 }, sample.tsv)?.text, sample.name).toContain(sample.expected);
                }
            });

        it('retains 50 data records in every TSV fixture',
            () => {
                /** Fixtureと期待行数を対応付け、貼り付け結果でレコード落ちを検出する。 */
                const samples = [
                    { name: 'basic multiple rows', file: 'basic-multiple-rows.tsv', rows: 50 },
                    { name: 'quoted multiline cells', file: 'multiline-cell-patterns.tsv', rows: 50 },
                    { name: 'multiline blank lines', file: 'multiline-empty-line.tsv', rows: 50 },
                    { name: 'quoted tabs', file: 'quoted-tab.tsv', rows: 50 },
                    { name: 'escaped quotes', file: 'escaped-quotes.tsv', rows: 50 },
                    { name: 'empty cell positions', file: 'empty-cells.tsv', rows: 50 },
                    { name: 'pipe cells', file: 'pipe-cell.tsv', rows: 50 },
                    { name: 'one-column rows', file: 'one-column.tsv', rows: 50 },
                    { name: 'blank record among data rows', file: 'blank-row.tsv', rows: 51 },
                    { name: 'multiline first column', file: 'multiline-first-column.tsv', rows: 50 },
                    { name: 'multiline last column', file: 'multiline-last-column.tsv', rows: 50 },
                    { name: 'leading line breaks', file: 'multiline-leading-break.tsv', rows: 50 },
                    { name: 'trailing line breaks', file: 'multiline-trailing-break.tsv', rows: 50 },
                    { name: 'multiple consecutive line breaks', file: 'multiline-many-breaks.tsv', rows: 50 },
                    { name: 'quoted empty cells', file: 'empty-quoted-cell.tsv', rows: 50 },
                    { name: 'quotes at cell boundaries', file: 'quote-boundaries.tsv', rows: 50 },
                    { name: 'rows with different widths', file: 'ragged-rows.tsv', rows: 50 },
                    { name: 'whitespace in cells', file: 'whitespace.tsv', rows: 50 },
                    { name: 'wide rows', file: 'many-columns.tsv', rows: 50 }
                ];

                for (const sample of samples) {
                    const tsv = readFileSync(path.join(__dirname, 'fixtures', 'clipboard-tsv', sample.file), 'utf8');
                    const output = applyMarkdownTableTsv('', { from: 0, to: 0 }, tsv)?.text;
                    const rows = output?.split(/\r\n|\r|\n/) ?? [];
                    expect(rows, sample.name).toHaveLength(sample.rows + 2);
                }
            });

        it('expands Markdown tables when TSV has more rows or columns',
            () => {
                const source = '| H1 |\n| --- |\n| old |';
                const cell = source.indexOf('old');
                expect(applyMarkdownTableTsv(source, { from: cell, to: cell }, 'A\tB\nC\tD')?.text).toBe(
                    '| H1 |  |\n| --- | --- |\n| A | B |\n| C | D |'
                );
            });

        it('copies table headers and data as plain TSV without the separator row',
            () => {
                const source = '| 項目 | 内容 |\n| --- | --- |\n| ID | **重要** |\n| Link | [仕様](https://example.com) / A \\| B<br>次 |';
                const cell = source.indexOf('Link');
                expect(markdownTableToTsv(source, { from: cell, to: cell })).toBe('項目\t内容\r\nID\t重要\r\nLink\t"仕様 / A | B\n次"');
            });

        it('converts TSV pasted outside a table into a GFM table',
            () => {
                const source = '前の説明\n\n後の説明';
                const offset = source.indexOf('後');
                expect(applyMarkdownTableTsv(source, { from: offset, to: offset }, 'A\tB\r\n1\t2')).toEqual({
                    text: '前の説明\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n後の説明',
                    selection: { from: 40, to: 40 }
                });
            });

        it('replaces an outside selection while retaining Markdown on both sides',
            () => {
                const source = '前置\n置換対象\n後置';
                const from = source.indexOf('置換対象');
                const to = from + '置換対象'.length;
                expect(applyMarkdownTableTsv(source, { from, to }, 'A\tB\n1\t2')?.text).toBe(
                    '前置\n| A | B |\n| --- | --- |\n| 1 | 2 |\n後置'
                );
            });

        it('converts one-column TSV and empty cells outside a table',
            () => {
                expect(applyMarkdownTableTsv('', { from: 0, to: 0 }, '項目\r\n\r\n値')?.text).toBe(
                    '| 項目 |\n| --- |\n|  |\n| 値 |'
                );
            });

        it('keeps the selected table range addressable with mixed line endings',
            () => {
                const source = '前\r| H1 | H2 |\n| --- | --- |\r| old | old2 |';
                const cell = source.indexOf('old');
                expect(applyMarkdownTableTsv(source, { from: cell, to: cell }, 'A\tB')?.text).toBe(
                    '前\r| H1 | H2 |\r| --- | --- |\r| A | B |'
                );
            });

        it('does not treat fenced table-like text as a Markdown table',
            () => {
                const source = '```text\n| A | B |\n| --- | --- |\n| 1 | 2 |\n```';
                const cell = source.indexOf('1');
                expect(isMarkdownCodeFencePosition(source, { from: cell, to: cell })).toBe(true);
                expect(applyMarkdownTableTsv(source, { from: cell, to: cell }, 'X\tY')).toBeUndefined();
            });

        it('escapes Markdown syntax in TSV values while preserving the value',
            () => {
                expect(applyMarkdownTableTsv('', { from: 0, to: 0 }, '**重要**\t[参照](url)\n`code`\t<tag>')?.text).toBe(
                    '| \\*\\*重要\\*\\* | \\[参照\\](url) |\n| --- | --- |\n| \\`code\\` | \\<tag\\> |'
                );
            });

        it('does not apply TSV to the separator row',
            () => {
                const source = '本文\n\n| H1 |\n| --- |\n| old |';
                const separator = source.indexOf('---');
                expect(applyMarkdownTableTsv(source, { from: separator, to: separator }, 'A\tB')).toBeUndefined();
                expect(markdownTableToTsv(source, { from: separator, to: separator })).toBeUndefined();
            });

        it('creates portable relative image markdown',
            () => {
                expect(imageMarkdown('assets\\spec\\pasted.png', '図[1]')).toBe('![図\\[1\\]](assets/spec/pasted.png)');
            });

        it('extracts a Japanese outline with stable ids',
            () => {
                const outline = getOutline('# 概要\n\n## 詳細\n## 詳細');
                expect(outline.map(
                    /**
                     * 各項目から識別子を取り出して一覧化する。
                     * @param item - 項目の識別子を参照する走査対象。
                     * @returns 識別子を取り出した変換結果の一覧。
                     */
                    (item) => item.id)).toEqual(['概要', '詳細', '詳細-1']);
            });

        it('ignores headings inside fenced code blocks',
            () => {
                const source = [
                    '# Visible',
                    '```markdown',
                    '# Hidden backtick heading',
                    '## Hidden backtick child',
                    '```',
                    '## Visible child',
                    '~~~text',
                    '# Hidden tilde heading',
                    '~~~',
                    '# Last visible'
                ].join('\n');
                expect(getOutline(source).map(
                    /**
                     * 各設定を変換して一覧化する。

                     */
                    ({ text, level }) => ({ text, level }))).toEqual([
                        { text: 'Visible', level: 1 },
                        { text: 'Visible child', level: 2 },
                        { text: 'Last visible', level: 1 }
                    ]);
                expect(getOutline('# Visible\n```markdown\n# Hidden\n').map(
                    /**
                     * 各項目から本文を取り出して一覧化する。
                     * @param item - 項目の本文を参照する走査対象。
                     * @returns 本文を取り出した変換結果の一覧。
                     */
                    (item) => item.text)).toEqual(['Visible']);
            });

        it('moves a parent section with all descendants',
            () => {
                const source = '# A\n## A-1\n### A-1-a\n\n# B\n## B-1\n\n# C\nC';
                const outline = getOutline(source);
                expect(moveOutlineSection(source, outline, 0, 3, 'after')).toBe(
                    '# B\n## B-1\n\n# A\n## A-1\n### A-1-a\n\n# C\nC'
                );
            });

        it('moves a child to another parent without changing its level',
            () => {
                const source = '# A\n## A-1\n### A-1-a\n## A-2\n\n# B\n## B-1';
                const outline = getOutline(source);
                expect(moveOutlineSection(source, outline, 1, 3, 'after')).toBe(
                    '# A\n## A-2\n\n## A-1\n### A-1-a\n# B\n## B-1'
                );
                expect(moveOutlineSection(source, outline, 1, 5, 'after')).toBe(
                    '# A\n## A-2\n\n# B\n## B-1\n## A-1\n### A-1-a\n'
                );
            });

        it('rejects moves that change a heading level',
            () => {
                const source = '# A\n## A-1\n### A-1-a\n## A-2\n\n# B\n## B-1';
                const outline = getOutline(source);
                expect(canMoveOutlineSection(outline, 1, 5)).toBe(true);
                expect(canMoveOutlineSection(outline, 1, 4)).toBe(false);
                expect(canMoveOutlineSection(outline, 0, 5)).toBe(false);
                expect(moveOutlineSection(source, outline, 1, 4, 'before')).toBeUndefined();
                expect(moveOutlineSection(source, outline, 0, 5, 'after')).toBeUndefined();
            });

        it('moves a child into a parent with no children',
            () => {
                const source = '# A\n## A-1\n### A-1-a\n\n# Empty\nEmpty body\n';
                const outline = getOutline(source);
                expect(moveOutlineSection(source, outline, 1, 3, 'before')).toBe(
                    '# A\n# Empty\nEmpty body\n## A-1\n### A-1-a\n\n'
                );
            });

        it('reports outline offsets in the original CRLF coordinate space',
            () => {
                const source = '# A\r\n本文\r\n## B\r\n';
                expect(getOutline(source).map(
                    /**
                     * 各設定を変換して一覧化する。

                     */
                    ({ line, offset }) => ({ line, offset }))).toEqual([
                        { line: 1, offset: 0 },
                        { line: 3, offset: source.indexOf('## B') }
                    ]);
            });

        it('splits source into non-lossy top-level blocks',
            () => {
                const source = '# A\n\nText\n\n| A | B |\n|---|---|\n|1|2|\n';
                expect(splitMarkdownBlocks(source).map(
                    /**
                     * 各blockからrawを取り出して一覧化する。
                     * @param block - blockのrawを参照する走査対象。
                     * @returns rawを取り出した変換結果の一覧。
                     */
                    (block) => block.raw).join('')).toBe(source);
            });

        it('reports duplicate headings and unclosed fences',
            () => {
                const diagnostics = collectDiagnostics('# Same\n# Same\n\n```ts\ncode');
                expect(diagnostics.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'duplicate-heading')).toBe(true);
                expect(diagnostics.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'unclosed-fence')).toBe(true);
            });

        it('orders diagnostics by source line while preserving same-line order',
            () => {
                const diagnostics = collectDiagnostics('![ ](assets/a.png)\n# Same\n# Same\n|  | 内容 |\n| -- | --- |');
                expect(diagnostics.map(
                    /**
                     * 各項目からlineを取り出して一覧化する。
                     * @param item - 項目のlineを参照する走査対象。
                     * @returns lineを取り出した変換結果の一覧。
                     */
                    (item) => item.line)).toEqual([1, 1, 3, 5]);
                expect(diagnostics.slice(0, 2).map(
                    /**
                     * 各項目からコードを取り出して一覧化する。
                     * @param item - 項目のコードを参照する走査対象。
                     * @returns コードを取り出した変換結果の一覧。
                     */
                    (item) => item.code)).toEqual(['empty-image-alt', 'local-image']);
            });

        it('reports diagnostic lines for fenced blocks and image accessibility',
            () => {
                const diagnostics = collectDiagnostics('```ts\ncode');
                expect(diagnostics.find(
                    /**
                     * コードが条件に一致する最初の項目を取得する。
                     * @param item - 項目のコードを参照する走査対象。
                     * @returns 条件に一致した最初の要素。未検出時はundefined。
                     */
                    (item) => item.code === 'unclosed-fence')?.line).toBe(1);
                const imageDiagnostics = collectDiagnostics('text\n\n![](assets/a.png)');
                expect(imageDiagnostics.find(
                    /**
                     * コードが条件に一致する最初の項目を取得する。
                     * @param item - 項目のコードを参照する走査対象。
                     * @returns 条件に一致した最初の要素。未検出時はundefined。
                     */
                    (item) => item.code === 'empty-image-alt')?.line).toBe(3);
                expect(imageDiagnostics.find(
                    /**
                     * コードが条件に一致する最初の項目を取得する。
                     * @param item - 項目のコードを参照する走査対象。
                     * @returns 条件に一致した最初の要素。未検出時はundefined。
                     */
                    (item) => item.code === 'local-image')?.line).toBe(3);
            });

        it('extracts local image and link references while excluding external and fenced content',
            () => {
                const references = collectLocalResourceReferences([
                    '![画像](assets/ok.svg)',
                    '[仕様](docs/spec.md#section)',
                    '[外部](https://example.com)',
                    '[FTP](ftp://example.com/spec.md)',
                    '`[コード](docs/inside.md)`',
                    '```markdown',
                    '![コード内](assets/inside.svg)',
                    '```',
                    '[参照仕様]: <docs/reference.md>',
                    '![参照画像]: assets/reference.svg'
                ].join('\n'));
                expect(references).toEqual([
                    { kind: 'image', source: 'assets/ok.svg', line: 1 },
                    { kind: 'link', source: 'docs/spec.md#section', line: 2 },
                    { kind: 'link', source: 'docs/reference.md', line: 9 },
                    { kind: 'image', source: 'assets/reference.svg', line: 10 }
                ]);
            });

        it('does not treat footnote definitions as local link resources',
            () => {
                const references = collectLocalResourceReferences([
                    '本文[^source]。',
                    '',
                    '[^source]: サンプル用の脚注本文です。実文書では規格番号や設計判断を記載します。'
                ].join('\n'));
                expect(references).toEqual([]);
            });

        it('handles nested and multiline destinations, reference usages, containers, and comments',
            () => {
                const references = collectLocalResourceReferences([
                    '[括弧](docs/spec(1).md)',
                    '[改行](',
                    '  docs/spec.md',
                    ')',
                    '![画像][img]',
                    '[リンク][doc]',
                    '[shortcut]',
                    '[img]: assets/image.png',
                    '[doc]: docs/doc.md',
                    '[shortcut]: docs/shortcut.md',
                    '> [引用][quoted]',
                    '> [quoted]: docs/quoted.md',
                    '- [リスト][list]',
                    '- [list]: docs/list.md',
                    '    [コード](docs/code.md)',
                    '<!-- [コメント](docs/comment.md) -->',
                    '<!--',
                    '[コメント](docs/comment2.md)',
                    '-->'
                ].join('\n'));
                expect(references).toEqual([
                    { kind: 'link', source: 'docs/spec(1).md', line: 1 },
                    { kind: 'link', source: 'docs/spec.md', line: 2 },
                    { kind: 'image', source: 'assets/image.png', line: 5 },
                    { kind: 'link', source: 'docs/doc.md', line: 6 },
                    { kind: 'link', source: 'docs/shortcut.md', line: 7 },
                    { kind: 'link', source: 'docs/quoted.md', line: 11 },
                    { kind: 'link', source: 'docs/list.md', line: 13 }
                ]);
            });

        it('extracts HTML resources and local absolute/URI destinations',
            () => {
                const references = collectLocalResourceReferences([
                    '<img src="assets/inline.png">',
                    '<a href="docs/spec.md?view=1#details">仕様</a>',
                    '![UNC](//server/share/image.png)',
                    '[file URI](file:///tmp/spec.md)',
                    '![絶対パス](/assets/root.png)'
                ].join('\n'));
                expect(references).toEqual([
                    { kind: 'image', source: 'assets/inline.png', line: 1 },
                    { kind: 'link', source: 'docs/spec.md?view=1#details', line: 2 },
                    { kind: 'image', source: '//server/share/image.png', line: 3 },
                    { kind: 'link', source: 'file:///tmp/spec.md', line: 4 },
                    { kind: 'image', source: '/assets/root.png', line: 5 }
                ]);
            });

        it('ignores escaped link and image syntax',
            () => {
                expect(collectLocalResourceReferences([
                    '\\[リンクではない](docs/missing.md)',
                    '\\![画像ではない](assets/missing.png)'
                ].join('\n'))).toEqual([]);
            });

        it('reports specification-document diagnostics for tables and reference links',
            () => {
                const source = [
                    '|  | 内容 |',
                    '| --- | --- |',
                    '| 1 | 2 |',
                    '',
                    '[未定義参照][missing]',
                    '[未定義参照][]',
                    '[未定義ショートカット]',
                    '[定義済み][defined]',
                    '[defined]: https://example.com'
                ].join('\n');
                const diagnostics = collectDiagnostics(source);
                const invalidSeparator = collectDiagnostics('| A | B |\n| -- | --- |');
                const normalTextRow = collectDiagnostics('| A | B |\n| foo | bar |');
                expect(diagnostics.map(
                    /**
                     * 各項目からコードを取り出して一覧化する。
                     * @param item - 項目のコードを参照する走査対象。
                     * @returns コードを取り出した変換結果の一覧。
                     */
                    (item) => item.code)).toEqual(expect.arrayContaining([
                        'empty-table-header',
                        'broken-reference-link'
                    ]));
                expect(diagnostics.filter(
                    /**
                     * 種別「broken-reference-link」の項目だけを残す。
                     * @param item - 項目のコードを参照する走査対象。

                     */
                    (item) => item.code === 'broken-reference-link')).toHaveLength(2);
                expect(invalidSeparator.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'invalid-table-separator')).toBe(true);
                expect(normalTextRow.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'invalid-table-separator')).toBe(false);
                expect(diagnostics.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'table-column-mismatch')).toBe(false);
                const escapedLabel = collectDiagnostics('[表示\\]名][escaped]\n[escaped]: https://example.com');
                expect(escapedLabel.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'broken-reference-link')).toBe(false);
                const nestedLabel = collectDiagnostics('[表示 [内] 容][nested]\n[nested]: https://example.com');
                expect(nestedLabel.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'broken-reference-link')).toBe(false);
            });

        it('does not treat ordinary bracket text or task syntax as broken references',
            () => {
                const diagnostics = collectDiagnostics('- [ ] TODO\n[1]\n説明 [注記]');
                expect(diagnostics.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'broken-reference-link')).toBe(false);
            });

        it('ignores fenced and inline-code content while checking diagnostics',
            () => {
                const source = [
                    '```markdown',
                    '|  | 内容 |',
                    '| -- | --- |',
                    '[未定義][missing]',
                    '![](assets/a.png)',
                    '```',
                    '| A | B |',
                    '| -- | --- |',
                    '`[インライン][missing]` [未定義][missing]'
                ].join('\r');
                const diagnostics = collectDiagnostics(source);
                expect(diagnostics.filter(
                    /**
                     * 種別「empty-table-header」の項目だけを残す。
                     * @param item - 項目のコードを参照する走査対象。

                     */
                    (item) => item.code === 'empty-table-header')).toHaveLength(0);
                expect(diagnostics.filter(
                    /**
                     * 種別「empty-image-alt」の項目だけを残す。
                     * @param item - 項目のコードを参照する走査対象。

                     */
                    (item) => item.code === 'empty-image-alt')).toHaveLength(0);
                expect(diagnostics.filter(
                    /**
                     * 種別「broken-reference-link」の項目だけを残す。
                     * @param item - 項目のコードを参照する走査対象。

                     */
                    (item) => item.code === 'broken-reference-link')).toHaveLength(1);
                expect(diagnostics.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'invalid-table-separator' && item.line === 8)).toBe(true);
                expect(diagnostics.filter(
                    /**
                     * 種別「invalid-table-separator」の項目だけを残す。
                     * @param item - 項目のコードを参照する走査対象。

                     */
                    (item) => item.code === 'invalid-table-separator')).toHaveLength(1);
            });

        it('checks reference images and ignores inline-code images',
            () => {
                const referenceImageDiagnostics = collectDiagnostics('![][missing-image]');
                expect(referenceImageDiagnostics.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'empty-image-alt')).toBe(true);
                expect(referenceImageDiagnostics.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'broken-reference-link')).toBe(true);
                const inlineImageDiagnostics = collectDiagnostics('`![](assets/a.png)`');
                expect(inlineImageDiagnostics.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'empty-image-alt')).toBe(false);
                expect(inlineImageDiagnostics.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'local-image')).toBe(false);
            });

        it('does not close a fence when a closing marker has an info string',
            () => {
                const source = [
                    '```',
                    '```js',
                    '| A | B |',
                    '| --- | --- |',
                    '```'
                ].join('\n');
                const diagnostics = collectDiagnostics(source);
                expect(diagnostics.filter(
                    /**
                     * 種別「unclosed-fence」の項目だけを残す。
                     * @param item - 項目のコードを参照する走査対象。

                     */
                    (item) => item.code === 'unclosed-fence')).toHaveLength(0);
                expect(diagnostics.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'table-column-mismatch')).toBe(false);
                expect(diagnostics.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'empty-table-header')).toBe(false);
            });

        it('reports a header and separator column mismatch',
            () => {
                const diagnostics = collectDiagnostics('| A | B |\n| --- |\n| 1 | 2 |');
                expect(diagnostics.find(
                    /**
                     * コードが条件に一致する最初の項目を取得する。
                     * @param item - 項目のコードを参照する走査対象。
                     * @returns 条件に一致した最初の要素。未検出時はundefined。
                     */
                    (item) => item.code === 'table-column-mismatch')?.line).toBe(2);
            });

        it('reports table column mismatch and groups the same diagnostics for preflight',
            () => {
                const diagnostics = collectDiagnostics('| A | B |\n| --- | --- |\n| 1 |');
                expect(diagnostics.some(
                    /**

                     * @param item - Markdown・テストの回帰で走査または更新する要素。
                     */
                    (item) => item.code === 'table-column-mismatch')).toBe(true);
                const summary = summarizeDiagnostics(diagnostics);
                expect(summary.errors).toEqual(diagnostics.filter(
                    /**
                     * 種別「error」の項目だけを残す。
                     * @param item - 項目のseverityを参照する走査対象。

                     */
                    (item) => item.severity === 'error'));
                expect(summary.warnings).toEqual(diagnostics.filter(
                    /**
                     * 種別「warning」の項目だけを残す。
                     * @param item - 項目のseverityを参照する走査対象。

                     */
                    (item) => item.severity === 'warning'));
                expect(summary.infos).toEqual(diagnostics.filter(
                    /**
                     * 種別「info」の項目だけを残す。
                     * @param item - 項目のseverityを参照する走査対象。

                     */
                    (item) => item.severity === 'info'));
            });

        it('formats trailing whitespace without destroying two-space hard breaks',
            () => {
                expect(formatMarkdown('a  \nb   \n\n\n\n\nc ')).toBe('a  \nb   \n\n\nc\n');
            });

        it('counts text separately from markdown punctuation',
            () => {
                const stats = wordStats('# 見出し\n\n**本文**');
                expect(stats.lines).toBe(3);
                expect(stats.text).toBeGreaterThan(4);
                expect(stats.markdown).toBeGreaterThan(stats.text);
            });
    });
