/**
 * @fileoverview HostとWebviewが送受信するメッセージ、設定、ペイロードの型・既定値・正規化規則を定義する。
 */
import type { Diagnostic } from './markdown';
import type { OutputPreset, OutputPresetValues } from './outputPresets';
import { DEFAULT_FONT_FAMILY_STACK, type FontFamilySettings } from './fontFamily';
import type { SupportedLanguage } from './messages';
import type { HeadingNumberingMode } from './headingNumbering';

/**
 * 本文編集とプレビューの表示構成を表す値。
 */
export type EditorMode = 'split' | 'preview';
/**
 * 本文ペインとプレビューペインの表示状態を表す値。
 */
export type ViewMode = 'both' | 'text' | 'preview';
/**
 * 編集画面に適用するライト・ダークテーマを表す値。
 */
export type EditorTheme = 'light' | 'dark';

/** Mermaid SVGの文字サイズ設定に使う既定値（px）。 */
export const DEFAULT_MERMAID_FONT_SIZE = 16;

/** Mermaid SVGで選択できる文字サイズの最小値（px）。 */
export const MIN_MERMAID_FONT_SIZE = 8;

/** Mermaid SVGで選択できる文字サイズの最大値（px）。 */
export const MAX_MERMAID_FONT_SIZE = 48;

/**
 * Mermaid文字サイズを整数の8〜48pxへ正規化し、不正値は16pxへ戻す。
 * @param value - 設定、メッセージ、または描画要求から受け取った候補値。
 * @returns Mermaid描画と出力へ適用する有効な文字サイズ。
 */
export function normalizeMermaidFontSize(value: unknown): number {
    if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_MERMAID_FONT_SIZE;
    return Math.max(MIN_MERMAID_FONT_SIZE, Math.min(MAX_MERMAID_FONT_SIZE, Math.round(value)));
}

/**
 * PDF設定で選択できる用紙サイズの一覧。
 */
export const PDF_PAPER_FORMATS = ['A0', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'B4', 'B5'] as const;
/**
 * PDF設定で選択できる用紙サイズのリテラル型。
 */
export type PdfPaperFormat = typeof PDF_PAPER_FORMATS[number];

/**
 * 画像保存で受け渡す名前、MIMEタイプ、Base64本文の組。
 */
export interface ImagePayload {

    /**
     * 画像の元ファイル名または表示名。
     */
    name?: string;

    /**
     * 画像データのMIMEタイプ。
     */
    mime: string;

    /**
     * 画像本文をBase64で表したデータ。
     */
    base64: string;
}

/**
 * 印刷プレビュー、PDF出力、HTML出力の本文に適用する検索・置換ルール。PDFではヘッダーとフッターにも適用する。
 */
export interface TextReplacementRule {
    /**
     * 正規表現として扱う検索文字列。空欄は無効で、全一致を置換するためのフラグは内部で付与する。
     */
    pattern: string;
    /**
     * 一致箇所へ挿入する文字列。空文字なら一致箇所を削除し、$記号も展開せずそのまま挿入する。
     */
    replacement: string;
}

/**
 * PDF生成に使う用紙、向き、余白、本文スタイル、文字列置換の設定。
 */
export interface PdfOptions {
    /**
     * PDFで選択する用紙サイズ。
     */
    format: PdfPaperFormat;

    /**
     * PDFの用紙方向。
     */
    orientation: 'portrait' | 'landscape';

    /**
     * PDFの上下左右余白。
     */
    margins: {
        /**
         * PDF本文領域の上余白。
         */
        top: number;
        /**
         * PDF本文領域の右余白。
         */
        right: number;
        /**
         * PDF本文領域の下余白。
         */
        bottom: number;
        /**
         * PDF本文領域の左余白。
         */
        left: number
    };

    /**
     * PDFヘッダーに挿入する文字列。
     */
    header: string;

    /**
     * PDFフッターに挿入する文字列。
     */
    footer: string;

    /**
     * 印刷プレビュー、PDF出力、HTML出力の本文に上から順に適用する文字列置換ルール。PDFではヘッダーとフッターにも適用する。
     */
    textReplacements: TextReplacementRule[];
    /**
     * PDF本文に適用するフォント指定。
     */
    fontFamily?: string;
    /**
     * PDF本文の文字サイズ。
     */
    bodyFontSize?: number;
    /**
     * PDF見出しごとの文字サイズ設定。
     */
    headingFontSizes?: {
        /**
         * PDF見出し1の文字サイズ。
         */
        h1: number;
        /**
         * PDF見出し2の文字サイズ。
         */
        h2: number;
        /**
         * PDF見出し3の文字サイズ。
         */
        h3: number;
        /**
         * PDF見出し4の文字サイズ。
         */
        h4: number;
        /**
         * PDF見出し5の文字サイズ。
         */
        h5: number;
        /**
         * PDF見出し6の文字サイズ。
         */
        h6: number
    };
    /**
     * PDFコードブロックの文字サイズ。
     */
    codeFontSize?: number;
    /**
     * PDF本文の行間倍率。
     */
    lineHeight?: number;
    /**
     * PDF段落間の間隔。
     */
    paragraphSpacing?: number;

    /**
     * 出力を保存ダイアログなしで確定する設定。
     */
    saveWithoutDialog: boolean;
}

/**
 * 共有プロトコルへ渡す設定項目と既定値のデータ形状。
 */
export type NormalizedPdfOptions = Omit<PdfOptions, 'fontFamily' | 'bodyFontSize' | 'headingFontSizes' | 'codeFontSize' | 'lineHeight' | 'paragraphSpacing'> & {

    /**
     * PDF本文に適用するフォント指定。
     */
    fontFamily: string;

    /**
     * PDF本文の文字サイズ。
     */
    bodyFontSize: number;

    /**
     * PDF見出しごとの文字サイズ設定。
     */
    headingFontSizes: {
        /**
         * PDF見出し1の文字サイズ。
         */
        h1: number;
        /**
         * PDF見出し2の文字サイズ。
         */
        h2: number;
        /**
         * PDF見出し3の文字サイズ。
         */
        h3: number;
        /**
         * PDF見出し4の文字サイズ。
         */
        h4: number;
        /**
         * PDF見出し5の文字サイズ。
         */
        h5: number;
        /**
         * PDF見出し6の文字サイズ。
         */
        h6: number
    };

    /**
     * PDFコードブロックの文字サイズ。
     */
    codeFontSize: number;

    /**
     * PDF本文の行間倍率。
     */
    lineHeight: number;

    /**
     * PDF段落間の間隔。
     */
    paragraphSpacing: number;
};

/**
 * 共有プロトコルへ渡す設定項目と既定値のデータ形状。
 */
export interface HtmlExportOptions {

    /**
     * PDF見出しembedImagesの文字サイズ。
     */
    embedImages: boolean;

    /**
     * PDF見出しconvertLinkedMarkdownの文字サイズ。
     */
    convertLinkedMarkdown: boolean;

    /**
     * HTML出力へMarkdown見出しのアウトラインサイドバーを含める設定。
     */
    showOutlineSidebar?: boolean;

    /**
     * 出力を保存ダイアログなしで確定する設定。
     */
    saveWithoutDialog: boolean;
}

/**
 * 共有プロトコルへ渡す設定項目と既定値のデータ形状。
 */
export type HtmlExportSettings = Pick<
    HtmlExportOptions,
    'embedImages' | 'convertLinkedMarkdown' | 'showOutlineSidebar' | 'saveWithoutDialog'
>;

/**
 * PDF設定が未指定のときに使う用紙、余白、文字組みの既定値。
 */
