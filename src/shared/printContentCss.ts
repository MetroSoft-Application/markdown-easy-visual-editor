/**
 * @fileoverview WebviewのHTML/PDF出力で共通する本文タイポグラフィと表の折り返しCSS、および出力(HTML/PDF/DOCX)で共通するインラインコードの背景CSSを生成する。
 * WebviewからExtension Hostへ渡すCSSと回帰テストが同じ出力規則を利用する。
 */
import { DEFAULT_PDF_OPTIONS } from './protocol';
import { fontFamilyForCss } from './fontFamily';

/**
 * 白地の出力(PDFプレビュー、PDF出力、HTML出力、DOCX出力)で、インラインコードの背景を本文と見分けられる濃さにするCSSを作る。
 * DOCXは変換エンジンが描画した背景色を文字の網掛けにするため、同じ規則で網掛けの色が決まる。
 * XLSXはエンジンが文字単位の背景を扱わないため（塗るのはコードブロックと表セルだけ）、この規則は見た目に影響しない。
 * 白地との差がほとんどない #f5f5f5・#eff1f3 の背景では埋もれるため、ライトテーマのプレビューと同じ #dde3ea を使う。
 * Marpスライドはテーマがコードの配色を持つため対象外にする。
 * @param scope - 規則の前に付けるセレクター。組み込みCSSより後ろで上書きする場合は出力のルート要素を渡す。空文字なら文書全体。
 * @returns インラインコードの背景の規則。
 */
export function paperInlineCodeCss(scope = ''): string {
    return `${scope ? `${scope} ` : ''}:not(pre) > code:not(.marpit *){background:#dde3ea}`;
}

/**
 * HTML/PDF本文へ適用するフォントと基本レイアウトのCSSを作る。
 * @param fontFamily - 出力CSSへ設定するフォントファミリー。
 * @returns 出力本文のタイポグラフィ、表幅、セル内折り返しを定義するCSS。
 */
export function printContentCss(fontFamily: string): string {
    const safeFontFamily = fontFamilyForCss(
        fontFamily,
        DEFAULT_PDF_OPTIONS.fontFamily,
    );
    return `
body{font-family:${safeFontFamily};color:#202124;line-height:1.75;font-size:11pt}
h1{font-size:24pt;border-bottom:2px solid #3a70b8;padding-bottom:6px}h2{font-size:18pt;border-bottom:1px solid #bbb;padding-bottom:4px}h3{font-size:14pt}
/* 表は内容の最大幅を基準にし、親要素を超える長文はセル内で折り返す。 */
table{width:max-content;max-width:100%;border-collapse:collapse;margin:1em 0}th,td{border:1px solid #888;padding:6px 8px;vertical-align:top;word-break:normal;overflow-wrap:anywhere}th{color:#202124;background:#bdd5ef}
/* プレビュー由来のnowrap属性は出力へ持ち込まず、表示幅に合わせて折り返す。 */
table th[data-mve-nowrap="true"],table td[data-mve-nowrap="true"]{white-space:normal;overflow-wrap:anywhere}
/* 短い候補の列は内容幅を保ち、表で幅が足りない場合だけ緊急折り返しを許可する。 */
table th[data-mve-short-value-candidate="true"],table td[data-mve-short-value-candidate="true"]{word-break:keep-all;overflow-wrap:break-word}
/* 空白を含む短い見出し語句は通常幅では一組にし、狭い画面・用紙では折り返す。 */
table th[data-mve-short-value-label="true"]{white-space:nowrap;overflow-wrap:normal}
/* 端末幅が狭い場合はセル余白を縮め、列内容の折り返し領域を確保する。 */
@media screen and (max-width:400px){table th,table td{padding:4px 1px}table th[data-mve-short-value-label="true"]{white-space:normal;overflow-wrap:anywhere}}
@media print and (max-width:400px){table th[data-mve-short-value-label="true"]{white-space:normal;overflow-wrap:anywhere}}
pre{background:#f5f5f5;border:1px solid #ddd;border-radius:4px;padding:12px;overflow-wrap:anywhere;white-space:pre-wrap}
blockquote,.markdown-alert{border-left:4px solid #3a70b8;margin:1em 0;padding:8px 14px;background:#f4f7fb}
${paperInlineCodeCss()}
img,svg{max-width:100%;height:auto}.page-break{break-after:page}.code-figure figcaption button{display:none}.table-of-contents ul{list-style:none;padding-left:0}.toc-level-2{padding-left:1em}.toc-level-3{padding-left:2em}
`;
}