export const DEFAULT_PDF_OPTIONS: NormalizedPdfOptions = {
    format: 'A4',
    orientation: 'portrait',
    margins: { top: 15, right: 15, bottom: 15, left: 15 },
    header: '',
    footer: '{page}/{pages}',
    fontFamily: DEFAULT_FONT_FAMILY_STACK,
    bodyFontSize: 11,
    headingFontSizes: { h1: 24, h2: 20, h3: 16, h4: 14, h5: 12, h6: 11 },
    codeFontSize: 9,
    lineHeight: 1.6,
    paragraphSpacing: 6,
    textReplacements: [],
    saveWithoutDialog: true
};

/**
 * PDF設定候補を既定値へ補完し、数値を出力で許可する範囲へ収める。
 * @param value - 用紙、余白、文字組版などを含むPDF設定候補。
 * @returns 用紙と向きの有効値、余白0〜50mm、本文6〜48pt、見出し6〜72pt、コード6〜36pt、行間0.8〜3、段落間隔0〜48ptへ収めた設定。形式不正の置換ルールは除き、正規表現の妥当性は別途検証する。
 */
export function normalizePdfOptions(value: unknown): NormalizedPdfOptions {
    const candidate = value && typeof value === 'object' ? value as Partial<PdfOptions> : {};
    const margins = (candidate.margins && typeof candidate.margins === 'object'
        ? candidate.margins
        : {}) as Partial<PdfOptions['margins']>;
    const headings = (candidate.headingFontSizes && typeof candidate.headingFontSizes === 'object'
        ? candidate.headingFontSizes
        : {}) as Partial<NonNullable<PdfOptions['headingFontSizes']>>;

    const numberInRange = /**
     * 数値候補を有限値へ変換し、指定範囲内に収める。
     * @param input - 数値または数値文字列として変換する設定値候補。
     * @param fallback - inputを有限数へ変換できない場合に返す既定値。
     * @param min - 正規化後に許可する最小値。
     * @param max - 正規化後に許可する最大値。
     * @returns 範囲内へ補正した値。不正値や有限値にできない候補にはfallbackを返す。
     */ (input: unknown, fallback: number, min: number, max: number): number => {
            const parsed = typeof input === 'number' ? input : Number(input);
            return Number.isFinite(parsed) ? Math.max(min, Math.min(max, parsed)) : fallback;
        };

    const integerInRange = /**
     * 範囲内へ補正した数値を整数へ丸める。
     * @param input - 数値または数値文字列として変換する設定値候補。
     * @param fallback - inputを有限数へ変換できない場合に返す既定値。
     * @param min - 正規化後に許可する最小値。
     * @param max - 正規化後に許可する最大値。
     * @returns numberInRangeで補正した値を最も近い整数へ丸めた結果。
     */ (input: unknown, fallback: number, min: number, max: number): number =>
            Math.round(numberInRange(input, fallback, min, max));
    const format = typeof candidate.format === 'string' && (PDF_PAPER_FORMATS as readonly string[]).includes(candidate.format)
        ? candidate.format as PdfPaperFormat
        : 'A4';
    const orientation = candidate.orientation === 'landscape' ? 'landscape' : 'portrait';
    return {
        format,
        orientation,
        margins: {
            top: integerInRange(margins.top, DEFAULT_PDF_OPTIONS.margins.top, 0, 50),
            right: integerInRange(margins.right, DEFAULT_PDF_OPTIONS.margins.right, 0, 50),
            bottom: integerInRange(margins.bottom, DEFAULT_PDF_OPTIONS.margins.bottom, 0, 50),
            left: integerInRange(margins.left, DEFAULT_PDF_OPTIONS.margins.left, 0, 50)
        },
        header: typeof candidate.header === 'string' ? candidate.header : DEFAULT_PDF_OPTIONS.header,
        footer: typeof candidate.footer === 'string' ? candidate.footer : DEFAULT_PDF_OPTIONS.footer,
        textReplacements: Array.isArray(candidate.textReplacements)
            ? candidate.textReplacements.flatMap(
                /**
                 * 保存値の各要素から、文字列で構成された置換ルールだけを復元する。
                 * @param value VS Code設定または旧保存値に含まれる要素。
                 * @returns 型を満たす場合は正規化したルール1件、それ以外は空配列。
                */
                (value) => {
                    if (!value || typeof value !== 'object') return [];
                    const rule = value as Partial<TextReplacementRule>;
                    return typeof rule.pattern === 'string' && typeof rule.replacement === 'string'
                        ? [{ pattern: rule.pattern, replacement: rule.replacement }]
                        : [];
                }
            )
            : [],
        fontFamily: typeof candidate.fontFamily === 'string' && candidate.fontFamily.trim()
            ? candidate.fontFamily.trim()
            : DEFAULT_PDF_OPTIONS.fontFamily,
        bodyFontSize: numberInRange(candidate.bodyFontSize, DEFAULT_PDF_OPTIONS.bodyFontSize, 6, 48),
        headingFontSizes: {
            h1: numberInRange(headings.h1, DEFAULT_PDF_OPTIONS.headingFontSizes.h1, 6, 72),
            h2: numberInRange(headings.h2, DEFAULT_PDF_OPTIONS.headingFontSizes.h2, 6, 72),
            h3: numberInRange(headings.h3, DEFAULT_PDF_OPTIONS.headingFontSizes.h3, 6, 72),
            h4: numberInRange(headings.h4, DEFAULT_PDF_OPTIONS.headingFontSizes.h4, 6, 72),
            h5: numberInRange(headings.h5, DEFAULT_PDF_OPTIONS.headingFontSizes.h5, 6, 72),
            h6: numberInRange(headings.h6, DEFAULT_PDF_OPTIONS.headingFontSizes.h6, 6, 72)
        },
        codeFontSize: numberInRange(candidate.codeFontSize, DEFAULT_PDF_OPTIONS.codeFontSize, 6, 36),
        lineHeight: numberInRange(candidate.lineHeight, DEFAULT_PDF_OPTIONS.lineHeight, 0.8, 3),
        paragraphSpacing: numberInRange(candidate.paragraphSpacing, DEFAULT_PDF_OPTIONS.paragraphSpacing, 0, 48),
        saveWithoutDialog: typeof candidate.saveWithoutDialog === 'boolean'
            ? candidate.saveWithoutDialog
            : DEFAULT_PDF_OPTIONS.saveWithoutDialog
    };
}

/**
 * 置換ルールのパターンが空でなく、正規表現としてコンパイルできるか検証する。
 * @param pattern 設定された正規表現パターン。
 * @returns PDFとHTMLの出力へ適用できるパターンの場合はtrue。
 */
export function isTextReplacementPatternValid(pattern: string): boolean {
    if (!pattern) return false;
    try {
        new RegExp(pattern, 'g');
        return true;
    } catch {
        return false;
    }
}

/**
 * HTML出力の永続設定がないときに使う既定値。
 */
export const DEFAULT_HTML_EXPORT_SETTINGS: HtmlExportSettings = {
    embedImages: false,
    convertLinkedMarkdown: false,
    showOutlineSidebar: false,
    saveWithoutDialog: true
};

/**
 * HTML出力設定が未指定のときに使う既定値。
 */
export const DEFAULT_HTML_EXPORT_OPTIONS: HtmlExportOptions = {
    ...DEFAULT_HTML_EXPORT_SETTINGS
};

/**
 * HTML出力設定を許可値へ正規化し、未指定項目へ既定値を補う。
 * @param value - HTML出力用の見出し、画像、表などの設定候補。
 * @returns 不正値を除き、既定値を補ったHTML出力設定。
 */
export function normalizeHtmlExportSettings(value: unknown): HtmlExportSettings {
    const candidate = value && typeof value === 'object'
        ? value as Partial<HtmlExportSettings>
        : {};
    return {
        embedImages: typeof candidate.embedImages === 'boolean'
            ? candidate.embedImages
            : DEFAULT_HTML_EXPORT_SETTINGS.embedImages,
        convertLinkedMarkdown: typeof candidate.convertLinkedMarkdown === 'boolean'
            ? candidate.convertLinkedMarkdown
            : DEFAULT_HTML_EXPORT_SETTINGS.convertLinkedMarkdown,
        showOutlineSidebar: typeof candidate.showOutlineSidebar === 'boolean'
            ? candidate.showOutlineSidebar
            : DEFAULT_HTML_EXPORT_SETTINGS.showOutlineSidebar,
        saveWithoutDialog: typeof candidate.saveWithoutDialog === 'boolean'
            ? candidate.saveWithoutDialog
            : DEFAULT_HTML_EXPORT_SETTINGS.saveWithoutDialog
    };
}

/**
 * 現在のHTML出力設定へ指定値を重ね、未指定項目は既定値に正規化する。
 * @param current - 更新後も保持する現在のHTML出力設定。
 * @param next 現在のHTML出力設定へマージする新しい設定値。
 * @returns すべての出力項目が補完されたHTML出力設定。
 */
export function mergeHtmlExportOptions(
    current: HtmlExportOptions,
    next: HtmlExportSettings | HtmlExportOptions
): HtmlExportOptions {
    return {
        ...current,
        ...normalizeHtmlExportSettings(next)
    };
}

/**
 * DOCX（Word文書）出力の永続設定。用紙・余白・文字組み・ヘッダー/フッター・置換はPDF設定を共用するため、
 * ここにはDOCX出力だけで切り替える項目だけを置く。
 */
export interface DocxExportSettings {

    /**
     * trueのときは保存ダイアログを出さず、原文と同じフォルダーの同名.docxへ上書き保存する。
     */
    saveWithoutDialog: boolean;
}

/**
 * DOCX出力の永続設定がないときに使う既定値。PDF・HTML出力と同じく保存ダイアログを省略する。
 */
export const DEFAULT_DOCX_EXPORT_SETTINGS: DocxExportSettings = {
    saveWithoutDialog: true
};

/**
 * DOCX出力設定を許可値へ正規化し、未指定項目へ既定値を補う。
 * 旧Hostの設定通知（docxOptionsなし）や型の異なる値は例外にせず既定値へ戻す。
 * @param value - DOCX出力設定の候補。
 * @returns 不正値を除き、既定値を補ったDOCX出力設定。
 */
export function normalizeDocxExportSettings(value: unknown): DocxExportSettings {
    const candidate = value && typeof value === 'object'
        ? value as Partial<DocxExportSettings>
        : {};
    return {
        saveWithoutDialog: typeof candidate.saveWithoutDialog === 'boolean'
            ? candidate.saveWithoutDialog
            : DEFAULT_DOCX_EXPORT_SETTINGS.saveWithoutDialog
    };
}

/**
 * XLSX（Excel方眼紙）出力の永続設定。用紙・余白・ヘッダー/フッター・置換はPDF設定を共用するため、
 * ここにはXLSX出力だけで切り替える項目だけを置く。
 */
export interface XlsxExportSettings {

    /**
     * trueのときは保存ダイアログを出さず、原文と同じフォルダーの同名.xlsxへ上書き保存する。
     */
    saveWithoutDialog: boolean;
}

/**
 * XLSX出力の永続設定がないときに使う既定値。PDF・HTML・DOCX出力と同じく保存ダイアログを省略する。
 */
export const DEFAULT_XLSX_EXPORT_SETTINGS: XlsxExportSettings = {
    saveWithoutDialog: true
};

/**
 * XLSX出力設定を許可値へ正規化し、未指定項目へ既定値を補う。
 * 旧Hostの設定通知（xlsxOptionsなし）や型の異なる値は例外にせず既定値へ戻す。
 * @param value - XLSX出力設定の候補。
 * @returns 不正値を除き、既定値を補ったXLSX出力設定。
 */
export function normalizeXlsxExportSettings(value: unknown): XlsxExportSettings {
    const candidate = value && typeof value === 'object'
        ? value as Partial<XlsxExportSettings>
        : {};
    return {
        saveWithoutDialog: typeof candidate.saveWithoutDialog === 'boolean'
            ? candidate.saveWithoutDialog
            : DEFAULT_XLSX_EXPORT_SETTINGS.saveWithoutDialog
    };
}

/**
 * 共有プロトコルへ渡す設定項目と既定値のデータ形状。
 */
export interface WebviewSettings extends FontFamilySettings {

    /**
     * PDF見出しlanguageの文字サイズ。
     */
    language: SupportedLanguage;

    /**
     * PDF見出しimageDirectoryの文字サイズ。
     */
    imageDirectory: string;

    /**
     * PDF見出しmaxPasteSizeMbの文字サイズ。
     */
    maxPasteSizeMb: number;

    /**
     * PDF見出しremoteImagesEnabledの文字サイズ。
     */
    remoteImagesEnabled: boolean;

    /** Mermaidプレビューと出力に適用する配色テーマ。 */
    mermaidTheme: 'auto' | 'default' | 'dark' | 'neutral';
    /**
     * プレビューとHTML/PDF/DOCX/XLSX出力に共通して使うMermaid文字サイズ。旧Webview設定で未指定なら16pxを使う。
     */
    mermaidFontSize?: number;
    /** Mermaid SVGをExtension HostのPele Workerで描画する設定。 */
    mermaidHostRendering?: boolean;

    /**
     * ライト・ダークのプレビュー表示とHTML/PDF/DOCX/XLSX出力に反映するエディタテーマ。未設定時はダークテーマ。
     */
    editorTheme?: EditorTheme;

    /**
     * PDF見出しviewModeの文字サイズ。
     */
    viewMode?: ViewMode;
    /**
     * PDF見出しoutlineVisibleの文字サイズ。
     */
    outlineVisible?: boolean;
    /**
     * PDF見出しscrollSyncEnabledの文字サイズ。
     */
    scrollSyncEnabled?: boolean;
    /**
     * PDF見出しpreviewImageResizeControlsVisibleの文字サイズ。
     */
    previewImageResizeControlsVisible?: boolean;
    /**
     * プレビューのMermaid図に「draw.ioに変換」ボタンを表示するか（`preview.mermaidDrawioButtonVisible`）。
     * 旧Hostでは未指定のため、受信側はfalse以外を表示として扱う。
     */
    previewMermaidDrawioButtonVisible?: boolean;
    /**
     * 見出しの自動番号付け（`preview.headingNumbering`）。プレビュー・印刷プレビュー・PDF・HTML出力に同じ番号を付ける。
     * 旧Hostでは未指定のため、受信側でnormalizeHeadingNumberingModeにより`off`へ補う。
     */
    headingNumbering?: HeadingNumberingMode;
    /**
     * PDF見出しpdfOptionsの文字サイズ。
     */
    pdfOptions?: PdfOptions;
    /**
     * HTML出力設定（画像の埋め込み、リンク先Markdownの変換、アウトライン、保存ダイアログの省略）。
     */
    htmlOptions: HtmlExportSettings;
    /**
     * DOCX出力設定。旧Hostからの通知では未指定のため、受信側でnormalizeDocxExportSettingsにより既定値へ補う。
     */
    docxOptions?: DocxExportSettings;
    /**
     * XLSX出力設定。旧Hostからの通知では未指定のため、受信側でnormalizeXlsxExportSettingsにより既定値へ補う。
     */
    xlsxOptions?: XlsxExportSettings;
    /** ユーザーが保存した出力設定の一覧。旧Hostでは未指定のため空一覧として扱う。 */
    outputPresets?: OutputPreset[];
    /**
     * 最後に適用・保存したプリセットのID。現在の設定がその保存内容と一致するとは限らない。
     * 削除済み・未設定の場合は空文字列。Webviewは resolveOutputPresetState で表示と変更有無を決める。
     */
    activeOutputPresetId?: string;

    /**
 * Webviewでワークスペース内リソースを許可するかを示す信頼状態。
     */
    workspaceTrusted: boolean;
    /**
 * 起動性能計測用の要求を送るかどうかを示す任意フラグ。
     */
    startupProbe?: boolean;
}

/**
 * 出力要求時点で確定した描画設定。プレビューのHTMLを使わず原文から再描画するために渡す。
 * 未指定の旧Webview要求は出力エラーとし、古い描画結果で成功させない。
 */
export interface ExportRenderSnapshot {
    /** MarkdownまたはTextileの明示形式。 */
    renderFormat: 'markdown' | 'mixed' | 'textile';
    /** Mermaid図の配色。autoはeditorThemeから確定する。 */
    mermaidTheme: WebviewSettings['mermaidTheme'];
    /** Mermaid図へ適用する8〜48pxの文字サイズ。 */
    mermaidFontSize: number;
    /** 本文と図へ適用するフォント族。 */
    fontFamily: string;
    /** 外部画像を出力に残す場合true。 */
    remoteImagesEnabled: boolean;
    /** 数式や本文の言語に使う確定済み言語。 */
    language: SupportedLanguage;
    /**
     * 出力に付ける見出し番号。PDFとHTMLだけに適用し、DOCX・XLSXは対象外。
     * 旧Webviewの要求では未指定のため、受信側で`off`として扱い、番号のない従来の出力にする。
     */
    headingNumbering?: HeadingNumberingMode;
}

/**
 * 本文置換1件の開始オフセット、削除する長さ、挿入文字列を表します。
 */
export interface TextChange {

    /**
     * 文書本文の先頭から置換範囲が始まるUTF-16オフセットです。
     */
    rangeOffset: number;

    /**
     * 置換対象から削除するUTF-16コード単位数です。
     */
    rangeLength: number;

    /**
     * 共有プロトコルで受け渡すtextの文字列。
     */
    text: string;
}

/**
 * 図中の文字・リンク領域と正規化座標を表すデータ。
 */
export interface MermaidInteraction {

    /**
     * 操作対象を示し、'text'なら文字列選択、'link'ならリンク領域です。
     */
    type: 'text' | 'link';

    /**
     * 共有プロトコルで受け渡すtextの文字列。
     */
    text: string;

    /**
     * 共有プロトコルで受け渡すhrefの文字列。
     */
    href?: string;

    /** Peleがノート名リンクとして分類したリンクであることを示す。 */
    internal?: boolean;

    /**
     * 親領域の左端を基準にした相対位置または比較値。
     */
    left: number;

    /**
     * 親領域の上端を基準にした相対位置または比較値。
     */
    top: number;

    /**
     * 表示領域または列の幅。
     */
    width: number;

    /**
     * 表示領域または行の高さ。
     */
    height: number;
}

/**
 * リンク先補完で候補にするファイル1件。
 */
export interface LinkCompletionFile {
    /**
     * 補完元の文書からの相対パス。Markdownリンク先としてそのまま挿入できるよう、構文を壊す文字はエンコード済み。
     */
    path: string;
    /** 候補の並び順と表示に使うファイルの種類。 */
    kind: 'markdown' | 'image' | 'other';
}

/**
 * リンク先補完で候補にする見出し1件。
 */
export interface LinkCompletionHeading {
    /** プレビューの描画と同じ規則で割り当てた見出しアンカーID（エンコード前）。 */
    id: string;
    /** 装飾記号を除いた見出し本文。 */
    text: string;
    /** 1から6までの見出しレベル。 */
    level: number;
}

/**
 * 文書の表示形式（Webviewのプレビューの描画形式と同じ値）。`markdown`はMarkdownだけ、`mixed`はMarkdownとTextileの混在、
 * `textile`はTextileとして描画する。
 */
export type DocumentRenderFormat = 'markdown' | 'mixed' | 'textile';

/**
 * 表示形式として受け付ける値か判定する。Webviewから受け取った値を保持する前の検証に使う。
 * @param value - 判定する値。
 * @returns 表示形式の値ならtrue。
 */
export function isDocumentRenderFormat(value: unknown): value is DocumentRenderFormat {
    return value === 'markdown' || value === 'mixed' || value === 'textile';
}

/**
 * 共有プロトコルで送受信するメッセージまたは要求のデータ形状。
 */
export type HostToWebviewMessage =
    | {

        /**
         * Webviewへ初期化状態を渡すメッセージです。
         */
        type: 'init';
        /**
         * 共有プロトコルで受け渡すtextの文字列。
         */
        text: string;

        /**
         * 拡張機能とWebview間で使用するメッセージ形式のバージョンです。
         */
        version: number;

        /**
         * 共有プロトコルで受け渡すuriの文字列。
         */
        uri: string;

        /**
         * 共有プロトコルへ渡す設定または境界値。
         */
        settings: WebviewSettings;

        /**
         * 変換タブで文書全体を別の記法へ書き換えた後の表示形式。拡張機能が文書（URI）ごとにワークスペースの状態へ保持し、
         * 文書を閉じて開き直しても、変換後の記法で表示する。保持した本文の指紋と現在の本文の指紋が一致する場合だけ送る
         * （外部の変更やテキストエディターでの編集で本文が変わった場合は、古い表示形式を使わない）。
         * 未指定なら拡張子から決まる既定の形式を使う。旧版の拡張機能は送らないため、受け取る側は未指定を既定の形式として扱う。
         */
        renderFormat?: DocumentRenderFormat;
    }
    | {
        /**
         * Marp front matter判定結果を返すメッセージです。
         */
        type: 'marpDetectionResult';
        /**
         * 判定要求と応答を対応づけるIDです。
         */
        requestId: string;
        /**
         * Marpの有効化が確認されたかを示します。
         */
        isMarp: boolean;
    }
    | { type: 'sectionLinkCopied' }
    | { type: 'workspaceSectionLinkUnavailable' }
    | {
        /**
         * 本文編集の適用結果を返すメッセージです。
         */
        type: 'editAck';
        /**
 * Webviewクライアントを識別し、編集要求と応答を対応づけるID。
         */
        clientId: string;
        /**
 * 編集操作を識別し、再送された変更の二重適用を防ぐID。
         */
        opId: string;
        /**
 * 変更を作成した時点で基準にした文書版。Hostとの不一致時は再同期する。
         */
        baseVersion: number;
        /**
 * メッセージが参照する文書版番号。
         */
        version: number;
        /**
         * 本文へ適用する変更範囲の一覧。
         */
        changes: TextChange[]
    }
    | {
        /**
         * 外部で変更された本文差分をWebviewへ通知するメッセージです。
         */
        type: 'externalChanges';
        /**
         * 変更を作成した時点で基準にした文書版。不一致時はHostが再同期する。
         */
        baseVersion: number;
        /**
         * 変更が適用される本文の現在のバージョン番号です。
         */
        version: number;
        /**
         * 本文へ適用する変更範囲の一覧。
         */
        changes: TextChange[];
        /**
         * Webviewクライアントを識別し、編集要求と応答を対応づけるID。
         */
        clientId?: string;
        /**
         * 編集操作を識別し、再送された変更の二重適用を防ぐID。
         */
        opId?: string
    }
    | {

        /**
         * 本文状態の再同期をWebviewへ要求するメッセージです。
         */
        type: 'resyncRequired';

        /**
         * Webviewクライアントを識別し、編集要求と応答を対応づけるID。
         */
        clientId: string;

        /**
         * 編集操作を識別し、再送された変更の二重適用を防ぐID。
         */
        opId?: string;

        /**
 * Hostがこの操作をすでに文書へ適用したかを示す任意フラグ。
         */
        operationApplied?: boolean;
        /**
         * 共有プロトコルで受け渡すtextの文字列。
         */
        text: string;

        /**
         * 送受信するメッセージ形式のバージョンです。
         */
        version: number;

        /**
         * 共有プロトコルで受け渡すreasonの文字列。
         */
        reason: string;
    }
    | {
        /**
         * 更新後の設定をWebviewへ通知するメッセージです。
         */
        type: 'settingsChanged';
        /**
         * 共有プロトコルへ渡す設定または境界値。
         */
        settings: WebviewSettings
    }
    | {
        /**
         * applyOutputPreset の処理が終わったことを要求元のWebviewだけへ知らせる。
         * Hostは成否にかかわらず、書き込み後の settingsChanged を送ってからこの通知を送る。
         * Webviewは選んだ時点で画面へ反映した値を、この通知を受けるまで古い settingsChanged で戻さない。
         */
        type: 'outputPresetApplied';
        /** 要求された保存した設定のID。 */
        presetId: string;
        /**
         * applyOutputPreset で受け取った要求番号をそのまま返す。同じ設定を続けて選んだときも、どの要求への応答かを区別する。
         */
        applyId: number;
        /**
         * 設定をすべて書き込めた場合はtrue。どちらの場合も直前の settingsChanged が実際の値なので、
         * Webview は成否で処理を分けず、その値へ合わせる（記録・将来の通知表示用）。
         */
        succeeded: boolean
    }
    | {
        /**
         * 画像保存結果を要求元へ返すメッセージです。
         */
        type: 'imagesSaved';
        /**
 * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;
        /**
         * 共有プロトコルで受け渡すpathsの文字列。
         */
        paths: string[];
        /**
         * pathsのうち画像保存先へ新しく保存した件数。ファイル選択でワークスペース内の既存画像を
         * そのまま参照した場合は保存しないため、paths.lengthより少なくなる。
         * 省略時（貼付・ドロップ）はすべて保存したものとして扱う。
         */
        savedCount?: number
    }
    | {
        /** draw.io SVGを作成したあと、相対画像パスをWebviewへ返す。 */
        type: 'drawioSvgCreated';
        requestId: string;
        path: string
    }
    | {
        /**
         * convertMermaidToDrawio の成功応答。Mermaidをdraw.ioで変換した .drawio.svg を画像保存先へ新規保存した。
         * Webviewは要求時に控えたMermaidブロックを、この参照のリンク付き画像に置き換える。
         * 失敗時はこの応答の代わりに同じ requestId の operationFailed を返す。
         */
        type: 'mermaidDrawioConverted';
        /** 要求の requestId。 */
        requestId: string;
        /** 文書からの相対参照。Markdownを壊す文字だけを%エスケープ済み（encodeDrawioRelativePath）。 */
        path: string
    }
    | {
        /**
         * プレビューが参照し得るローカル画像（draw.io SVG）の内容が保存・変更されたことを通知する。
         * Webviewは同じURLのキャッシュを再利用するため、該当画像のURLに版番号を付けて読み直す。
         * 本文は変わらないため、Markdownの書き換えや保存は発生しない。
         */
        type: 'localResourceChanged';
        /** 受信パネル用に `asWebviewUri` で変換した、変更されたファイルのWebview URI。 */
        resource: string
    }
    | {
        /**
         * ローカル参照検査の診断結果を返すメッセージです。
         */
        type: 'localResourcesChecked';
        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;
        /**
 * Markdown解析で検出した診断の一覧。
         */
        diagnostics: Diagnostic[]
    }
    | {
        /**
         * 要求された操作の失敗情報を返すメッセージです。
         */
        type: 'operationFailed';
        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId?: string;
        /**
         * 共有プロトコルで受け渡すmessageの文字列。
         */
        message: string
    }
    | {
        /**
         * PDF出力の完了または失敗を返すメッセージです。
         */
        type: 'pdfExported';
        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;
        /**
         * 共有プロトコルで受け渡すpathの文字列。
         */
        path: string
    }
    | {
        /**
         * HTML出力の完了または失敗を返すメッセージです。
         */
        type: 'htmlExported';
        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;
        /**
         * 共有プロトコルで受け渡すpathsの文字列。
         */
        paths: string[]
    }
    | {
        /**
         * DOCX出力の完了を返すメッセージです。失敗とキャンセルはoperationFailedで返す。
         */
        type: 'docxExported';
        /**
         * 対応するexportDocx要求のID。
         */
        requestId: string;
        /**
         * 書き込んだDOCXファイルの絶対パス。
         */
        path: string
    }
    | {
        /**
         * XLSX出力の完了を返すメッセージです。失敗とキャンセルはoperationFailedで返す。
         */
        type: 'xlsxExported';
        /**
         * 対応するexportXlsx要求のID。
         */
        requestId: string;
        /**
         * 書き込んだXLSXファイルの絶対パス。
         */
        path: string
    }
    | {
        /**
         * PDFプレビューの読み込み完了を通知するメッセージです。
         */
        type: 'pdfPreviewReady';
        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;
        /**
 * PDFファイル全体をBase64で符号化したデータ。
         */
        pdfBase64: string
    }
    | {
        /**
         * Mermaid描画要求がHostで処理中であることを通知します。
         */
        type: 'mermaidRenderProgress';
        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;
    }
    | {

        /**
         * Mermaid図の描画結果を返すメッセージです。
         */
        type: 'mermaidRendered';

        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;

        /**
         * 共有プロトコルで受け渡すsvgの文字列。
         */
        svg?: string;

        /**
 * プレビュー用PNGをBase64で符号化したデータ。
         */
        pngBase64?: string;

        /**
         * 図中の文字・リンク操作領域の一覧。
         */
        interactions?: MermaidInteraction[];

        /**
 * Webviewへ表示するコントロールのアクセシブル名。
         */
        ariaLabel?: string;

        /**
         * 共有プロトコルで受け渡すerrorの文字列。
         */
        error?: string;

        /**
 * Mermaid描画環境を利用できず、Host側処理へ切り替えたことを示すフラグ。
         */
        rendererUnavailable?: boolean;
    }
    | {
        /**
         * Webviewから拡張機能ホストへ操作を要求するメッセージです。
         */
        type: 'hostCommand';
        /**
 * Hostで実行する挿入、出力、Undo/Redo操作の種別。
        */
        command: 'insertImage' | 'exportPdf' | 'exportHtml' | 'exportDocx' | 'exportXlsx' | 'undo' | 'redo'
    }
    | {
        /**
         * Webviewの表示を本文上の位置へ移動させるHostコマンド。見出しリンクと「行へ移動」（Ctrl+G）から送る。
         */
        type: 'hostCommand';
        /** 本文位置への移動を示すコマンド種別。 */
        command: 'navigateToOffset';
        /** 移動先のLF正規化本文内UTF-16オフセット。0未満・非整数はWebviewが無視する。 */
        offset: number;
        /**
         * trueなら「行へ移動」（Ctrl+G）として扱う。移動先の行をソースエディターの表示領域の先頭に置き、
         * 入力ボックスを閉じた後もそのまま入力を続けられるようソースエディターへフォーカスを戻す。
         * 省略時（旧形式・見出しリンク・VS Codeのアウトライン）は見出しへの移動として、移動先の行をプレビューと同じく
         * 表示領域の上端から18px（App.tsx の HEADING_REVEAL_TOP_MARGIN）に置き、フォーカスを動かさない。
         * 表示モードごとの扱い:
         * - 分割表示（左右・テキストのみ）: 上記のとおりソースへ移動する。
         * - 分割表示の「プレビューのみ」・Marpプレビュー: プレビューの該当位置へスクロールするだけで、このフラグは使わない。
         * - Marp以外の全面プレビュー: 左右分割表示へ切り替えてからソースへ移動し、上記の先頭配置とフォーカス復帰を行う。
         */
        goToLine?: boolean;
    }
    | {
        /**
         * requestLinkCompletionsへの応答。要求の種類に応じて paths または headings のどちらかを持つ。
         * 候補を取得できなかった場合（文書が未保存、対象がワークスペース外・Markdown以外など）は空配列を返す。
         */
        type: 'linkCompletions';
        /** 要求と応答を対応付けるID。 */
        requestId: string;
        /** ワークスペース内のファイル候補。 */
        paths?: LinkCompletionFile[];
        /** 指定文書の見出し候補。 */
        headings?: LinkCompletionHeading[];
    };

/**
 * 共有プロトコルで送受信するメッセージまたは要求のデータ形状。
 */
export type WebviewToHostMessage =
    | {
        /** 見出しの自動番号付けをグローバル設定へ保存するメッセージです。値はHostで正規化する。 */
        type: 'setHeadingNumbering';
        /** 番号付けモード。未知の値は`off`として保存する。 */
        mode: HeadingNumberingMode;
    }
    | {
        /**
         * 変換タブで切り替えた文書の表示形式を、拡張機能へ保持させるメッセージです（initの`renderFormat`で返る）。
         * `format`が未指定なら保持を解除し、拡張子から決まる既定の形式に戻す。対象はこのWebviewの文書。
         * 変換の後に本文を編集した場合も、Webviewは編集が止まってから最新の本文の指紋で送り直す。
         */
        type: 'renderFormatOverride';
        /** 保持する表示形式。未指定なら解除する。 */
        format?: DocumentRenderFormat;
        /** この表示形式で表示する本文の指紋（shared/canonicalTextのfingerprintText）。`format`を指定する場合は必須。 */
        fingerprint?: string;
    }
    | {
        /**
         * Webviewのクライアント登録完了を通知するメッセージです。
         */
        type: 'ready';
        /**
         * Webviewクライアントを識別し、編集要求と応答を対応づけるID。
         */
        clientId: string
    }
    | {
        /**
         * MarkdownのYAML front matterからMarp有効化を判定する要求です。
         */
        type: 'detectMarpMarkdown';
        /**
         * 判定要求と応答を対応づけるIDです。
         */
        requestId: string;
        /**
         * front matterを含むMarkdown本文です。
         */
        markdown: string;
    }
    | {
        /**
         * Webviewの初期化完了を通知するメッセージです。
         */
        type: 'initialized';
        /**
         * Webviewクライアントを識別し、編集要求と応答を対応づけるID。
         */
        clientId: string
    }
    | {

        /**
         * Webviewの初期表示準備完了を通知するメッセージです。
         */
        type: 'startupReady';

        /**
         * Webviewクライアントを識別し、編集要求と応答を対応づけるID。
         */
        clientId: string;

        /**
         * 同期するMarkdown本文のUTF-16コード単位数です。
         */
        markdownLength: number;

        /**
         * 共有プロトコルで受け渡すmetricsの文字列。
         */
        metrics?: Record<string, number>;
    }
    | {
        /**
         * Mermaid描画環境の起動完了を通知するメッセージです。
         */
        type: 'startupMermaidReady';
        /**
         * Webviewクライアントを識別し、編集要求と応答を対応づけるID。
         */
        clientId: string
    }
    | {
        /**
         * 起動計測専用。プレビューの最終描画（rich Workerの結果、フォールバック描画、またはコードハイライト不要時の軽量Workerの結果）が
         * プレビューDOMへ反映されたことを、Webviewごとに一度だけ通知する。
         * settings.startupProbe が有効なWebviewだけが送信し、Hostは計測値の記録以外に使わない。
         */
        type: 'startupRichReady';
        /**
         * Webviewクライアントを識別し、古いWebviewからの通知を除外するID。
         */
        clientId: string
    }
    | {
        /**
         * 起動計測専用。分割プレビューの表示範囲に重なるMermaid図がすべて描画完了（成功または失敗）したことを通知する。
         * 表示範囲外の図は遅延描画のため対象外。settings.startupProbe が有効なWebviewだけが送信する。
         */
        type: 'startupVisibleMermaidReady';
        /**
         * Webviewクライアントを識別し、古いWebviewからの通知を除外するID。
         */
        clientId: string;
        /**
         * 判定時点で表示範囲に重なっていたMermaid図の数。
         */
        visibleCount: number
    }
    | {
        /**
         * Marp初回プレビュー起動の診断段階を通知するメッセージです。
         */
        type: 'startupMarpStage';
        /**
         * Webviewクライアントを識別するID。
         */
        clientId: string;
        /**
         * Marp Workerとiframeの処理段階。
         */
        stage: string;
        /**
         * 起動検証で確認する短い補足情報。
         */
        detail?: string;
    }
    | {
        /**
         * Webviewで編集した本文差分をホストへ送るメッセージです。
         */
        type: 'localChanges';
        /**
         * Webviewクライアントを識別し、編集要求と応答を対応づけるID。
         */
        clientId: string;
        /**
         * 編集操作を識別し、再送された変更の二重適用を防ぐID。
         */
        opId: string;
        /**
         * 変更を作成した時点で基準にした文書版。不一致時はHostが再同期する。
         */
        baseVersion: number;
        /**
         * 本文へ適用する変更範囲の一覧。
         */
        changes: TextChange[]
    }
    | {
        /**
         * UndoまたはRedoの実行をホストへ要求するメッセージです。
         */
        type: 'historyCommand';
        /**
         * Webviewクライアントを識別し、編集要求と応答を対応づけるID。
         */
        clientId: string;
        /**
         * 実行するHostコマンドの種別を示す識別子。
         */
        command: 'undo' | 'redo'
    }
    | {
        /**
         * 貼り付け画像の保存をホストへ要求するメッセージです。
         */
        type: 'saveImages';
        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;
        /**
         * 共有プロトコルで扱うimagesの一覧。
         */
        images: ImagePayload[];
        /**
 * 画像を保存するワークスペース内の相対ディレクトリ。
         */
        imageDirectory: string
    }
    | {
        /**
         * 画像選択と文書への保存をホストへ要求するメッセージです。
         */
        type: 'pickImage';
        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;
        /**
         * 画像を保存するワークスペース内の相対ディレクトリ。
         */
        imageDirectory: string
    }
    | {
        /** draw.ioで再編集できるSVGダミーの作成を要求する。 */
        type: 'createDrawioSvg';
        requestId: string;
        imageDirectory: string
    }
    | {
        /**
         * プレビューのMermaid図をdraw.ioで編集できる .drawio.svg へ変換し、画像保存先へ保存するよう要求する。
         * HostはDraw.io Integration拡張機能に同梱のdraw.ioで変換し、成功時は mermaidDrawioConverted、
         * 失敗時（拡張機能なし・変換不能・保存失敗）は operationFailed を返す。文書の書き換えはWebviewが行う。
         */
        type: 'convertMermaidToDrawio';
        /** 応答と照合するID。 */
        requestId: string;
        /** コードフェンスの中身のMermaidソース。 */
        source: string;
        /** 画像保存先の設定（createDrawioSvg と同じ規則で展開する）。 */
        imageDirectory: string
    }
    | {
        /**
         * 本文中のローカル参照検査をホストへ要求するメッセージです。
         */
        type: 'checkLocalResources';
        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;
        /**
         * 共有プロトコルで受け渡すmarkdownの文字列。
         */
        markdown: string
    }
    | {
        /**
         * エディターの配色テーマ変更をホストへ要求するメッセージです。
         */
        type: 'setEditorTheme';
        /**
         * 描画や表示に適用する配色テーマ。
         */
        theme: EditorTheme
    }
    | {
        /**
         * 画像保存先ルールの変更をホストへ要求するメッセージです。
         */
        type: 'setImageDirectory';
        /**
         * 共有プロトコルで受け渡すdirectoryの文字列。
         */
        directory: string
    }
    | {
        /**
         * 編集面とプレビューのフォント設定変更を送るメッセージです。
         */
        type: 'setFontFamilies';
        /**
 * ソースエディターに適用するフォントファミリー設定。
         */
        editorFontFamily: string;
        /**
 * Markdownプレビューに適用するフォントファミリー設定。
         */
        previewFontFamily: string
    }
    | {
        /**
         * Mermaid図の共通文字サイズを変更するメッセージです。
         */
        type: 'setMermaidFontSize';
        /**
         * MermaidプレビューとHTML/PDF/DOCX/XLSX出力に適用する文字サイズ候補（px）。Host側で範囲を正規化する。
         */
        fontSize: number;
    }
    | {
        /**
         * 編集面とプレビューの表示モード変更を送るメッセージです。
         */
        type: 'setViewMode';
        /**
 * Webviewで復元する編集・プレビューの表示モード。
         */
        viewMode: ViewMode
    }
    | {
        /**
         * 目次ペインの表示切替を送るメッセージです。
         */
        type: 'setOutlineVisible';
        /**
         * 共有プロトコルのvisibleを有効または表示する設定。
         */
        visible: boolean
    }
    | { type: 'copySectionLink'; scope: 'document' | 'workspace'; id: string; text: string }
    | {
        /** HostへCopilot Chatに渡す現在のソース選択範囲を通知するメッセージ種別。 */
        type: 'copilotSelectionContext';
        /**
         * 選択時点のLF正規化済み本文に対する範囲。折りたたんだ選択では省略する。
         */
        selection?: {
            /** 選択範囲の開始UTF-16オフセット。 */
            from: number;
            /** 選択範囲の終了UTF-16オフセット。 */
            to: number;
        };
        /** 本文更新後に選択範囲を無効化するための選択時本文指紋。 */
        sourceFingerprint?: string;
    }
    | {
        /**
         * スクロール同期の有効状態を送るメッセージです。
         */
        type: 'setScrollSyncEnabled';
        /**
         * 共有プロトコルのenabledを有効または表示する設定。
         */
        enabled: boolean
    }
    | {
        /**
         * プレビュー画像のリサイズ操作表示を切り替えるメッセージです。
         */
        type: 'setPreviewImageResizeControlsVisible';
        /**
         * 共有プロトコルのvisibleを有効または表示する設定。
         */
        visible: boolean
    }
    | {
        /**
         * プレビューのMermaid図の「draw.ioに変換」ボタンの表示を切り替え、グローバル設定へ保存するメッセージ。
         */
        type: 'setPreviewMermaidDrawioButtonVisible';
        /**
         * ボタンを表示する場合はtrue。
         */
        visible: boolean
    }
    | {
        /**
         * PDF出力設定の変更をホストへ送るメッセージです。
         */
        type: 'setPdfOptions';
        /**
         * 呼び出し側が指定する処理設定。
         */
        options: PdfOptions
    }
    | {
        /**
         * HTML出力設定の変更をホストへ送るメッセージです。
         */
        type: 'setHtmlOptions';
        /**
         * 呼び出し側が指定する処理設定。
         */
        options: HtmlExportSettings
    }
    | {
        /**
         * DOCX出力設定の変更をホストへ送るメッセージです。Hostは正規化してグローバル設定へ保存する。
         */
        type: 'setDocxOptions';
        /**
         * 保存するDOCX出力設定。
         */
        options: DocxExportSettings
    }
    | {
        /**
         * XLSX出力設定の変更をホストへ送るメッセージです。Hostは正規化してグローバル設定へ保存する。
         */
        type: 'setXlsxOptions';
        /**
         * 保存するXLSX出力設定。
         */
        options: XlsxExportSettings
    }
    | {
        /** 現在の印刷設定（印刷設定パネルの項目: PDF設定。フォントは含めない）を名前を付けて保存・上書きする。 */
        type: 'saveOutputPreset';
        name: string;
        presetId?: string;
        values: OutputPresetValues
    }
    | {
        /** 既存ユーザープリセットの名前だけ変更する。 */
        type: 'renameOutputPreset';
        presetId: string;
        name: string
    }
    | {
        /** ユーザーが保存した設定を削除する（確認はしない）。現在の出力設定の値は変えない。 */
        type: 'deleteOutputPreset';
        presetId: string
    }
    | {
        /**
         * 削除した保存した設定を、削除前の位置・IDのまま戻し、最後に適用した設定として記録する（削除の「元に戻す」）。
         * 削除できるのは選択中の設定だけなので、戻した設定は常に選択中に戻す。
         * Hostは形式を検査し、同じIDや同じ名前が既にある場合は戻さずに失敗を通知する。
         */
        type: 'restoreOutputPreset';
        /** 削除前の設定。Hostは未検証の値として扱う。 */
        preset: OutputPreset;
        /** 削除前の一覧での位置（0始まり）。整数でなければ末尾へ戻す。 */
        index: number
    }
    | {
        /**
         * 印刷設定（PDF設定）を、選んだ保存した設定へ切り替える。フォント・テーマ・HTML・DOCX と「同じフォルダへ直接出力」は変えない。
         * Hostは処理の成否にかかわらず settingsChanged の後に outputPresetApplied を返す。
         */
        type: 'applyOutputPreset';
        presetId: string;
        /** Webview が要求ごとに増やす番号。Host は outputPresetApplied でそのまま返す。 */
        applyId: number
    }
    | {
        /** 保存済みユーザープリセットをJSONファイルから取り込む。 */
        type: 'importOutputPresets'
    }
    | {
        /** 保存済みユーザープリセットをJSONファイルへ書き出す。 */
        type: 'exportOutputPresets'
    }
    | {

        /**
         * 現在の本文のPDF出力をホストへ要求するメッセージです。
         */
        type: 'exportPdf';

        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;
        /** ACK確認後の正本文書。旧メッセージでは未指定。 */
        markdown?: string;
        /** markdownに対応するVS Code文書バージョン。 */
        documentVersion?: number;
        /** 本文と同時に固定した出力描画設定。 */
        rendering?: ExportRenderSnapshot;

        /**
         * 旧Webviewが送信したHTML。現行出力は原文から生成するため参照しない。
         */
        html?: string;

        /**
         * 旧Webviewが送信したCSS。現行出力は原文から生成するため参照しない。
         */
        css?: string;

        /**
         * 呼び出し側が指定する処理設定。
         */
        options: PdfOptions;

        /**
         * PDF見出しへ適用する編集テーマ。省略された既存Webview要求はダークテーマとして扱う。
         */
        editorTheme?: EditorTheme;
    }
    | {

        /**
         * 現在の本文のHTML出力をホストへ要求するメッセージです。
         */
        type: 'exportHtml';

        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;

        /**
         * 共有プロトコルで受け渡すmarkdownの文字列。
         */
        markdown: string;
        /** markdownに対応するVS Code文書バージョン。 */
        documentVersion?: number;
        /** 本文と同時に固定した出力描画設定。 */
        rendering?: ExportRenderSnapshot;

        /**
         * 旧Webviewが送信したHTML。現行出力は原文から生成するため参照しない。
         */
        html?: string;

        /**
         * 旧Webviewが送信したCSS。現行出力は原文から生成するため参照しない。
         */
        css?: string;

        /**
         * HTML出力の見出し色を選ぶ編集テーマ。省略された既存Webview要求はダークテーマとして扱う。
         */
        editorTheme?: EditorTheme;

        /**
         * 呼び出し側が指定する処理設定。
         */
        options: HtmlExportOptions;

        /**
         * HTML出力対象の本文へ上から順に適用する置換ルール。
         */
        textReplacements: TextReplacementRule[];
    }
    | {

        /**
         * 現在の本文のDOCX（Word文書）出力をホストへ要求するメッセージです。
         * 用紙・余白・文字組み・ヘッダー/フッター・置換は、PDF出力と同じく要求時点の印刷設定（pdfOptions）を使う。
         */
        type: 'exportDocx';

        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;
        /** ACK確認後の正本文書。Hostは編集キューを待ってVS Code文書と一致することを検証する。 */
        markdown: string;
        /** markdownに対応するVS Code文書バージョン。 */
        documentVersion: number;
        /** 本文と同時に固定した出力描画設定。 */
        rendering: ExportRenderSnapshot;

        /**
         * 見出し色を選ぶ編集テーマ。省略時はダークテーマとして扱う。
         */
        editorTheme?: EditorTheme;

        /**
         * DOCX出力設定（保存ダイアログの省略）。
         */
        options: DocxExportSettings;

        /**
         * 要求時点の印刷設定。保存の遅延中でも画面に表示中の値で出力するため、Hostの保存値ではなくこの値を使う。
         */
        pdfOptions: PdfOptions;
    }
    | {

        /**
         * 現在の本文のXLSX（Excel方眼紙）出力をホストへ要求するメッセージです。
         * 用紙・余白・ヘッダー/フッター・置換は、PDF出力と同じく要求時点の印刷設定（pdfOptions）を使う。
         */
        type: 'exportXlsx';

        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;
        /** ACK確認後の正本文書。Hostは編集キューを待ってVS Code文書と一致することを検証する。 */
        markdown: string;
        /** markdownに対応するVS Code文書バージョン。 */
        documentVersion: number;
        /** 本文と同時に固定した出力描画設定。 */
        rendering: ExportRenderSnapshot;

        /**
         * 見出し色を選ぶ編集テーマ。省略時はダークテーマとして扱う。
         */
        editorTheme?: EditorTheme;

        /**
         * XLSX出力設定（保存ダイアログの省略）。
         */
        options: XlsxExportSettings;

        /**
         * 要求時点の印刷設定。保存の遅延中でも画面に表示中の値で出力するため、Hostの保存値ではなくこの値を使う。
         */
        pdfOptions: PdfOptions;
    }
    | {

        /**
         * PDFプレビューの生成をホストへ要求するメッセージです。
         */
        type: 'renderPdfPreview';

        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;

        /**
         * 共有プロトコルで受け渡すhtmlの文字列。
         */
        html: string;

        /**
         * 共有プロトコルで受け渡すcssの文字列。
         */
        css: string;

        /**
         * 呼び出し側が指定する処理設定。
         */
        options: PdfOptions;

        /**
         * PDF見出しへ適用する編集テーマ。省略された既存Webview要求はダークテーマとして扱う。
         */
        editorTheme?: EditorTheme;
    }
    | {

        /**
         * Mermaid図の描画をホストへ要求するメッセージです。
         */
        type: 'renderMermaid';

        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string;

        /**
         * 共有プロトコルで受け渡すsourceの文字列。
         */
        source: string;

        /**
         * 描画や表示に適用する配色テーマ。
         */
        theme: 'default' | 'dark' | 'neutral';

        /**
         * 要求時点のMermaid文字サイズ。旧Webviewから省略された場合はHost設定値を使う。
         */
        fontSize?: number;
    }
    | {
        /**
         * 実行中のMermaid描画のキャンセルを要求するメッセージです。
         */
        type: 'cancelMermaidRender';
        /**
         * 非同期要求と対応する応答を照合するID。
         */
        requestId: string
    }
    | {
        /**
         * 指定位置のソース本文を開くようホストへ要求するメッセージです。
         */
        type: 'openSource'
    }
    | {
        /**
         * 参照先リソースを開くようホストへ要求するメッセージです。
         */
        type: 'openResource';
        /**
         * 共有プロトコルで受け渡すhrefの文字列。
         */
        href: string;
        /** 専用title印を持つワークスペース基準リンクかを示す。 */
        workspaceRooted?: boolean;
        /** Mermaidのノート名リンクを文書相対パスとして処理する場合に指定する。 */
        internal?: boolean
    }
    | {
        /**
         * ホストから現在の本文を再同期するよう要求するメッセージです。
         */
        type: 'requestResync';
        /**
         * Webviewクライアントを識別し、編集要求と応答を対応づけるID。
         */
        clientId: string;
        /**
         * 編集操作を識別し、再送された変更の二重適用を防ぐID。
         */
        opId?: string;
        /**
         * 応答の対象となる操作時点の文書バージョンです。
         */
        version: number;
        /**
         * 共有プロトコルで受け渡すreasonの文字列。
         */
        reason: string
    }
    | {
        /**
         * 本文エディターのリンク先補完に使う候補をHostへ要求する。
         * Hostは文書のワークスペースフォルダー（ない場合は文書のフォルダー）の範囲だけを対象にする。
         */
        type: 'requestLinkCompletions';
        /** 要求と応答を対応付けるID。 */
        requestId: string;
        /** paths はファイル一覧、headings は path が指すMarkdown文書の見出し一覧を要求する。 */
        kind: 'paths' | 'headings';
        /** headings の対象文書。本文に書かれたとおりの文書相対パス（百分率エンコードを含み得る）。 */
        path?: string;
    };

/**
 * Webviewから状態の取得・保存と拡張機能へのメッセージ送信を行うAPIです。
 */
export interface VsCodeApi<State = unknown> {
    /**
 * Extension Hostへ型付きメッセージを送信する。
     * @param message - HostとWebviewの間で受け渡すメッセージ。
     */
    postMessage(message: WebviewToHostMessage): void;
    /**
 * VS CodeがWebview用に保存した状態を読み取る。
 * @returns 保存状態。初回起動など保存値がない場合はundefined。
     */
    getState(): State | undefined;
    /**
     * 共有プロトコルの状態または本文へ変更を適用し、必要なら以前の状態へ戻す。
     * @param newState - 永続化するVS Code Webviewの共有状態。
     */
    setState(newState: State): void;
}
