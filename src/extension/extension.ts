/**
 * @fileoverview Custom Editorの起動、文書保存、HostとWebviewの同期、編集コマンドを束ねる。VS Code APIが外部境界となる。
 */
import { errorMessage } from '../shared/errorMessage';
import * as vscode from 'vscode';
import { open, realpath, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import {
    configurationEntriesToWrite,
    pdfConfigurationEntries,
    runOutputPresetApply,
    savedPrintSettingsConfigurationEntries
} from './outputPresetApply';
import { randomBytes, randomUUID } from 'node:crypto';
import {
    DEFAULT_DOCX_EXPORT_SETTINGS,
    DEFAULT_HTML_EXPORT_SETTINGS,
    DEFAULT_PDF_OPTIONS,
    DEFAULT_MERMAID_FONT_SIZE,
    DEFAULT_XLSX_EXPORT_SETTINGS,
    normalizeMermaidFontSize,
    normalizeDocxExportSettings,
    normalizeHtmlExportSettings,
    normalizePdfOptions,
    normalizeXlsxExportSettings,
    type DocxExportSettings,
    type XlsxExportSettings,
    type HostToWebviewMessage,
    type ImagePayload,
    type HtmlExportSettings,
    type ExportRenderSnapshot,
    type NormalizedPdfOptions,
    type ViewMode,
    type WebviewSettings,
    type WebviewToHostMessage,
    type DocumentRenderFormat,
    isDocumentRenderFormat
} from '../shared/protocol';
import {
    DEFAULT_FONT_FAMILY_SETTINGS,
    normalizeFontFamily,
    normalizeFontFamilySettings,
    type FontFamilySettings
} from '../shared/fontFamily';
import { resolveImageDirectoryRule } from '../shared/imageDirectory';
import {
    ACTIVE_OUTPUT_PRESET_STATE_KEY,
    MAX_OUTPUT_PRESETS,
    OUTPUT_PRESETS_STATE_KEY,
    exportOutputPresets,
    importOutputPresets,
    makeOutputPreset,
    normalizeOutputPresetName,
    normalizeOutputPresetValues,
    normalizeStoredOutputPresets,
    restoreDeletedOutputPreset,
    type OutputPreset,
    type OutputPresetValues
} from '../shared/outputPresets';

import {
    createDrawioPlaceholderSvg,
    encodeDrawioRelativePath,
    isDrawioSvgReference,
    DRAWIO_SVG_EXTENSION
} from '../shared/drawioSvg';
import { writeDrawioSvgExclusive } from './drawioFile';
import {
    DRAWIO_EXTENSION_ID,
    openDrawioSvgEditor,
    readDrawioEditorOptions,
    showDrawioExtensionMissing
} from './drawioEditor';
import { closeDrawioConverters, convertMermaidToDrawioSvg, resolveDrawioWebappRoot } from './drawioMermaid';
import { normalizeSvgClipboardText } from '../shared/svgClipboard';
import { parseGoToLineInput } from '../shared/goToLine';
import {
    collectLocalResourceReferences,
    headingLineForAnchor,
    sectionMarkdownLink,
    sortDiagnostics,
    workspaceSectionMarkdownLink,
    type Diagnostic,
    type TextSelection
} from '../shared/markdown';
import {
    applyTextChanges,
    computeTextChanges,
    mapTextChanges,
    validateTextChanges,
    type TextChange
} from '../shared/textChanges';
import {
    canonicalizeContentChanges,
    canonicalOffsetAt,
    canonicalPositionAt,
    fingerprintText,
    materializeCanonicalChanges,
    toCanonicalText
} from '../shared/canonicalText';
import { getMessages, resolveLanguage, type Messages } from '../shared/messages';
import { isMarpMarkdown } from '../shared/marpFrontMatter';
import type { MarpFrontMatterParser } from '../shared/marpFrontMatter';
import { hasMermaidFence } from '../shared/markdownFence';
import { acquirePdfBrowser, closePdfBrowser, renderPdf } from './pdf';
import { exportWithEngine, summarizeExportWarnings } from './exportEngine';
import { normalizeHeadingNumberingMode } from '../shared/headingNumbering';
import { closePeleRenderer, PeleRendererUnavailableError, preparePeleRenderer, renderPeleMermaid } from './peleMermaid';
import { MAX_MERMAID_IMAGE_BYTES, resolveMermaidImageSources } from './mermaidImages';
import { namespaceMermaidSvg } from '../shared/mermaidSvg';
import { decodeLocalResourceSource, isMissingResourceError } from './resourceCheck';
import { classifyResourceLink, isDocumentRelativeResourcePath } from './resourceLink';
import { openHtmlPreview } from './htmlPreview';
import { readStoredRenderFormat, updateStoredRenderFormats } from './renderFormatOverrides';
import {
    FONT_FAMILY_STATE_KEY,
    GLOBAL_CONFIGURATION_KEYS,
    GLOBAL_SETTINGS_MIGRATION_STATE_KEY,
    HTML_OPTIONS_STATE_KEY,
    OUTLINE_VISIBLE_STATE_KEY,
    PDF_OPTIONS_STATE_KEY,
    PREVIEW_IMAGE_RESIZE_CONTROLS_STATE_KEY,
    SCROLL_SYNC_STATE_KEY,
    VIEW_MODE_STATE_KEY
} from './globalSettingsKeys';
import {
    compactTimestamp,
    extensionForMime,
    imageExtensionFromName,
    mimeForFile,
    relativeUriPath,
    resolveLocalResourceUri,
    sanitizeDrawioSvg,
    sanitizeSvg,
    selectedImageReference
} from './imageAssets';
import { getEditorAssociation, sameUriResource } from './editorAssociation';
import { LinkCompletionProvider } from './linkCompletion';
import { MarkdownLinkUpdater } from './linkUpdater';

const MERMAID_RENDER_PROGRESS_INTERVAL_MS = 10_000;


/**
 * VS CodeがCustom Editorを識別するビュー種別。
 */
const VIEW_TYPE = 'markdownEasyVisualEditor.editor';

/**
 * draw.io SVGのタイムスタンプ名が同じ秒に重なったとき、連番を付けて試す最大回数。
 * 1秒間に手動でこれを超えて作成することは想定せず、超えた場合は上書きせずエラーにする。
 */
const DRAWIO_NAME_ATTEMPTS = 100;

/**
 * 自分で作成したdraw.io SVGの作成通知を無視する期間（ミリ秒）。
 * 作成直後の監視通知は数百ミリ秒以内に届くため余裕を持たせつつ、後の置換保存は通知できる長さにする。
 */
const DRAWIO_SELF_CREATED_IGNORE_MS = 5000;

/**
 * 同じdraw.io SVGへの再読込通知をまとめる期間（ミリ秒）。
 * 1回の保存で届くファイル監視と文書保存の通知をまとめ、利用者の連続保存は取りこぼさない短さにする。
 */
const DRAWIO_NOTIFICATION_DEDUPE_MS = 500;

/** Copilot Chatの選択範囲添付に使う、ワークスペース単位の一時ファイル状態キー。 */
const COPILOT_SELECTION_ATTACHMENT_STATE_KEY = 'markdownEasyVisualEditor.copilotSelectionAttachmentUri';

/**
 * Webviewの初期化値をscript要素へ安全に埋め込めるJSON文字列にする。
 * @param value - Webviewへ埋め込むためJSON化する設定または初期化データ。
 * @returns `<`をUnicode escapeへ置換したJSON文字列。
 */
function serializeInlineJson(value: unknown): string {
    return JSON.stringify(value)
        .replace(/</g, '\\u003c')
        .replace(/\u2028/g, '\\u2028')
        .replace(/\u2029/g, '\\u2029');
}

/**
 * Webview操作の応答を待つ要求IDと完了処理を保持します。
 */
interface PendingHostOperation {

    /**
     * この処理が対象とするWebviewPanel。
     */
    panel: vscode.WebviewPanel;

    /**
     * 通信相手または編集状態を識別するID。
     */
    clientId: string;

    /**
     * 編集操作を識別し、再送された変更の二重適用を防ぐID。
     */
    opId: string;

    /**
     * Webviewへ最後に確認した基準文書版。
     */
    appliedBaseVersion: number;
    /**
     * 拡張機能で解析・表示・保存する本文。
     */
    baseText: string;
    /**
     * 拡張機能で解析・表示・保存する本文。
     */
    expectedText: string;

    /**
     * 本文へ適用する変更範囲の一覧。
     */
    changes: TextChange[];
}

/**
 * 拡張機能の現在状態または履歴を保持するデータ形状。
 */
interface ChangeHistoryEntry {

    /**
     * 変更操作の起点となる文書版。
     */
    baseVersion: number;

    /**
     * 差分を作成した文書のバージョン番号です。
     */
    version: number;
    /**
     * 差分適用前の文書本文のUTF-16コード単位数です。
     */
    baseLength: number;
    /**
     * 本文へ適用する変更範囲の一覧。
     */
    changes: TextChange[];

    /**
     * 通信相手または編集状態を識別するID。
     */
    clientId?: string;

    /**
     * 編集操作を識別し、再送された変更の二重適用を防ぐID。
     */
    opId?: string;
}

/**
 * 拡張機能で扱う値の種類と境界を表す型。
 */
type ExportCommand = 'exportPdf' | 'exportHtml' | 'exportDocx' | 'exportXlsx';

/**
 * Webviewのready完了または失敗を通知するコールバックを保持する。
 */
interface PanelReadyWaiter {
    matches?: (panel: vscode.WebviewPanel) => boolean;
    /**
     * Webviewからreadyを受け取ったとき、対象パネルを待機側へ渡す。
     * @param panel - ready状態になったWebviewPanelを待機側へ返す。
     */
    resolve: (panel: vscode.WebviewPanel) => void;
    /**
     * パネルの破棄や処理失敗を待機中のPromiseへ通知する。
     * @param error - 処理に失敗した理由または例外。
     */
    reject: (error: Error) => void;
}

/**
 * 拡張機能の起動段階ごとの開始時刻と経過時間を記録します。
 */
interface StartupTiming {

    /**
     * VS Codeまたはブラウザーが扱うリソースURI。
     */
    uri: string;

    /**
     * 追跡対象文書本文のUTF-16コード単位数です。
     */
    documentLength: number;

    /**
     * Webview起動要求からの経過時間を測定し始めた時刻。
     */
    resolveStartedAt: number;

    /**
     * Webviewのready受信までにかかった時間（ミリ秒）。
     */
    webviewReadyMs?: number;

    /**
     * 拡張機能初期化開始から完了までの経過時間（ミリ秒）。未計測ならundefined。
     */
    initializedMs?: number;

    /**
     * 初回プレビューの表示完了までにかかった時間（ミリ秒）。
     */
    previewReadyMs?: number;

    /**
     * 最初のMermaid描画要求を受けた時点の起動経過時間。
     */
    firstMermaidRequestedMs?: number;

    /**
     * 最初のMermaid描画完了までの起動経過時間。
     */
    firstMermaidReadyMs?: number;

    /**
     * プレビューの最終描画がDOMへ反映されるまでの起動経過時間。最終描画は、rich Workerの結果・フォールバック描画、
     * またはコードハイライト不要時の軽量Workerの結果（この場合 previewReadyMs とほぼ同時）のいずれか。
     */
    richReadyMs?: number;

    /**
     * 初期表示範囲に重なるMermaid図がすべて描画完了するまでの起動経過時間。
     */
    visibleMermaidReadyMs?: number;

    /**
     * visibleMermaidReadyMs 判定時に表示範囲へ重なっていたMermaid図の数。
     */
    visibleMermaidCount?: number;

    /**
     * 拡張バンドルの評価開始から activate() 完了までの時間。同一Extension Hostで2回目以降に開いた文書でも初回activationの値を示す。
     */
    activationMs?: number;

    /**
     * このExtension Hostで何番目に解決したエディターかを示す1始まりの通し番号。
     * 同じ文書を開き直したとき、計測側が前回の計測値と区別するために使う。
     */
    resolveSequence: number;

    /**
     * 計測項目ごとのWebview起動時間や件数。
     */
    webviewMetrics?: Record<string, number>;

    /**
     * Marp初回描画のWorkerとiframeの起動段階。
     */
    marpStages?: Array<{ stage: string; detail?: string; elapsedMs: number }>;
}

/**
 * esbuildのbannerが dist/extension.js の先頭で定義する、バンドル評価開始時刻（Date.now()）。
 * CommonJSのモジュールスコープ変数なのでグローバルを汚さない。bannerを通らない実行（単体テスト等）では未定義。
 */
declare const __mveBundleStartedAt: number | undefined;

/** 変換タブで切り替えた文書ごとの表示形式（URI→表示形式）を保持するワークスペースの状態のキー。 */
const RENDER_FORMAT_OVERRIDES_STATE_KEY = 'markdownEasyVisualEditor.renderFormatOverrides';

/** 表示形式を保持する文書の上限。ワークスペースの状態が際限なく大きくならないよう、古いものから捨てる。 */
const MAX_RENDER_FORMAT_OVERRIDES = 500;

/**
 * カスタムエディターと拡張機能コマンドをVS Codeへ登録する。
 * @param context - VS Codeが拡張機能へ渡すExtensionContext。購読の登録や拡張リソース参照に使う。
 */
export function activate(context: vscode.ExtensionContext): void {
    // カスタムエディターと拡張機能の各コマンドをVS Codeへ登録する。
    const activateStartedAt = Date.now();
    const startupBenchmarkEnabled = process.env.MVE_STARTUP_BENCHMARK === '1';
    const provider = new MarkdownEasyVisualEditorProvider(context, startupBenchmarkEnabled);
    context.subscriptions.push(
        vscode.window.registerCustomEditorProvider(VIEW_TYPE, provider, {
            supportsMultipleEditorsPerDocument: true,
            webviewOptions: { retainContextWhenHidden: true }
        }),
        vscode.commands.registerCommand('markdownEasyVisualEditor.openVisual',
            /**
             * 指定URIまたは現在のアクティブ文書をビジュアルエディターで開く。
             * @param uri - VS Codeコマンドから渡された対象文書URI。未指定ならアクティブ文書を使う。
             */
            async (uri?: vscode.Uri) => {
                const resource = uri ?? vscode.window.activeTextEditor?.document.uri;
                if (resource) await vscode.commands.executeCommand('vscode.openWith', resource, VIEW_TYPE);
            }),
        vscode.commands.registerCommand('markdownEasyVisualEditor.openSource',

            () => provider.openSource()),
        vscode.commands.registerCommand('markdownEasyVisualEditor.attachSelectionToCopilotChat',
            /**
             * 選択範囲をGitHub Copilot Chatへ添付する。
             * @returns 添付処理が生成する結果。
             */
            () => provider.attachSelectionToCopilotChat()),
        vscode.commands.registerCommand('markdownEasyVisualEditor.pasteSvgFromClipboard',
            /**
             * Webviewのソースエディターで開いたコンテキストメニューからSVG文字列を画像として貼り付ける。
             * @returns SVGの保存と画像リンク挿入要求が完了したときに解決する。
             */
            () => provider.pasteSvgFromClipboard()),
        vscode.commands.registerCommand('markdownEasyVisualEditor.insertImage',

            () => provider.sendCommand('insertImage')),
        vscode.commands.registerCommand('markdownEasyVisualEditor.exportPdf',
            /**
             * @param uri - 出力対象Markdown文書のURI。未指定時はアクティブWebviewへ転送する。
             */
            (uri?: vscode.Uri) => provider.exportFromUri('exportPdf', uri)),
        vscode.commands.registerCommand('markdownEasyVisualEditor.exportHtml',
            /**
             * @param uri - 出力対象Markdown文書のURI。未指定時はアクティブWebviewへ転送する。
             */
            (uri?: vscode.Uri) => provider.exportFromUri('exportHtml', uri)),
        vscode.commands.registerCommand('markdownEasyVisualEditor.exportDocx',
            /**
             * @param uri - 出力対象Markdown文書のURI。未指定時はアクティブWebviewへ転送する。
             */
            (uri?: vscode.Uri) => provider.exportFromUri('exportDocx', uri)),
        vscode.commands.registerCommand('markdownEasyVisualEditor.exportXlsx',
            /**
             * @param uri - 出力対象Markdown文書のURI。未指定時はアクティブWebviewへ転送する。
             */
            (uri?: vscode.Uri) => provider.exportFromUri('exportXlsx', uri)),
        vscode.commands.registerCommand('markdownEasyVisualEditor.previewHtml',
            async (uri?: vscode.Uri) => {
                const target = uri ?? vscode.window.activeTextEditor?.document.uri;
                if (target?.scheme === 'file' && /\.html?$/iu.test(target.fsPath)) await openHtmlPreview(target);
            }),
        vscode.commands.registerCommand('markdownEasyVisualEditor.undo',

            () => provider.executeHistoryCommand('undo')),
        vscode.commands.registerCommand('markdownEasyVisualEditor.redo',

            () => provider.executeHistoryCommand('redo')),
        vscode.commands.registerCommand('markdownEasyVisualEditor.goToLine',
            /**
             * アクティブなビジュアルエディターで行番号を尋ね、その行の先頭へ移動する（Ctrl+G）。
             * @returns 入力ボックスが閉じ、移動要求の送信を終えたときに解決する。
             */
            () => provider.goToLine()),
        // ファイル・フォルダーの移動に合わせてMarkdownのリンクを書き換える。activationEvents の onStartupFinished により、ビジュアルエディターを開く前から動作する。
        new MarkdownLinkUpdater(
            /**
             * 通知の表示時点の言語設定で文言を返す。
             * @returns 現在の言語設定に対応するローカライズ済み文言。
             */
            () => getMessages(resolveLanguage(
                vscode.workspace.getConfiguration('markdownEasyVisualEditor').get<string>('language', 'auto'),
                vscode.env.language))),
    );
    if (startupBenchmarkEnabled) {
        // バンドル評価開始時刻はビルド時のbannerが定義する。テスト等でbannerが無い場合はactivate()本体だけを測る。
        const bundleStartedAt = typeof __mveBundleStartedAt === 'number' ? __mveBundleStartedAt : activateStartedAt;
        provider.startupActivationMs = Date.now() - bundleStartedAt;
        context.subscriptions.push(vscode.commands.registerCommand(
            'markdownEasyVisualEditor._getStartupTiming',

            /**
             * @param uri - 計測対象文書のURIまたはURI文字列。省略時は最新の計測値を返す。
             */
            (uri?: vscode.Uri | string) => provider.getStartupTiming(uri)
        ));
    }
}

/**
 * 拡張機能終了時にMermaid/PDFブラウザー資源を解放する。
 * draw.io変換用のコンテキストは共有ブラウザーの中にあるため、ブラウザーより先に閉じる。
 */
export async function deactivate(): Promise<void> {
    await closePeleRenderer();
    await closeDrawioConverters();
    await closePdfBrowser();
}

/**
 * 拡張機能の状態と操作をまとめるクラス。
 */
export class MarkdownEasyVisualEditorProvider implements vscode.CustomTextEditorProvider {

    /**
     * 候補Markdownの判定時にだけ読み込むYAML front matterパーサーです。
     */
    private marpFrontMatterParser: MarpFrontMatterParser | undefined;

    /** draw.io SVGの変更監視を登録済みか。監視は全パネルで共有し、二重登録しない。 */
    private drawioChangeWatcherRegistered = false;

    /**
     * この拡張機能が新規作成したdraw.io SVGのURIと作成時刻。
     * 作成直後の監視通知は内容の更新ではないため、プレビューへ再読込を通知しない。
     * 通知を受けた時点、または DRAWIO_SELF_CREATED_IGNORE_MS を過ぎた時点で無効になる。
     */
    private readonly selfCreatedDrawioFiles = new Map<string, number>();

    /**
     * draw.io SVGごとに最後に再読込を通知した時刻。
     * 1回の保存でファイル監視と文書保存の両方が発火するため、短時間の重複通知をまとめる。
     */
    private readonly lastDrawioNotificationTimes = new Map<string, number>();

    /**
     * 文書ごとに開いているWebviewパネルの対応表。
     */
    private readonly panels = new Map<string, Set<vscode.WebviewPanel>>();

    /**
     * 文書URIと開いている文書オブジェクトの対応表。
     */
    private readonly documents = new Map<string, vscode.TextDocument>();
    /**
     * 文書URIごとの正規化済み本文。
     */
    private readonly canonicalDocumentTexts = new Map<string, string>();

    /**
     * クライアントごとの未完了Host操作。
     */
    private readonly activeOperations = new Map<string, PendingHostOperation>();

    /**
     * 文書ごとの最新Host操作キー。
     */
    private readonly activeOperationKeysByDocument = new Map<string, string>();

    /**
     * クライアントごとのUndo/Redo用変更履歴。
     */
    private readonly changeHistory = new Map<string, ChangeHistoryEntry[]>();

    /**
     * 文書ごとの編集処理を直列化するPromise。
     */
    private readonly editChains = new Map<string, Promise<void>>();

    /**
     * パネルごとのPDFプレビュー要求世代。新しい要求より遅れて完了した結果を破棄する。
     */
    private readonly pdfPreviewGenerations = new WeakMap<vscode.WebviewPanel, number>();

    /**
     * パネルごとのPDFプレビュー中断コントローラー。更新時に前の描画処理を停止する。
     */
    private readonly pdfPreviewAbortControllers = new WeakMap<vscode.WebviewPanel, AbortController>();

    /**
     * パネルごとのMermaidのdraw.io変換の中断コントローラー。パネルの破棄で中止し、変換結果を保存しない。
     * 同じパネルの複数の変換は同じコントローラーを共有する（破棄時にまとめて止めるため）。
     */
    private readonly mermaidDrawioAbortControllers = new WeakMap<vscode.WebviewPanel, AbortController>();

    /**
     * 同じパネルのPDFプレビューを順序どおりに実行する処理列。
     */
    private readonly pdfPreviewChains = new WeakMap<vscode.WebviewPanel, Promise<void>>();

    /**
     * 要求IDごとにMermaid描画を中断するコントローラー。
     */
    private readonly mermaidRenderControllers = new Map<string, {

        /**
         * この処理が対象とするWebviewPanel。
         */
        panel: vscode.WebviewPanel;

        /**
         * この描画要求を中断するAbortController。
         */
        controller: AbortController;

        /**
         * Webview要求の応答待ちを維持する進捗通知タイマー。
         */
        progressTimer: ReturnType<typeof setInterval>;
    }>();

    /**
     * 文書ごとに登録されたWebview ready待機者。
     */
    private readonly panelReadyWaiters = new Map<string, Set<PanelReadyWaiter>>();

    /**
     * 文書URIごとの起動Promise。同一文書の二重起動を防ぐ。
     */
    private readonly openingDocuments = new Map<string, Promise<void>>();

    /**
     * WebviewパネルとクライアントIDの対応表。
     */
    private readonly panelClientIds = new WeakMap<vscode.WebviewPanel, string>();

    /**
     * 初期化済みWebviewパネルの集合。
     */
    private readonly panelInitialized = new WeakSet<vscode.WebviewPanel>();

    /**
     * Webviewパネルごとの起動計測値。
     */
    private readonly panelStartupTimings = new WeakMap<vscode.WebviewPanel, StartupTiming>();

    /**
     * 文書ごとの起動計測値。
     */
    private readonly startupTimings = new Map<string, StartupTiming>();

    /**
     * 起動計測が有効な場合に activate() 完了時点で記録する初回activation時間（ミリ秒）。未記録ならundefined。
     */
    startupActivationMs?: number;

    /**
     * 起動計測で直前に割り当てた resolveSequence。計測無効時は増えない。
     */
    private startupResolveSequence = 0;

    /** 移行・設定画面・HTML/PDF出力からのglobal設定書き込みを順序どおり実行するPromise。 */
    private globalSettingsUpdateChain: Promise<void> = Promise.resolve();

    /** 複数Webviewからのプリセット保存・更新が互いに上書きしないようにするキュー。 */
    private outputPresetMutationChain: Promise<void> = Promise.resolve();

    /**
     * 旧globalState設定からVS Code設定への移行処理を共有するPromise。
     */
    private readonly globalSettingsMigration: Promise<void>;

    /**
     * 拡張機能自身の複数設定更新中に設定変更通知が中間状態を送らないようにするカウンター。
     */
    private globalConfigurationUpdateDepth = 0;

    /**
     * 現在選択中のWebviewPanel。未選択ならundefined。
     */
    private activePanel?: vscode.WebviewPanel;

    /**
     * 現在選択中のTextDocument。未選択ならundefined。
     */
    private activeDocument?: vscode.TextDocument;

    /** 右クリック時に各Webviewから受け取ったCopilot Chat添付対象。 */
    private readonly pendingCopilotSelections = new Map<
        vscode.WebviewPanel,
        {
            selection: TextSelection;
            sourceFingerprint: string
        }
    >();

    /** 選択範囲添付の作成・前回添付の置換を直列化する。 */
    private copilotAttachmentQueue: Promise<void> = Promise.resolve();

    /** 本文エディターのリンク先補完に使うファイル・見出し候補の提供元。最初の補完要求で作り、拡張機能の終了時に破棄する。 */
    private linkCompletionProvider: LinkCompletionProvider | undefined;

    /** このワークスペースのChat Viewで前回添付し、拡張機能の再読込後も置き換え対象にする選択範囲ファイル。 */
    private lastCopilotSelectionAttachment?: vscode.Uri;

    /**
     * VS Code連携と起動時計測の状態を初期化する。
     * @param context - 購読の登録や拡張リソース参照に使うVS CodeのExtensionContext。
     * @param startupBenchmarkEnabled - 起動計測を記録するかどうかを示すフラグ。
     * @returns 初期化したインスタンス。
     */
    constructor(
        private readonly context: vscode.ExtensionContext,
        private readonly startupBenchmarkEnabled = false
    ) {
        // 文書変更・設定変更・ワークスペース信頼変更を監視し、Webviewへ状態を反映する。
        context.subscriptions.push(
            vscode.workspace.onDidChangeTextDocument(
                /**
                 * VS Codeから受け取った文書変更を各Webviewへ反映する。
                 * @param event - 変更されたTextDocumentと、その文書への変更内容を含むVS Code通知。
                 */
                (event) => this.onDocumentChanged(event)),
            vscode.workspace.onDidChangeConfiguration(
                /**
                 * 外部設定の変更だけを即時通知し、拡張機能内の複数キー更新は完了後に一度通知する。
                 * @param event - 変更対象の設定を照会できるVS CodeのConfigurationChangeEvent。
                 */
                (event) => {
                    if (event.affectsConfiguration('markdownEasyVisualEditor') &&
                        this.globalConfigurationUpdateDepth === 0) {
                        this.broadcastSettings();
                    }
                }),
            vscode.workspace.onDidGrantWorkspaceTrust(

                () => this.broadcastSettings())
        );
        this.globalSettingsMigration = this.migrateLegacyGlobalSettings().catch(
            /**
             * 移行失敗を記録し、旧値の互換読み込みを維持したままHostの起動を続ける。
             * @param error - 設定移行中に発生した例外。
             */
            (error: unknown) => {
                console.error('Failed to migrate Markdown Easy Visual Editor settings.', error);
            });
    }

    /**
     * Markdown文書をCustom EditorのWebviewへ読み込み、編集同期を開始する。
     * @param document - このcustom editorで開くMarkdown文書。
     * @param webviewPanel - この文書を表示するWebviewPanel。
     */
    async resolveCustomTextEditor(
        document: vscode.TextDocument,
        webviewPanel: vscode.WebviewPanel
    ): Promise<void> {
        // 旧globalState設定の移行完了後に初期設定を送信し、新設定との競合を防ぐ。
        await this.globalSettingsMigration;
        this.ensureDrawioChangeWatcher();
        const documentText = document.getText();
        // 文書とWebviewパネルを登録し、HTML・メッセージ受信・破棄時の後処理を設定する。
        const key = document.uri.toString();
        if (this.startupBenchmarkEnabled) {
            const timing: StartupTiming = {
                uri: key,
                documentLength: documentText.length,
                resolveStartedAt: Date.now(),
                resolveSequence: ++this.startupResolveSequence
            };
            if (this.startupActivationMs !== undefined) timing.activationMs = this.startupActivationMs;
            this.panelStartupTimings.set(webviewPanel, timing);
            this.startupTimings.set(key, timing);
        }
        this.documents.set(key, document);
        // 空文書でもTextDocument.eolとは無関係に、同期本文の座標系をLFへ固定する。
        // 全文の正規化は大きな文書ほど重いため、登録とWebview HTMLの初期本文で同じ結果を使い回す。
        const canonicalText = toCanonicalText(documentText);
        if (!this.canonicalDocumentTexts.has(key)) {
            this.canonicalDocumentTexts.set(key, canonicalText);
        }
        const group = this.panels.get(key) ?? new Set<vscode.WebviewPanel>();
        group.add(webviewPanel);
        this.panels.set(key, group);
        this.activePanel = webviewPanel;
        this.activeDocument = document;

        // Mermaidが含まれる表示文書では、初回描画要求より先にブラウザーと描画ページを準備する。
        // cold起動のブラウザー準備は数秒かかるため、Webviewの読み込みと並行して最も早い時点で始める
        // （初期化完了まで遅らせる案は、初回表示・初回Mermaidとも遅くなることを実測で確認済み）。
        const settings = this.getSettings(document);
        if (settings.viewMode !== 'text' && hasMermaidFence(documentText)) {
            this.prewarmMermaidRenderer();
        }

        const workspaceRoots = (vscode.workspace.workspaceFolders ?? []).map(
            /**
             * 各folderからuriを取り出して一覧化する。
             * @param folder - WebviewのlocalResourceRootsへ加えるワークスペースフォルダー。
             * @returns uriを取り出した変換結果の一覧。
             */
            (folder) => folder.uri);
        webviewPanel.webview.options = {
            enableScripts: true,
            localResourceRoots: [this.context.extensionUri, vscode.Uri.joinPath(document.uri, '..'), ...workspaceRoots]
        };
        webviewPanel.webview.html = this.getWebviewHtml(webviewPanel.webview, document, settings, canonicalText);

        // Webviewからのメッセージを対象文書とパネルに紐付けて処理する。
        const messageDisposable = webviewPanel.webview.onDidReceiveMessage(
            /**
             * @param message - HostとWebviewの間で受け渡すメッセージ。
             */
            (message: WebviewToHostMessage) =>
                this.handleMessage(document, webviewPanel, message)
        );
        webviewPanel.onDidChangeViewState(
            /**
             * パネルがアクティブになった通知に合わせて、現在の文書とパネルを更新する。
             * @param event - 対象WebviewPanelと表示状態を含むVS Codeの状態変更通知。
             */
            (event) => {
                if (event.webviewPanel.active) {
                    this.activePanel = webviewPanel;
                    this.activeDocument = document;
                }
            });
        webviewPanel.onDidDispose(

            () => {
                // パネル破棄時に登録情報・履歴・保留中の操作を文書単位で片付ける。
                this.rejectPanelReady(key, webviewPanel);
                this.pdfPreviewAbortControllers.get(webviewPanel)?.abort();
                this.mermaidDrawioAbortControllers.get(webviewPanel)?.abort();
                for (const [requestId, pending] of this.mermaidRenderControllers) {
                    if (pending.panel !== webviewPanel) continue;
                    pending.controller.abort();
                    clearInterval(pending.progressTimer);
                    this.mermaidRenderControllers.delete(requestId);
                }
                messageDisposable.dispose();
                this.pendingCopilotSelections.delete(webviewPanel);
                group.delete(webviewPanel);
                if (!group.size) {
                    this.panels.delete(key);
                    this.documents.delete(key);
                    this.canonicalDocumentTexts.delete(key);
                    this.changeHistory.delete(key);
                    this.rejectPanelReady(key);
                    const operationKey = this.activeOperationKeysByDocument.get(key);
                    if (operationKey) this.activeOperations.delete(operationKey);
                    this.activeOperationKeysByDocument.delete(key);
                }
                if (this.activePanel === webviewPanel) {
                    this.activePanel = undefined;
                    this.activeDocument = undefined;
                }
            });
    }

    /**
     * 起動計測で記録した値を文書URIに対応する形式で返す。
     * @param uri - 計測対象文書のURIまたはURI文字列。省略時は最新の計測値を返す。
     * @returns resolve開始時刻を除いた起動計測値。未計測ならundefined。
     */
    getStartupTiming(uri?: vscode.Uri | string): Omit<StartupTiming, 'resolveStartedAt'> | undefined {
        const key = typeof uri === 'string' ? uri : uri?.toString();
        const timing = key ? this.startupTimings.get(key) : [...this.startupTimings.values()].at(-1);
        if (!timing) return undefined;
        const { resolveStartedAt: _resolveStartedAt, ...result } = timing;
        return result;
    }

    /**
     * 拡張機能の表示または操作を開始する。
     */
    async openSource(): Promise<void> {
        // 現在アクティブな文書を通常のテキストエディターで隣接表示する。
        if (!this.activeDocument) return;
        await vscode.commands.executeCommand(
            'vscode.openWith',
            this.activeDocument.uri,
            'default',
            vscode.ViewColumn.Beside
        );
    }

    /**
     * OSクリップボードのSVG文字列を既存の画像保存経路で保存し、
     * WebviewへMarkdown画像リンクの挿入を要求する。
     * draw.ioの編集モデルを持つSVGは.drawio.svg、それ以外は.svgで保存する（判定はsaveImagesのサニタイズ時に行う）。
     * @returns 保存と挿入要求が完了したときに解決する。
     */
    async pasteSvgFromClipboard(): Promise<void> {
        const panel = this.activePanel;
        const document = this.activeDocument;
        if (!panel || !document) return;

        const messages = this.getMessages();
        try {
            const clipboardText = await vscode.env.clipboard.readText();
            const svg = normalizeSvgClipboardText(clipboardText);
            if (!svg) {
                void vscode.window.showWarningMessage(messages.host.clipboardSvgInvalid);
                return;
            }

            // 右クリック前までのWebview編集をHostへ反映してから、同じ画像保存先規則を使う。
            await this.waitForWebviewEdits(document);
            const paths = await this.saveImages(document, [
                {
                    name: 'clipboard.svg',
                    mime: 'image/svg+xml',
                    base64: Buffer.from(svg, 'utf8').toString('base64')
                }
            ]);
            if (!paths.length) return;

            // 既存の画像保存応答を再利用し、現在のCodeMirror選択位置へMarkdown画像リンクを挿入する。
            this.post(panel, {
                type: 'imagesSaved',
                requestId: `clipboard-svg-${randomUUID()}`,
                paths
            });
        } catch (error) {
            this.showHostError(error);
        }
    }

    /**
     * アクティブなWebviewへ画像挿入または出力コマンドを送信する。
     * @param command - アクティブWebviewへ送信するHostコマンド。
     */
    sendCommand(command: 'insertImage' | ExportCommand): void {
        // アクティブなWebviewへホストコマンドを送る。
        if (!this.activePanel) return;
        this.post(this.activePanel, { type: 'hostCommand', command });
    }

    /**
     * 指定文書またはアクティブWebviewへPDF/HTML/DOCX/XLSX出力コマンドを転送する。
     * @param command - Webviewへ転送するPDF・HTML・DOCX・XLSXのいずれかの出力コマンド。
     * @param uri - 出力対象のMarkdownまたはTextile文書URI。未指定時はアクティブWebviewへ転送する。
     */
    async exportFromUri(command: ExportCommand, uri?: vscode.Uri): Promise<void> {
        if (!uri) {
            this.sendCommand(command);
            return;
        }
        if (uri.scheme !== 'file' || !isPreviewableDocumentPath(uri.fsPath)) return;

        try {
            const panel = await this.ensureReadyPanel(uri);
            // ここでは変換処理を実行しない。UIと同じhostCommandを同じWebviewへ渡す。
            this.post(panel, { type: 'hostCommand', command });
        } catch (error) {
            this.showHostError(error);
        }
    }

    /**
     * 対象文書のWebviewを取得し、未作成なら開いてready通知を待つ。
     * @param documentUri - ready状態のWebviewPanelを検索・待機する対象文書のURI。
     * @returns 対象文書で準備済みのWebviewPanel。
     */
    private async ensureReadyPanel(documentUri: vscode.Uri): Promise<vscode.WebviewPanel> {
        const readyPanel = this.findReadyPanel(documentUri);
        if (readyPanel) return readyPanel;

        const key = documentUri.toString();
        if (!this.panels.has(key)) {
            let opening = this.openingDocuments.get(key);
            if (!opening) {
                opening = Promise.resolve(
                    vscode.commands.executeCommand('vscode.openWith', documentUri, VIEW_TYPE)
                ).then(
                    /**
                     * 成功値を破棄し、後続のfinallyで待機状態を更新する。
                     */
                    () => undefined).finally(

                        () => {
                            if (this.openingDocuments.get(key) === opening) this.openingDocuments.delete(key);
                        });
                this.openingDocuments.set(key, opening);
            }
            await opening;
        }
        return this.waitForReadyPanel(documentUri);
    }

    /**
     * URIと任意条件に一致する準備済みWebviewPanelを探す。
     * @param documentUri - ready状態のWebviewPanelを検索・待機する対象文書のURI。
     * @returns 条件に一致するWebviewPanel。未登録または条件不一致ならundefined。
     */
    private findReadyPanel(
        documentUri: vscode.Uri,
        matches?: (panel: vscode.WebviewPanel) => boolean
    ): vscode.WebviewPanel | undefined {
        const panels = this.panels.get(documentUri.toString());
        return panels ? [...panels].find(
            /**
             * initializedが条件に一致する最初のpanelを取得する。
             * @param panel - 初期化済みとして登録されているか確認するWebviewPanel。
             * @returns 条件に一致した最初の要素。未検出時はundefined。
             */
            (panel) => this.panelInitialized.has(panel) && (!matches || matches(panel))) : undefined;
    }

    /**
     * Webviewのready通知まで待ち、必要なら対象条件を満たすパネルを返す。
     * @param documentUri - ready状態のWebviewPanelを検索・待機する対象文書のURI。
     * @returns 条件を満たすWebviewPanel。待機中に対象パネルを破棄した場合はPromiseを拒否する。
     */
    private waitForReadyPanel(
        documentUri: vscode.Uri,
        matches?: (panel: vscode.WebviewPanel) => boolean
    ): Promise<vscode.WebviewPanel> {
        const readyPanel = this.findReadyPanel(documentUri, matches);
        if (readyPanel) return Promise.resolve(readyPanel);

        const key = documentUri.toString();
        return new Promise(
            /**
             * 遅延処理の完了または失敗を待機側へ通知する。
             * @param resolve - Promiseの成功を通知する関数。
             * @param reject - Promiseの失敗を通知する関数。
             */
            (resolve, reject) => {
                const waiters = this.panelReadyWaiters.get(key) ?? new Set<PanelReadyWaiter>();
                const timer = setTimeout(
                    /**
                     * 指定時間の経過後に後続処理を実行する。
                     */
                    () => {
                        waiters.delete(waiter);
                        if (!waiters.size) this.panelReadyWaiters.delete(key);
                        reject(new Error('Markdown Easy Visual Editorの準備がタイムアウトしました。'));
                    }, 30_000);
                const waiter: PanelReadyWaiter = {
                    matches,


                    resolve: /**
                     * @param panel - ready状態になり、待機側へ返すWebviewPanel。
                     */ (panel) => {
                            clearTimeout(timer);
                            waiters.delete(waiter);
                            if (!waiters.size) this.panelReadyWaiters.delete(key);
                            resolve(panel);
                        },


                    reject: /**
                     * @param error - 処理に失敗した理由または例外。
                     */ (error) => {
                            clearTimeout(timer);
                            waiters.delete(waiter);
                            if (!waiters.size) this.panelReadyWaiters.delete(key);
                            reject(error);
                        }
                };
                waiters.add(waiter);
                this.panelReadyWaiters.set(key, waiters);
            });
    }

    /**
     * 指定パネルに対応するready待機者を解決し、待機集合を破棄する。
     * @param documentKey - 文書URI文字列をキーにしたready待機者集合を検索するキー。
     * @param panel - ready状態になり、待機側へ返すWebviewPanel。
     */
    private resolvePanelReady(documentKey: string, panel: vscode.WebviewPanel): void {
        const waiters = this.panelReadyWaiters.get(documentKey);
        if (!waiters) return;
        waiters.forEach(
            /**
             * waiterごとに成功結果通知を実行する。
             * @param waiter - waiterの成功結果通知を参照する走査対象。
             */
            (waiter) => {
                if (!waiter.matches || waiter.matches(panel)) waiter.resolve(panel);
            });
        if (!waiters.size) this.panelReadyWaiters.delete(documentKey);
    }

    /**
     * 対象パネルを閉じたとき、対応するready待機者を失敗で解決する。
     * @param documentKey - 文書URI文字列をキーにしたready待機者集合を検索するキー。
     */
    private rejectPanelReady(documentKey: string, panel?: vscode.WebviewPanel): void {
        const waiters = this.panelReadyWaiters.get(documentKey);
        if (!waiters) return;
        const error = new Error('Markdown Easy Visual EditorのWebviewが閉じられました。');
        waiters.forEach(
            /**
             * waiterごとに失敗通知を実行する。
             * @param waiter - waiterの失敗通知を参照する走査対象。
             */
            (waiter) => {
                if (!panel || (waiter.matches && waiter.matches(panel))) waiter.reject(error);
            });
        if (!waiters.size) this.panelReadyWaiters.delete(documentKey);
    }

    /**
     * 拡張機能の処理順序と完了状態を管理する。
     * @param command - アクティブWebviewへ送るundoまたはredoコマンド。
     */
    executeHistoryCommand(command: 'undo' | 'redo'): void {
        // アクティブなパネルが有効な場合だけUndoまたはRedoをWebviewへ送る。
        const panel = this.activePanel;
        if (!panel || !panel.active) return;
        this.post(panel, { type: 'hostCommand', command });
    }

    /**
     * アクティブなビジュアルエディターで「行へ移動」の入力ボックスを開き、指定行の先頭へ移動させる。
     * 移動はアウトラインや見出しリンクと同じ navigateToOffset に goToLine: true を付けて送り、
     * 表示モードごとの扱い（分割表示のスクロール同期、「プレビューのみ」と Marp ではプレビューだけ移動、
     * Marp 以外の全面プレビューでは左右分割へ切り替えてソースへ移動）を共有する。詳細は protocol.ts の goToLine を参照。
     * 入力中に別タブへ切り替えた・パネルを閉じた場合は、古いパネルへ送らず何もしない。
     * 文書本文は変更しない。
     * @returns 入力ボックスが閉じ、移動要求の送信を終えたときに解決する。
     */
    async goToLine(): Promise<void> {
        const panel = this.activePanel;
        const document = this.activeDocument;
        if (!panel || !document || !panel.active || !this.panelInitialized.has(panel)) return;

        const messages = this.getMessages();
        const value = await vscode.window.showInputBox({
            prompt: messages.host.goToLinePrompt(document.lineCount),
            validateInput: /**
             * 入力途中の値を検証する。空欄はエラー表示せず、確定時に何もしない扱いにする。
             * @param input - 入力ボックスの現在値。
             * @returns 不正な値なら検証メッセージ、それ以外は undefined。
             */ (input) => (
                    input.trim() === '' || parseGoToLineInput(input, document.lineCount) !== undefined
                        ? undefined
                        : messages.host.goToLineInvalid
                )
        });
        if (value === undefined) return;
        if (this.activePanel !== panel || !panel.active || !this.panelInitialized.has(panel)) return;

        // 入力中のWebview編集をHostへ反映してから、最新本文の行数とオフセットで移動先を決める。
        await this.waitForWebviewEdits(document);
        if (this.activePanel !== panel || !panel.active || !this.panelInitialized.has(panel)) return;
        const line = parseGoToLineInput(value, document.lineCount);
        if (line === undefined) return;
        this.post(panel, {
            type: 'hostCommand',
            command: 'navigateToOffset',
            offset: canonicalOffsetAt(this.canonicalText(document), { line, character: 0 }),
            goToLine: true
        });
    }

    /**
     * HostまたはWebviewから届いたメッセージを検証し、対応する状態更新へ振り分ける。
     * @param document - メッセージを適用する対象TextDocument。
     * @param panel - このメッセージを送信したWebviewPanel。
     * @param message - HostとWebviewの間で受け渡すメッセージ。
     * @throws 要求の処理や外部リソース操作に失敗した場合。
     */
    private async handleMessage(
        document: vscode.TextDocument,
        panel: vscode.WebviewPanel,
        message: WebviewToHostMessage
    ): Promise<void> {
        hostDebug('[MVE host] message', {
            type: message.type,
            document: document.uri.toString(),
            clientId: 'clientId' in message ? message.clientId : undefined,
            opId: 'opId' in message ? message.opId : undefined,
            baseVersion: 'baseVersion' in message ? message.baseVersion : undefined
        });
        // Webviewから受け取った種別ごとの要求を文書操作やファイル操作へ振り分ける。
        try {
            switch (message.type) {
                case 'detectMarpMarkdown': {
                    if (
                        typeof message.requestId !== 'string' ||
                        message.requestId.length === 0 ||
                        typeof message.markdown !== 'string'
                    ) return;
                    this.marpFrontMatterParser ??= this.loadMarpFrontMatterParser();
                    const isMarp = isMarpMarkdown(message.markdown, this.marpFrontMatterParser);
                    hostDebug('[MVE host] Marp detection completed', { isMarp });
                    this.post(panel, {
                        type: 'marpDetectionResult',
                        requestId: message.requestId,
                        isMarp
                    });
                    return;
                }
                case 'ready':
                    // 初期接続したWebviewへクライアントID・本文・バージョン・設定と、変換タブで切り替えた表示形式を返す。
                    this.panelClientIds.set(panel, message.clientId);
                    this.markStartup(panel, 'webviewReadyMs');
                    this.panelInitialized.delete(panel);
                    this.post(panel, {
                        type: 'init',
                        text: this.canonicalText(document),
                        version: document.version,
                        uri: document.uri.toString(),
                        settings: this.getSettings(document),
                        renderFormat: this.readRenderFormatOverride(document.uri, this.canonicalText(document))
                    });
                    return;
                case 'renderFormatOverride':
                    if (message.format !== undefined && (!isDocumentRenderFormat(message.format) || typeof message.fingerprint !== 'string')) return;
                    await this.storeRenderFormatOverride(document.uri, message.format, message.fingerprint);
                    return;
                case 'initialized':
                    if (this.panelClientIds.get(panel) !== message.clientId) return;
                    this.panelInitialized.add(panel);
                    this.markStartup(panel, 'initializedMs');
                    this.resolvePanelReady(document.uri.toString(), panel);
                    return;
                case 'startupReady':
                    if (this.panelClientIds.get(panel) !== message.clientId) return;
                    if (message.metrics) {
                        const timing = this.panelStartupTimings.get(panel);
                        if (timing) timing.webviewMetrics = message.metrics;
                    }
                    this.markStartup(panel, 'previewReadyMs');
                    return;
                case 'startupMermaidReady':
                    if (this.panelClientIds.get(panel) !== message.clientId) return;
                    this.markStartup(panel, 'firstMermaidReadyMs');
                    return;
                case 'startupRichReady':
                    if (this.panelClientIds.get(panel) !== message.clientId) return;
                    this.markStartup(panel, 'richReadyMs');
                    return;
                case 'startupVisibleMermaidReady': {
                    if (this.panelClientIds.get(panel) !== message.clientId) return;
                    const timing = this.panelStartupTimings.get(panel);
                    if (timing && timing.visibleMermaidReadyMs === undefined) timing.visibleMermaidCount = message.visibleCount;
                    this.markStartup(panel, 'visibleMermaidReadyMs');
                    return;
                }
                case 'startupMarpStage': {
                    if (this.panelClientIds.get(panel) !== message.clientId) return;
                    const timing = this.panelStartupTimings.get(panel);
                    if (!timing) return;
                    const stages = timing.marpStages ?? (timing.marpStages = []);
                    stages.push({
                        stage: message.stage,
                        detail: message.detail,
                        elapsedMs: Date.now() - timing.resolveStartedAt
                    });
                    if (stages.length > 24) stages.shift();
                    return;
                }
                case 'copilotSelectionContext':
                    this.activePanel = panel;
                    this.activeDocument = document;
                    for (const pendingPanel of this.pendingCopilotSelections.keys()) {
                        if (pendingPanel !== panel) this.pendingCopilotSelections.delete(pendingPanel);
                    }
                    if (
                        message.selection &&
                        Number.isInteger(message.selection.from) &&
                        Number.isInteger(message.selection.to) &&
                        message.selection.from >= 0 &&
                        message.selection.from < message.selection.to &&
                        typeof message.sourceFingerprint === 'string'
                    ) {
                        this.pendingCopilotSelections.set(panel, {
                            selection: message.selection,
                            sourceFingerprint: message.sourceFingerprint
                        });
                    } else {
                        this.pendingCopilotSelections.delete(panel);
                    }
                    return;
                case 'localChanges':
                    await this.queueWebviewEdit(document, panel, message);
                    return;
                case 'historyCommand': {
                    await this.queueHistoryCommand(document, panel, message);
                    return;
                }
                case 'saveImages': {
                    const paths = await this.saveImages(document, message.images, message.imageDirectory);
                    this.post(panel, { type: 'imagesSaved', requestId: message.requestId, paths });
                    return;
                }
                case 'createDrawioSvg': {
                    const relativePath = await this.createDrawioSvg(document, message.imageDirectory);
                    this.post(panel, { type: 'drawioSvgCreated', requestId: message.requestId, path: relativePath });
                    return;
                }
                case 'convertMermaidToDrawio': {
                    let controller = this.mermaidDrawioAbortControllers.get(panel);
                    if (!controller || controller.signal.aborted) {
                        controller = new AbortController();
                        this.mermaidDrawioAbortControllers.set(panel, controller);
                    }
                    const relativePath = await this.convertMermaidToDrawioSvg(
                        document, message.source, message.imageDirectory, controller.signal);
                    if (relativePath === undefined) {
                        // 導入案内（VS Codeの通知）は表示済み。Webviewの処理中表示を解除するため失敗を返す。
                        // Webviewは同じ案内文をボタンの近くのトーストにも出し、押した場所で結果が分かるようにする。
                        this.post(panel, {
                            type: 'operationFailed',
                            requestId: message.requestId,
                            message: this.getMessages().host.drawioExtensionMissing
                        });
                        return;
                    }
                    this.post(panel, { type: 'mermaidDrawioConverted', requestId: message.requestId, path: relativePath });
                    return;
                }
                case 'pickImage': {
                    const { paths, savedCount } = await this.pickAndSaveImages(document, message.imageDirectory);
                    this.post(panel, { type: 'imagesSaved', requestId: message.requestId, paths, savedCount });
                    return;
                }
                case 'checkLocalResources': {
                    const diagnostics = await this.checkLocalResources(document, message.markdown);
                    this.post(panel, { type: 'localResourcesChecked', requestId: message.requestId, diagnostics });
                    return;
                }
                case 'requestLinkCompletions': {
                    // 補完は入力中の補助なので、失敗しても通知せず空の候補を返し、Webviewの待機を終わらせる。
                    try {
                        const linkCompletion = this.getLinkCompletionProvider();
                        if (message.kind === 'headings') {
                            const headings = await linkCompletion.listHeadings(
                                document.uri,
                                typeof message.path === 'string' ? message.path : '');
                            this.post(panel, { type: 'linkCompletions', requestId: message.requestId, headings });
                        } else {
                            const paths = await linkCompletion.listFiles(document.uri);
                            this.post(panel, { type: 'linkCompletions', requestId: message.requestId, paths });
                        }
                    } catch (error) {
                        hostDebug('link completion failed', { error: errorMessage(error) });
                        this.post(panel, {
                            type: 'linkCompletions',
                            requestId: message.requestId,
                            ...(message.kind === 'headings' ? { headings: [] } : { paths: [] })
                        });
                    }
                    return;
                }
                case 'renderMermaid': {
                    this.markStartup(panel, 'firstMermaidRequestedMs');
                    const previous = this.mermaidRenderControllers.get(message.requestId);
                    if (previous) {
                        previous.controller.abort();
                        clearInterval(previous.progressTimer);
                    }
                    const controller = new AbortController();
                    const progressTimer = setInterval(
                        () => this.post(panel, { type: 'mermaidRenderProgress', requestId: message.requestId }),
                        MERMAID_RENDER_PROGRESS_INTERVAL_MS
                    );
                    this.mermaidRenderControllers.set(message.requestId, { panel, controller, progressTimer });
                    this.post(panel, { type: 'mermaidRenderProgress', requestId: message.requestId });
                    try {
                        const settings = this.getSettings(document);
                        const rendered = await renderPeleMermaid(
                            message.source,
                            message.theme,
                            vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'pele-render-worker.js').fsPath,
                            () => acquirePdfBrowser(this.getLanguage()),
                            controller.signal,
                            {
                                fontFamily: settings.previewFontFamily,
                                fontSize: normalizeMermaidFontSize(
                                    message.fontSize ?? settings.mermaidFontSize
                                ),
                                resourceScope: document.uri.toString(),
                                resolveImages: (sources, signal) => resolveMermaidImageSources(
                                    sources,
                                    (source) => this.readMermaidLocalImage(document, source),
                                    signal
                                )
                            }
                        );
                        if (controller.signal.aborted) return;
                        this.post(panel, {
                            type: 'mermaidRendered',
                            requestId: message.requestId,
                            svg: namespaceMermaidSvg(rendered.svg, `mve-${message.requestId}`),
                            pngBase64: rendered.pngBase64,
                            interactions: rendered.interactions,
                            ariaLabel: rendered.ariaLabel
                        });
                    } catch (error) {
                        if (controller.signal.aborted) return;
                        this.post(panel, {
                            type: 'mermaidRendered',
                            requestId: message.requestId,
                            error: errorMessage(error),
                            rendererUnavailable: error instanceof PeleRendererUnavailableError
                        });
                    } finally {
                        if (this.mermaidRenderControllers.get(message.requestId)?.controller === controller) {
                            clearInterval(progressTimer);
                            this.mermaidRenderControllers.delete(message.requestId);
                        }
                    }
                    return;
                }
                case 'cancelMermaidRender': {
                    const pending = this.mermaidRenderControllers.get(message.requestId);
                    if (pending?.panel === panel) {
                        pending.controller.abort();
                        clearInterval(pending.progressTimer);
                        this.mermaidRenderControllers.delete(message.requestId);
                    }
                    return;
                }
                case 'setEditorTheme': {
                    const config = vscode.workspace.getConfiguration('markdownEasyVisualEditor');
                    await config.update('editor.theme', message.theme, vscode.ConfigurationTarget.Global);
                    this.broadcastSettings();
                    return;
                }
                case 'setImageDirectory': {
                    const normalized = resolveImageDirectoryRule(message.directory, 'document');
                    if (!normalized) throw new Error(this.getMessages().host.invalidImageDirectory);
                    const config = vscode.workspace.getConfiguration('markdownEasyVisualEditor', document.uri);
                    const inspected = config.inspect<string>('images.directory');
                    const target = inspected?.workspaceFolderValue !== undefined
                        ? vscode.ConfigurationTarget.WorkspaceFolder
                        : inspected?.workspaceValue !== undefined
                            ? vscode.ConfigurationTarget.Workspace
                            : vscode.ConfigurationTarget.Global;
                    await config.update('images.directory', message.directory.trim(), target);
                    this.broadcastSettings();
                    return;
                }
                case 'setFontFamilies': {
                    const fontSettings: FontFamilySettings = {
                        editorFontFamily: normalizeFontFamily(message.editorFontFamily),
                        previewFontFamily: normalizeFontFamily(message.previewFontFamily)
                    };
                    await this.updateGlobalConfiguration([
                        [GLOBAL_CONFIGURATION_KEYS.editorFontFamily, fontSettings.editorFontFamily],
                        [GLOBAL_CONFIGURATION_KEYS.previewFontFamily, fontSettings.previewFontFamily]
                    ]);
                    this.broadcastSettings();
                    return;
                }
                case 'setMermaidFontSize': {
                    const fontSize = normalizeMermaidFontSize(message.fontSize);
                    await this.updateGlobalConfiguration([
                        [GLOBAL_CONFIGURATION_KEYS.mermaidFontSize, fontSize]
                    ]);
                    this.broadcastSettings();
                    return;
                }
                case 'setViewMode':
                    await this.updateGlobalConfiguration([[GLOBAL_CONFIGURATION_KEYS.viewMode, message.viewMode]]);
                    this.broadcastSettings();
                    return;
                case 'setOutlineVisible':
                    await this.updateGlobalConfiguration([[GLOBAL_CONFIGURATION_KEYS.outlineVisible, message.visible]]);
                    this.broadcastSettings();
                    return;
                case 'setScrollSyncEnabled':
                    await this.updateGlobalConfiguration([[GLOBAL_CONFIGURATION_KEYS.scrollSyncEnabled, message.enabled]]);
                    this.broadcastSettings();
                    return;
                case 'setPreviewImageResizeControlsVisible':
                    await this.updateGlobalConfiguration([
                        [GLOBAL_CONFIGURATION_KEYS.previewImageResizeControlsVisible, message.visible]
                    ]);
                    this.broadcastSettings();
                    return;
                case 'setPreviewMermaidDrawioButtonVisible':
                    await this.updateGlobalConfiguration([
                        [GLOBAL_CONFIGURATION_KEYS.previewMermaidDrawioButtonVisible, message.visible === true]
                    ]);
                    this.broadcastSettings();
                    return;
                case 'setHeadingNumbering':
                    await this.updateGlobalConfiguration([
                        [GLOBAL_CONFIGURATION_KEYS.headingNumbering, normalizeHeadingNumberingMode(message.mode)]
                    ]);
                    this.broadcastSettings();
                    return;
                case 'setPdfOptions':
                    // Webviewからの入力値を正規化して保存し、開いている全Webviewへ同じ設定を通知する。
                    {
                        const fontSettings = this.getFontSettings();
                        const options = normalizePdfOptions(message.options);
                        options.fontFamily = fontSettings.previewFontFamily || DEFAULT_PDF_OPTIONS.fontFamily;
                        await this.updateGlobalConfiguration(pdfConfigurationEntries(options));
                    }
                    this.broadcastSettings();
                    return;
                case 'setHtmlOptions':
                    {
                        const options = normalizeHtmlExportSettings(message.options);
                        await this.updateGlobalConfiguration([
                            [GLOBAL_CONFIGURATION_KEYS.html.embedImages, options.embedImages],
                            [GLOBAL_CONFIGURATION_KEYS.html.convertLinkedMarkdown, options.convertLinkedMarkdown],
                            [GLOBAL_CONFIGURATION_KEYS.html.showOutlineSidebar, options.showOutlineSidebar],
                            [GLOBAL_CONFIGURATION_KEYS.html.saveWithoutDialog, options.saveWithoutDialog]
                        ]);
                        this.broadcastSettings();
                    }
                    return;
                case 'setDocxOptions':
                    {
                        const options = normalizeDocxExportSettings(message.options);
                        await this.updateGlobalConfiguration([
                            [GLOBAL_CONFIGURATION_KEYS.docx.saveWithoutDialog, options.saveWithoutDialog]
                        ]);
                        this.broadcastSettings();
                    }
                    return;
                case 'setXlsxOptions':
                    {
                        const options = normalizeXlsxExportSettings(message.options);
                        await this.updateGlobalConfiguration([
                            [GLOBAL_CONFIGURATION_KEYS.xlsx.saveWithoutDialog, options.saveWithoutDialog]
                        ]);
                        this.broadcastSettings();
                    }
                    return;
                case 'saveOutputPreset':
                    await this.queueOutputPresetMutation(() => this.saveOutputPreset(message.name, message.values, message.presetId));
                    this.broadcastSettings();
                    return;
                case 'renameOutputPreset':
                    await this.queueOutputPresetMutation(() => this.renameOutputPreset(message.presetId, message.name));
                    this.broadcastSettings();
                    return;
                case 'deleteOutputPreset':
                    await this.queueOutputPresetMutation(() => this.deleteOutputPreset(message.presetId));
                    this.broadcastSettings();
                    return;
                case 'restoreOutputPreset':
                    await this.queueOutputPresetMutation(() => this.restoreOutputPreset(message.preset, message.index));
                    this.broadcastSettings();
                    return;
                case 'applyOutputPreset':
                    // Webviewは選んだ時点で値を画面に出している。失敗時も実際の値を届けてから完了を知らせ、画面を実値へ戻させる。
                    await runOutputPresetApply({
                        apply: () => this.queueOutputPresetMutation(() => this.applyOutputPreset(message.presetId)),
                        broadcast: () => this.broadcastSettings(),
                        acknowledge: (succeeded) => this.post(panel, {
                            type: 'outputPresetApplied',
                            presetId: message.presetId,
                            applyId: message.applyId,
                            succeeded
                        })
                    });
                    return;
                case 'importOutputPresets':
                    if (await this.queueOutputPresetMutation(() => this.importOutputPresetFile())) this.broadcastSettings();
                    return;
                case 'exportOutputPresets':
                    await this.queueOutputPresetMutation(() => this.exportOutputPresetFile());
                    return;
                case 'openSource':
                    this.activeDocument = document;
                    await this.openSource();
                    return;
                case 'openResource':
                    await this.openResource(
                        document,
                        message.href,
                        message.workspaceRooted === true,
                        message.internal === true
                    );
                    return;
                case 'copySectionLink': {
                    let copiedLink: string;
                    if (message.scope === 'workspace') {
                        if (!vscode.workspace.getWorkspaceFolder(document.uri)) {
                            this.post(panel, { type: 'workspaceSectionLinkUnavailable' });
                            return;
                        }
                        copiedLink = workspaceSectionMarkdownLink(
                            message.text,
                            message.id,
                            vscode.workspace.asRelativePath(document.uri, false)
                        );
                    } else {
                        copiedLink = sectionMarkdownLink(message.text, message.id);
                    }
                    await vscode.env.clipboard.writeText(copiedLink);
                    this.post(panel, { type: 'sectionLinkCopied' });
                    return;
                }
                case 'requestResync': {
                    // 直前までの編集連鎖を待ってから、最新本文と操作適用状態を返す。
                    const documentKey = document.uri.toString();
                    await (this.editChains.get(documentKey) ?? Promise.resolve()).catch(
                        /**
                         * 直前の編集失敗を読み飛ばし、再同期メッセージを送信する。
                         */
                        () => undefined);
                    this.post(panel, {
                        type: 'resyncRequired',
                        clientId: message.clientId,
                        opId: message.opId,
                        operationApplied: message.opId
                            ? this.wasOperationApplied(documentKey, message.clientId, message.opId)
                            : undefined,
                        text: this.canonicalText(document),
                        version: document.version,
                        reason: message.reason
                    });
                    return;
                }
                case 'exportPdf': {
                    if (!vscode.workspace.isTrusted) {
                        throw new Error(this.getMessages().host.pdfTrustRequired);
                    }
                    const snapshot = await this.verifyExportSnapshot(document, message);
                    const result = await vscode.window.withProgress(
                        {
                            location: vscode.ProgressLocation.Notification,
                            title: this.getMessages().host.pdfProgress, cancellable: false
                        },
                        () => exportWithEngine({
                            documentUri: document.uri,
                            markdown: snapshot.markdown,
                            format: 'pdf',
                            rendering: snapshot.rendering,
                            editorTheme: message.editorTheme ?? 'dark',
                            pdfOptions: message.options
                        })
                    );
                    const target = result?.target;
                    if (target) {
                        this.post(panel, { type: 'pdfExported', requestId: message.requestId, path: target.fsPath });
                        const messages = this.getMessages();
                        void vscode.window.showInformationMessage(messages.host.pdfExported(target.fsPath), messages.host.open).then(
                            /**
                             * @param choice - PDF出力後に選択されたOpenアクション。未選択時はundefined。
                             */
                            (choice) => {
                                if (choice === messages.host.open) void vscode.env.openExternal(target);
                            });
                    } else {
                        this.post(panel, {
                            type: 'operationFailed',
                            requestId: message.requestId,
                            message: this.getMessages().host.saveCanceled
                        });
                    }
                    return;
                }
                case 'exportHtml': {
                    if (!vscode.workspace.isTrusted) {
                        throw new Error(this.getMessages().host.htmlTrustRequired);
                    }
                    const snapshot = await this.verifyExportSnapshot(document, message);
                    const result = await vscode.window.withProgress(
                        {
                            location: vscode.ProgressLocation.Notification,
                            title: this.getMessages().host.htmlProgress, cancellable: false
                        },
                        () => exportWithEngine({
                            documentUri: document.uri,
                            markdown: snapshot.markdown,
                            format: 'html',
                            rendering: snapshot.rendering,
                            editorTheme: message.editorTheme ?? 'dark',
                            pdfOptions: {
                                ...this.getPdfOptions(),
                                textReplacements: message.textReplacements
                            },
                            htmlOptions: message.options
                        })
                    );
                    if (result) {
                        this.post(panel, {
                            type: 'htmlExported',
                            requestId: message.requestId,
                            paths: result.paths.map(
                                (item) => item.fsPath)
                        });
                        const messages = this.getMessages();
                        void vscode.window.showInformationMessage(
                            messages.host.htmlExported(result.target.fsPath),
                            messages.host.open
                        ).then(
                            /**
                             * HTML出力完了メッセージの選択に応じて専用プレビューで開く。
                             * @param choice - 出力したHTMLを開く操作。選択されない場合はundefined。
                             */
                            (choice) => {
                                if (choice === messages.host.open) void openHtmlPreview(result.target);
                            });
                    } else {
                        this.post(panel, {
                            type: 'operationFailed',
                            requestId: message.requestId,
                            message: this.getMessages().host.saveCanceled
                        });
                    }
                    return;
                }
                case 'exportDocx': {
                    // ローカル画像の読込とブラウザー起動を伴うため、PDF/HTMLと同じく信頼済みワークスペースに限る。
                    if (!vscode.workspace.isTrusted) {
                        throw new Error(this.getMessages().host.docxTrustRequired);
                    }
                    const snapshot = await this.verifyExportSnapshot(document, message);
                    const result = await vscode.window.withProgress(
                        {
                            location: vscode.ProgressLocation.Notification,
                            title: this.getMessages().host.docxProgress, cancellable: false
                        },
                        () => exportWithEngine({
                            documentUri: document.uri,
                            markdown: snapshot.markdown,
                            format: 'docx',
                            rendering: snapshot.rendering,
                            editorTheme: message.editorTheme ?? 'dark',
                            // PDF出力と同じく、Webviewが要求時点で固定した印刷設定で組版する。
                            pdfOptions: message.pdfOptions,
                            docxOptions: normalizeDocxExportSettings(message.options)
                        })
                    );
                    if (result) {
                        const target = result.target;
                        this.post(panel, { type: 'docxExported', requestId: message.requestId, path: target.fsPath });
                        const messages = this.getMessages();
                        void vscode.window.showInformationMessage(messages.host.docxExported(target.fsPath), messages.host.open).then(
                            /**
                             * DOCX出力後に「開く」が選ばれたら、OSの関連付けアプリ（Word等）で開く。
                             * @param choice - 選択された操作。通知を閉じた場合はundefined。
                             */
                            (choice) => {
                                if (choice === messages.host.open) void vscode.env.openExternal(target);
                            });
                    } else {
                        this.post(panel, {
                            type: 'operationFailed',
                            requestId: message.requestId,
                            message: this.getMessages().host.saveCanceled
                        });
                    }
                    return;
                }
                case 'exportXlsx': {
                    // ローカル画像の読込とブラウザー起動を伴うため、PDF/HTML/DOCXと同じく信頼済みワークスペースに限る。
                    if (!vscode.workspace.isTrusted) {
                        throw new Error(this.getMessages().host.xlsxTrustRequired);
                    }
                    const snapshot = await this.verifyExportSnapshot(document, message);
                    const result = await vscode.window.withProgress(
                        {
                            location: vscode.ProgressLocation.Notification,
                            title: this.getMessages().host.xlsxProgress, cancellable: false
                        },
                        () => exportWithEngine({
                            documentUri: document.uri,
                            markdown: snapshot.markdown,
                            format: 'xlsx',
                            rendering: snapshot.rendering,
                            editorTheme: message.editorTheme ?? 'dark',
                            // PDF出力と同じく、Webviewが要求時点で固定した印刷設定で組版する。
                            pdfOptions: message.pdfOptions,
                            xlsxOptions: normalizeXlsxExportSettings(message.options)
                        })
                    );
                    if (result) {
                        const target = result.target;
                        this.post(panel, { type: 'xlsxExported', requestId: message.requestId, path: target.fsPath });
                        const messages = this.getMessages();
                        // セルに収まらず落とした内容があれば、成功通知の代わりに警告通知で件数と要約を示す（出力は残す）。
                        const warningSummary = summarizeExportWarnings(result.warnings);
                        const notice = warningSummary.count
                            ? vscode.window.showWarningMessage(
                                messages.host.xlsxExportedWithWarnings(target.fsPath, warningSummary.count, warningSummary.summary),
                                messages.host.open)
                            : vscode.window.showInformationMessage(messages.host.xlsxExported(target.fsPath), messages.host.open);
                        void notice.then(
                            /**
                             * XLSX出力後に「開く」が選ばれたら、OSの関連付けアプリ（Excel等）で開く。
                             * @param choice - 選択された操作。通知を閉じた場合はundefined。
                             */
                            (choice) => {
                                if (choice === messages.host.open) void vscode.env.openExternal(target);
                            });
                    } else {
                        this.post(panel, {
                            type: 'operationFailed',
                            requestId: message.requestId,
                            message: this.getMessages().host.saveCanceled
                        });
                    }
                    return;
                }
                case 'renderPdfPreview': {
                    if (!vscode.workspace.isTrusted) {
                        throw new Error(this.getMessages().host.pdfTrustRequired);
                    }
                    const generation = (this.pdfPreviewGenerations.get(panel) ?? 0) + 1;
                    this.pdfPreviewGenerations.set(panel, generation);
                    this.pdfPreviewAbortControllers.get(panel)?.abort();
                    const controller = new AbortController();
                    this.pdfPreviewAbortControllers.set(panel, controller);
                    const previous = this.pdfPreviewChains.get(panel);


                    const isPanelActive = /**
                     * 拡張機能の条件を判定する。
                     * @returns 条件が成立したかを示す真偽値。
                     */ (): boolean => panel.active;
                    const previewPromise = (
                        /**
                         * 同一パネルのPDFプレビュー要求を順番に実行し、古い世代の結果を破棄する。
                         */
                        async () => {
                            if (previous) await previous.catch(
                                /**
                                 * 直前のPDFプレビュー失敗を読み飛ばし、次の要求を続行する。
                                 */
                                () => undefined);
                            if (this.pdfPreviewGenerations.get(panel) !== generation || !isPanelActive()) return;
                            console.info(`[Markdown Easy Visual Editor] PDF preview queued request started: ${message.requestId}`);
                            try {
                                const pdf = await renderPdf({
                                    html: message.html,
                                    css: message.css,
                                    options: message.options,
                                    editorTheme: message.editorTheme,
                                    documentUri: document.uri,
                                    language: this.getLanguage(),
                                    purpose: 'preview',
                                    signal: controller.signal
                                });
                                if (this.pdfPreviewGenerations.get(panel) !== generation || !isPanelActive()) return;
                                this.post(panel, {
                                    type: 'pdfPreviewReady',
                                    requestId: message.requestId,
                                    pdfBase64: pdf.toString('base64')
                                });
                            } catch (error) {
                                if (!controller.signal.aborted) throw error;
                            } finally {
                                if (this.pdfPreviewAbortControllers.get(panel) === controller) this.pdfPreviewAbortControllers.delete(panel);
                            }
                        })();
                    this.pdfPreviewChains.set(panel, previewPromise);
                    await previewPromise;
                    return;
                }
            }
        } catch (error) {
            // 編集要求は再同期へ、それ以外の要求は失敗通知へ変換する。
            if (message.type === 'localChanges') {
                const documentKey = document.uri.toString();
                const operationKey = operationIdentity(message.clientId, message.opId);
                this.activeOperations.delete(operationKey);
                if (this.activeOperationKeysByDocument.get(documentKey) === operationKey) {
                    this.activeOperationKeysByDocument.delete(documentKey);
                }
                this.sendResync(panel, document, message.clientId, message.opId, errorMessage(error));
                return;
            }
            if (message.type === 'historyCommand') {
                console.warn('[Markdown Easy Visual Editor] History command was not executed.', error);
                return;
            }
            const requestId = 'requestId' in message ? message.requestId : undefined;
            const text = errorMessage(error);
            if (message.type === 'detectMarpMarkdown') {
                hostDebug('[MVE host] Marp detection failed', { error: text });
                this.post(panel, { type: 'operationFailed', requestId, message: text });
                return;
            }
            this.post(panel, { type: 'operationFailed', requestId, message: text });
            void vscode.window.showErrorMessage(`${this.getMessages().host.errorPrefix}: ${text}`);
        }
    }

    /**
     * Extension Hostから遅延読込するMarp用YAMLパーサーを取得する。
     * @returns Marp front matterを真偽値として判定する関数。
     */
    private loadMarpFrontMatterParser(): MarpFrontMatterParser {
        const extensionEntry = vscode.Uri.joinPath(
            this.context.extensionUri,
            'dist',
            'extension.js'
        ).fsPath;
        const requireFromExtension = createRequire(extensionEntry);
        const parserModule = requireFromExtension('./marp-yaml.cjs') as {
            parseMarpFrontMatter: MarpFrontMatterParser;
        };
        return parserModule.parseMarpFrontMatter;
    }

    /**
     * 拡張機能の変更または利用者の操作意図を記録し、後続処理へ渡す。
     * @param document - 編集またはUndo/Redo対象のTextDocument。
     * @param panel - 編集またはUndo/Redo要求元のWebviewPanel。
     * @param message - HostとWebviewの間で受け渡すメッセージ。
     */
    private async queueWebviewEdit(
        document: vscode.TextDocument,
        panel: vscode.WebviewPanel,
        message: Extract<WebviewToHostMessage, {
            /**
             * Webviewから届いた文書本文の変更メッセージを選ぶ判別値。
             */
            type: 'localChanges'
        }>
    ): Promise<void> {
        // 同一文書のWebview編集を前の編集完了後に直列実行する。
        const key = document.uri.toString();
        const previous = this.editChains.get(key) ?? Promise.resolve();
        const current = previous
            .catch(
                /**
                 * 直前の編集失敗を読み飛ばし、後続の編集をキューで続行する。
                 */
                () => undefined)
            .then(

                () => this.applyWebviewEdit(document, panel, message));
        this.editChains.set(key, current);
        try {
            await current;
        } finally {
            if (this.editChains.get(key) === current) this.editChains.delete(key);
        }
    }

    /**
     * 拡張機能の変更または利用者の操作意図を記録し、後続処理へ渡す。
     * @param document - 編集またはUndo/Redo対象のTextDocument。
     * @param panel - 編集またはUndo/Redo要求元のWebviewPanel。
     * @param message - HostとWebviewの間で受け渡すメッセージ。
     */
    private async queueHistoryCommand(
        document: vscode.TextDocument,
        panel: vscode.WebviewPanel,
        message: Extract<WebviewToHostMessage, {
            /**
             * Webviewから届いたUndo/Redo要求メッセージを選ぶ判別値。
             */
            type: 'historyCommand'
        }>
    ): Promise<void> {
        // Undo/Redo要求を同一文書の編集キューへ追加し、アクティブなパネルだけで実行する。
        const key = document.uri.toString();
        const previous = this.editChains.get(key) ?? Promise.resolve();
        const current = previous
            .then(
                /**
                 * キュー実行時にクライアントとパネルの有効性を確認し、対象文書へUndo/Redoを送る。
                 */
                async () => {
                    const registeredClientId = this.panelClientIds.get(panel);
                    if (registeredClientId && registeredClientId !== message.clientId) {
                        throw new Error(this.getMessages().host.clientIdMismatch);
                    }
                    if (!panel.active || this.activePanel !== panel || this.activeDocument !== document) return;
                    this.activePanel = panel;
                    this.activeDocument = document;
                    await vscode.commands.executeCommand(message.command);
                });
        this.editChains.set(key, current);
        try {
            await current;
        } finally {
            if (this.editChains.get(key) === current) this.editChains.delete(key);
        }
    }

    /**
     * 拡張機能の状態または本文へ変更を適用し、必要なら以前の状態へ戻す。
     * @param document - 編集またはUndo/Redo対象のTextDocument。
     * @param panel - 編集またはUndo/Redo要求元のWebviewPanel。
     * @param message - HostとWebviewの間で受け渡すメッセージ。
     * @throws クライアント不一致または差分範囲が不正な場合。
     */
    private async applyWebviewEdit(
        document: vscode.TextDocument,
        panel: vscode.WebviewPanel,
        message: Extract<WebviewToHostMessage, {
            /**
             * Webviewから届いた文書本文の変更メッセージを選ぶ判別値。
             */
            type: 'localChanges'
        }>
    ): Promise<void> {
        hostDebug('[MVE host] localChanges received', {
            document: document.uri.toString(),
            clientId: message.clientId,
            opId: message.opId,
            baseVersion: message.baseVersion,
            documentVersion: document.version,
            changeCount: message.changes.length,
            changes: message.changes.slice(0, 8)
        });
        // Webviewの差分を履歴へ照合し、必要なら最新位置へ写像してWorkspaceEditを適用する。
        const key = document.uri.toString();
        const registeredClientId = this.panelClientIds.get(panel);
        if (registeredClientId && registeredClientId !== message.clientId) {
            throw new Error(this.getMessages().host.clientIdMismatch);
        }
        const previousApplication = (this.changeHistory.get(key) ?? []).find(
            /**
                 * 同じWebviewクライアントと操作IDの適用履歴を探し、再送を検出する。
             * @param entry - 同じWebview clientIdと操作IDの適用記録かを調べる変更履歴。
             * @returns 条件に一致した最初の要素。未検出時はundefined。
             */
            (entry) => (
                entry.clientId === message.clientId && entry.opId === message.opId
            ));
        if (previousApplication) {
            // 同じ操作IDの再送には保存済みACKを返し、WorkspaceEditを二重適用しない。
            this.post(panel, {
                type: 'editAck',
                clientId: message.clientId,
                opId: message.opId,
                baseVersion: previousApplication.baseVersion,
                version: previousApplication.version,
                changes: previousApplication.changes
            });
            return;
        }

        const currentCanonicalText = this.canonicalText(document);
        const knownCanonicalText = this.canonicalDocumentTexts.get(key);
        if (knownCanonicalText !== undefined && knownCanonicalText !== currentCanonicalText) {
            this.sendResync(panel, document, message.clientId, message.opId, '文書変更通知より先に本文差分を検出したため再同期します。');
            return;
        }
        let changes = message.changes;
        let baseLength = currentCanonicalText.length;
        if (message.baseVersion !== document.version) {
            // 古いバージョンからの差分は履歴を順に適用して現在の本文位置へ写像する。
            const history = this.historySince(key, message.baseVersion, document.version);
            if (!history) {
                this.sendResync(panel, document, message.clientId, message.opId, '差分履歴が不足しているため再同期します。');
                return;
            }
            baseLength = history[0]?.baseLength ?? baseLength;
            validateTextChanges(changes, baseLength);
            for (const entry of history) {
                const before = message.clientId.localeCompare(entry.clientId ?? 'host') < 0;
                changes = mapTextChanges(changes, entry.changes, entry.baseLength, before);
            }
            baseLength = currentCanonicalText.length;
        }
        validateTextChanges(changes, baseLength);
        const baseText = currentCanonicalText;
        // 変更後に期待する本文を計算し、実質的に変更がない要求はACKだけ返す。
        const expected = applyTextChanges(baseText, changes);
        if (expected === baseText) {
            this.post(panel, {
                type: 'editAck',
                clientId: message.clientId,
                opId: message.opId,
                baseVersion: document.version,
                version: document.version,
                changes: []
            });
            return;
        }
        const operationKey = operationIdentity(message.clientId, message.opId);
        this.activeOperations.set(operationKey, {
            panel,
            clientId: message.clientId,
            opId: message.opId,
            appliedBaseVersion: document.version,
            baseText,
            expectedText: expected,
            changes
        });
        this.activeOperationKeysByDocument.set(key, operationKey);
        // 適用中の操作を記録し、後続の文書変更通知で自分の書き込みと判定できるようにする。
        const applied = await applyChangeBatch(document, baseText, changes);
        hostDebug('[MVE host] localChanges apply result', {
            document: document.uri.toString(),
            opId: message.opId,
            applied,
            changeCount: changes.length,
            documentVersion: document.version
        });
        if (!applied) {
            this.activeOperations.delete(operationKey);
            if (this.activeOperationKeysByDocument.get(key) === operationKey) this.activeOperationKeysByDocument.delete(key);
            this.sendResync(panel, document, message.clientId, message.opId, 'WorkspaceEditが差分を適用できませんでした。');
            return;
        }
        // 文書変更通知が届くまで1tick待ち、適用済み操作の判定情報を保持する。
        await new Promise<void>(
            /**
             * 遅延処理の完了または失敗を待機側へ通知する。
             * @param resolve - Promiseの成功を通知する関数。
             */
            (resolve) => setTimeout(resolve, 0));
        const active = this.activeOperations.get(operationKey);
        if (active?.opId === message.opId) {
            this.activeOperations.delete(operationKey);
            if (this.activeOperationKeysByDocument.get(key) === operationKey) this.activeOperationKeysByDocument.delete(key);
            if (this.canonicalText(document) !== active.expectedText) {
                this.sendResync(panel, document, message.clientId, message.opId, '適用後の文書が期待値と一致しません。');
            } else {
                this.post(panel, {
                    type: 'editAck',
                    clientId: message.clientId,
                    opId: message.opId,
                    baseVersion: active.appliedBaseVersion,
                    version: document.version,
                    changes: active.changes
                });
            }
        }
    }

    /**
     * VS Codeから受け取った文書変更を履歴と各Webviewの状態へ反映する。
     * @param event - 変更された文書と変更範囲を含むVS CodeのTextDocumentChangeEvent。
     */
    private onDocumentChanged(event: vscode.TextDocumentChangeEvent): void {
        // VS Codeの変更通知を履歴へ保存し、操作元にはACK、他のパネルには外部変更を通知する。
        const key = event.document.uri.toString();
        const panels = this.panels.get(key);
        if (!panels) return;
        const operationKey = this.activeOperationKeysByDocument.get(key);
        const active = operationKey ? this.activeOperations.get(operationKey) : undefined;
        const nextCanonicalText = toCanonicalText(event.document.getText());
        const previousCanonicalText = this.canonicalDocumentTexts.get(key);
        if (previousCanonicalText === undefined) {
            // パネル登録中は本来到達しない。履歴の基準を捏造せず、現在スナップショットを正として再同期する。
            this.canonicalDocumentTexts.set(key, nextCanonicalText);
            for (const panel of panels) {
                const clientId = this.panelClientIds.get(panel);
                if (clientId) this.sendResync(panel, event.document, clientId, undefined, '同期基準本文を再構築しました。');
            }
            return;
        }

        let changes: TextChange[];
        if (previousCanonicalText === nextCanonicalText) {
            // EOLだけの変更は同期本文上ではno-op。ただしversion遷移は履歴へ残す。
            changes = [];
        } else {
            try {
                changes = canonicalizeContentChanges(previousCanonicalText, event.contentChanges);
                if (applyTextChanges(previousCanonicalText, changes) !== nextCanonicalText) {
                    changes = computeTextChanges(previousCanonicalText, nextCanonicalText);
                }
            } catch (error) {
                console.warn('[Markdown Easy Visual Editor] 文書変更をLF座標へ変換できないため全文差分へフォールバックします。', error);
                changes = computeTextChanges(previousCanonicalText, nextCanonicalText);
            }
        }
        this.canonicalDocumentTexts.set(key, nextCanonicalText);
        hostDebug('[MVE host] document changed', {
            document: key,
            version: event.document.version,
            changeCount: changes.length,
            changes: changes.slice(0, 8),
            activeOpId: active?.opId
        });
        const baseVersion = event.document.version - 1;
        const baseLength = previousCanonicalText.length;
        const matchesActiveOperation = Boolean(
            active
            && baseVersion === active.appliedBaseVersion
            // 変更配列の形ではなく、同じ基準版から期待本文へ到達したかで自分の操作を判定する。
            && nextCanonicalText === active.expectedText
        );
        const entry: ChangeHistoryEntry = {
            baseVersion,
            version: event.document.version,
            baseLength,
            changes,
            clientId: matchesActiveOperation ? active?.clientId : undefined,
            opId: matchesActiveOperation ? active?.opId : undefined
        };
        const history = this.changeHistory.get(key) ?? [];
        history.push(entry);
        if (history.length > 200) history.splice(0, history.length - 200);
        this.changeHistory.set(key, history);
        for (const panel of panels) {
            // 自分の操作が期待値と一致しない場合は、重複適用を避けて後段の再同期へ任せる。
            if (active && panel === active.panel && !matchesActiveOperation) continue;
            if (matchesActiveOperation && active && panel === active.panel) {
                this.post(panel, {
                    type: 'editAck',
                    clientId: active.clientId,
                    opId: active.opId,
                    baseVersion,
                    version: event.document.version,
                    changes
                });
            } else {
                this.post(panel, {
                    type: 'externalChanges',
                    baseVersion,
                    version: event.document.version,
                    changes,
                    clientId: matchesActiveOperation ? active?.clientId : undefined,
                    opId: matchesActiveOperation ? active?.opId : undefined
                });
            }
        }
        if (active) {
            if (operationKey) this.activeOperations.delete(operationKey);
            this.activeOperationKeysByDocument.delete(key);
            if (!matchesActiveOperation) {
                this.sendResync(
                    active.panel,
                    event.document,
                    active.clientId,
                    active.opId,
                    'Webview差分の適用中に別の文書変更を検出したため再同期します。'
                );
            }
        }
    }

    /**
     * 指定したバージョン範囲を途切れなくつなぐ変更履歴を返す。
     * @param key - 文書URI文字列。変更履歴Mapの検索キーとして使う。
     * @param fromVersion - 履歴を開始する文書バージョン。
     * @param toVersion - 履歴を終える文書バージョン。
     * @returns 履歴が連続していれば該当する変更一覧、欠落や範囲不一致があればundefined。
     */
    private historySince(key: string, fromVersion: number, toVersion: number): ChangeHistoryEntry[] | undefined {
        // 指定されたバージョン範囲を連続して埋める履歴だけを抽出し、欠落時は再同期を要求できるようにする。
        const entries = (this.changeHistory.get(key) ?? [])
            .filter(
                /**
                 * 履歴を指定文書版の範囲内に絞る。
                 * @param entry - 指定バージョン範囲に重なる変更履歴エントリー。

                 */
                (entry) => entry.baseVersion >= fromVersion && entry.version <= toVersion)
            .sort(
                /**
                 * 2つの値を比較して並び順を決める。
                 * @param left - baseVersionを比較する左側の変更履歴エントリー。
                 * @param right - baseVersionを比較する右側の変更履歴エントリー。
                 * @returns 2つの要素の順序を示す数値。
                 */
                (left, right) => left.baseVersion - right.baseVersion);
        let version = fromVersion;
        for (const entry of entries) {
            if (entry.baseVersion !== version) return undefined;
            version = entry.version;
        }
        return version === toVersion ? entries : undefined;
    }

    /**
     * 指定したクライアントの操作IDがすでに文書へ適用されたかを調べる。
     * @param key - 文書URI文字列。変更履歴Mapの検索キーとして使う。
     * @param clientId - Webviewクライアント登録を識別するID。
     * @param opId - Webviewが編集要求ごとに付与した操作ID。
     * @returns 指定クライアントの操作IDが変更履歴に記録されているか。
     */
    private wasOperationApplied(key: string, clientId: string, opId: string): boolean {
        // 履歴からクライアントIDと操作IDが一致する適用済み操作を検索する。
        return (this.changeHistory.get(key) ?? []).some(
            /**
              * クライアントIDと操作IDの両方が一致する履歴を判定する。
             * @param entry - 指定clientIdと操作IDが適用済みかを判定する変更履歴エントリー。
              * @returns 両方のIDが一致する場合はtrue。
             */
            (entry) => (
                entry.clientId === clientId && entry.opId === opId
            ));
    }

    /**
     * Webviewから届いた変更処理を文書単位で待ち合わせ、選択範囲の指紋検証を最新本文に対して行えるようにする。
     * @param document - 未完了のWebview編集を待つ対象文書。
     */
    private async waitForWebviewEdits(document: vscode.TextDocument): Promise<void> {
        const key = document.uri.toString();
        while (true) {
            const pending = this.editChains.get(key);
            if (!pending) return;
            await pending.catch(() => undefined);
        }
    }

    /**
     * 選択時の本文指紋が一致し、範囲末尾が現在の本文内にある場合だけ添付範囲を採用する。
     * @param currentText - 最新のLF正規化済み本文。
     * @param pending - Webviewから届いた選択範囲と選択時の本文指紋。
     * @returns 現在も有効な選択範囲。不一致または範囲外なら undefined。
     */
    private resolveCopilotSelectionRange(
        currentText: string,
        pending: { selection: TextSelection; sourceFingerprint: string }
    ): TextSelection | undefined {
        if (
            pending.selection.to > currentText.length ||
            fingerprintText(currentText) !== pending.sourceFingerprint
        ) {
            return undefined;
        }
        return pending.selection;
    }

    /**
     * workbench.action.chat.openが範囲指定に対応するVS Codeの版かを判定する。
     * @returns VS Code 1.106以降なら true。
     */
    private supportsChatRangeAttachments(): boolean {
        const [major, minor] = vscode.version.split('.').map(part => Number.parseInt(part, 10));
        return Number.isFinite(major) && Number.isFinite(minor) &&
            (major > 1 || (major === 1 && minor >= 106));
    }

    /**
     * VS CodeのファイルシステムでURIを stat し、Chatへ添付する一時ファイルが存在するか確認する。
     * stat の失敗は添付不可として扱い、呼び出し元へ false を返す。
     * @param uri - 添付対象文書のURI。
     * @returns stat が成功した場合は true、失敗した場合は false。
     */
    private async chatCanAttachFile(uri: vscode.Uri): Promise<boolean> {
        if (uri.scheme !== 'file') return false;
        try {
            await vscode.workspace.fs.stat(uri);
            return true;
        } catch {
            return false;
        }
    }

    /**
     * Copilot Chat添付用の選択範囲ファイルを作成し、元のファイル名と行位置を保つ。
     * Chatが範囲添付に対応する場合は一時ファイル内の行・列を元文書に合わせ、出所情報を選択範囲の末尾へ加える。
     * @param document - 選択範囲の元となるMarkdown文書。
     * @param canonicalText - LFに正規化した最新本文。
     * @param selection - Copilot Chatへ添付する本文オフセット。
     * @returns 添付対象の一時ファイルURIと、対応版で使う範囲。
     */
    private async createCopilotSelectionAttachment(
        document: vscode.TextDocument,
        canonicalText: string,
        selection: TextSelection
    ): Promise<{
        uri: vscode.Uri;
        range: {
            startLineNumber: number;
            startColumn: number;
            endLineNumber: number;
            endColumn: number;
        };
    }> {
        const startPosition = canonicalPositionAt(canonicalText, selection.from);
        const endPosition = canonicalPositionAt(canonicalText, selection.to);
        const sourcePath = document.uri.scheme === 'file'
            ? vscode.workspace.asRelativePath(document.uri, false)
            : document.uri.toString();
        const safeSourcePath = sourcePath
            .replace(/[\r\n]/g, ' ')
            .replace(/--/g, '- -')
            .replace(/[<>]/g, '');
        const sourceName = path.posix.basename(document.uri.path.replace(/\\/g, '/')) || 'Selection.md';
        const fileName = sourceName.replace(/[<>:"/\\|?*\u0000-\u001f]/g, '_') || 'Selection.md';
        const startLine = startPosition.line + 1;
        const endLine = endPosition.line + 1;
        const metadata = `<!-- Source: ${safeSourcePath}; lines ${startLine}-${endLine} -->`;
        const selectedText = canonicalText.slice(selection.from, selection.to);
        const annotatedSelection = selectedText.endsWith('\n')
            ? `${selectedText.slice(0, -1)} ${metadata}\n`
            : `${selectedText} ${metadata}`;
        const endColumnAdjustment = selectedText.endsWith('\n') ? 0 : metadata.length + 1;
        const contents = `${'\n'.repeat(startPosition.line)}${' '.repeat(startPosition.character)}${annotatedSelection}`;
        const range = {
            startLineNumber: startPosition.line + 1,
            startColumn: startPosition.character + 1,
            endLineNumber: endPosition.line + 1,
            endColumn: endPosition.character + 1 + endColumnAdjustment
        };

        const storageRoot = this.context.storageUri ?? this.context.globalStorageUri;
        const selectionRoot = vscode.Uri.joinPath(storageRoot, 'copilot-selection');
        const attachmentDirectory = vscode.Uri.joinPath(selectionRoot, randomUUID());
        const uri = vscode.Uri.joinPath(attachmentDirectory, fileName);
        await vscode.workspace.fs.createDirectory(selectionRoot);
        await vscode.workspace.fs.createDirectory(attachmentDirectory);
        try {
            await vscode.workspace.fs.writeFile(uri, Buffer.from(contents, 'utf8'));
        } catch (error) {
            try {
                await vscode.workspace.fs.delete(attachmentDirectory, { recursive: true, useTrash: false });
            } catch {
                // 作成途中の一時ディレクトリを削除できなくても、元文書の状態には影響しない。
            }
            throw error;
        }
        return { uri, range };
    }

    /**
     * 前回の拡張機能生成ファイルだけを削除し、Chatのファイル監視に添付チップを外させる。
     * @param uri - 以前Copilot Chatへ添付した選択範囲ファイル。
     * @returns 削除が完了したときに解決する。
     */
    private async deleteCopilotSelectionAttachment(uri: vscode.Uri): Promise<void> {
        const selectionRoot = vscode.Uri.joinPath(
            this.context.storageUri ?? this.context.globalStorageUri,
            'copilot-selection'
        );
        const rootPrefix = `${selectionRoot.path.replace(/\/$/, '')}/`;
        const relativePath = uri.path.startsWith(rootPrefix)
            ? uri.path.slice(rootPrefix.length)
            : '';
        const pathSegments = relativePath.split('/');
        if (
            uri.scheme !== selectionRoot.scheme ||
            uri.authority !== selectionRoot.authority ||
            pathSegments.length !== 2 ||
            !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(pathSegments[0]) ||
            !pathSegments[1] ||
            pathSegments[1] === '.' ||
            pathSegments[1] === '..'
        ) {
            return;
        }

        try {
            await vscode.workspace.fs.delete(uri, { useTrash: false });
        } catch (deleteError) {
            try {
                await vscode.workspace.fs.stat(uri);
            } catch {
                return;
            }
            throw deleteError;
        }

        try {
            await vscode.workspace.fs.delete(vscode.Uri.joinPath(uri, '..'), { useTrash: false });
        } catch {
            // 一時ファイルは削除済みなので、空ディレクトリの後片付けは省略できる。
        }
    }

    /**
     * 選択時点から本文が変わっていないことを確認してから、現在の範囲をCopilot Chatへ添付する。
     * VS Codeの範囲添付APIを使うため、対象版は1.106以降に限定する。
     * @returns 添付処理完了後に値を返さない。失敗時は利用者向けエラーを表示する。
     */
    async attachSelectionToCopilotChat(): Promise<void> {
        const task = this.copilotAttachmentQueue.then(() => this.attachSelectionToCopilotChatCore());
        this.copilotAttachmentQueue = task.catch(() => undefined);
        await task;
    }

    /** 選択中のMarkdown範囲を読み取り、このワークスペースのChat Viewで前回追加した選択範囲添付を置き換える。 */
    private async attachSelectionToCopilotChatCore(): Promise<void> {
        const panel = this.activePanel;
        const document = this.activeDocument;
        const pendingSelection = panel ? this.pendingCopilotSelections.get(panel) : undefined;
        if (!panel || !document || !pendingSelection) return;
        this.pendingCopilotSelections.delete(panel);
        await this.waitForWebviewEdits(document);

        const messages = this.getMessages();
        const registeredCommands = new Set(await vscode.commands.getCommands(true));
        const canonicalText = this.canonicalText(document);
        const selection = this.resolveCopilotSelectionRange(canonicalText, pendingSelection);
        if (!selection) {
            void vscode.window.showErrorMessage(messages.host.copilotSelectionChanged);
            return;
        }
        if (
            !this.supportsChatRangeAttachments() ||
            !registeredCommands.has('workbench.action.chat.open') ||
            !registeredCommands.has('github.copilot.chat.attachSelection')
        ) {
            void vscode.window.showErrorMessage(messages.host.copilotChatUnavailable);
            return;
        }

        let attachment: Awaited<ReturnType<typeof this.createCopilotSelectionAttachment>> | undefined;
        try {
            attachment = await this.createCopilotSelectionAttachment(document, canonicalText, selection);
            const createdAttachment = attachment;
            // Chatの公開コマンドは添付結果を返さないため、対応コマンドとファイルを先に確認する。
            if (!await this.chatCanAttachFile(createdAttachment.uri)) {
                throw new Error(messages.host.copilotChatUnavailable);
            }
            await vscode.commands.executeCommand('workbench.action.chat.open', {
                attachFiles: [{ uri: createdAttachment.uri, range: createdAttachment.range }]
            });
            // コマンド実行後も添付ファイルが利用可能な場合に限り、前回のURIを削除する。
            if (!await this.chatCanAttachFile(createdAttachment.uri)) {
                throw new Error(messages.host.copilotChatUnavailable);
            }
        } catch (error) {
            if (attachment) {
                try {
                    await this.deleteCopilotSelectionAttachment(attachment.uri);
                } catch {
                    // 添付失敗時の一時ファイル削除エラーは元文書やChat入力へ波及させない。
                }
            }
            const detail = errorMessage(error);
            void vscode.window.showErrorMessage(`${messages.host.errorPrefix}: ${detail}`);
            return;
        }
        if (!attachment) return;
        const currentAttachment = attachment;

        const storedPreviousUri = this.context.workspaceState.get<string>(
            COPILOT_SELECTION_ATTACHMENT_STATE_KEY
        );
        let previousAttachment = this.lastCopilotSelectionAttachment;
        if (!previousAttachment && storedPreviousUri) {
            try {
                previousAttachment = vscode.Uri.parse(storedPreviousUri);
            } catch {
                previousAttachment = undefined;
            }
        }
        if (previousAttachment) {
            try {
                await this.deleteCopilotSelectionAttachment(previousAttachment);
            } catch (error) {
                try {
                    await this.deleteCopilotSelectionAttachment(currentAttachment.uri);
                } catch {
                    // 前回添付の削除失敗後に新しい添付を戻せない場合は、通知で状況を伝える。
                }
                const detail = errorMessage(error);
                void vscode.window.showErrorMessage(`${messages.host.errorPrefix}: ${detail}`);
                return;
            }
        }

        this.lastCopilotSelectionAttachment = currentAttachment.uri;
        try {
            await this.context.workspaceState.update(
                COPILOT_SELECTION_ATTACHMENT_STATE_KEY,
                currentAttachment.uri.toString()
            );
        } catch (error) {
            console.error('Failed to persist the latest Copilot selection attachment.', error);
        }
    }

    /**
     * Hostの文書状態を指定したWebviewへ送信し、本文の再同期を行う。
     * @param panel - 再同期要求を送るWebviewPanel。
     * @param document - 再同期対象のTextDocument。
     * @param clientId - Webviewクライアント登録を識別するID。
     * @param opId - Webviewが編集要求ごとに付与した省略可能な操作ID。
     * @param reason - Webviewへ再同期を求める理由の説明文。
     */
    private sendResync(
        panel: vscode.WebviewPanel,
        document: vscode.TextDocument,
        clientId: string,
        opId: string | undefined,
        reason: string
    ): void {
        // 最新本文・バージョン・操作適用状態をパネルへ送り、クライアントを再同期させる。
        this.post(panel, {
            type: 'resyncRequired',
            clientId,
            opId,
            operationApplied: opId ? this.wasOperationApplied(document.uri.toString(), clientId, opId) : undefined,
            text: this.canonicalText(document),
            version: document.version,
            reason
        });
    }

    /**
     * 拡張機能の条件を判定する。
     * @param document - LF正規化した本文を取得するTextDocument。
     * @returns 文書の改行をLFに統一した本文。
     */
    private canonicalText(document: vscode.TextDocument): string {
        return toCanonicalText(document.getText());
    }

    /**
     * 画像ペイロードを保存し、Markdownから参照する相対パスを返す。
     * draw.ioの編集モデルを持つSVGは、貼り付け・ドロップ・ファイル選択のどの経路でもモデルを保って.drawio.svgで保存する。
     * 判定は入力の名前でなく内容で行う。.drawio.svgという名前でもモデルがなければ.svgで保存し、拡張子と内容を一致させる。
     * @param document - 貼付画像の参照先となるMarkdown文書。
     * @param images - 文書へ保存する画像ペイロードの一覧。
     * @param imageDirectory - 文書フォルダーを基準に展開する画像保存先ルール。
     * @returns 保存した画像ファイルのMarkdown相対パス一覧。
     * @throws 未保存文書、サイズ超過、未対応形式、または保存失敗の場合。
     */
    private async saveImages(
        document: vscode.TextDocument,
        images: ImagePayload[],
        imageDirectory = this.getSettings(document).imageDirectory
    ): Promise<string[]> {
        // 画像を設定された保存先へ書き込み、Markdownから参照する相対パスを返す。
        const messages = this.getMessages();
        if (document.uri.scheme === 'untitled') throw new Error(messages.host.imageDocumentMustBeSaved);
        if (!images.length) return [];
        const settings = this.getSettings(document);
        const maxBytes = settings.maxPasteSizeMb * 1024 * 1024;
        const assetDirectory = await this.ensureAssetDirectory(document, imageDirectory);
        const results: string[] = [];

        for (const image of images) {
            // Base64をバイト列へ戻し、サイズ・形式・SVGの安全性を確認して保存する。
            let bytes = Buffer.from(image.base64, 'base64');
            if (bytes.byteLength > maxBytes) {
                throw new Error(messages.app.errors.imageSize(settings.maxPasteSizeMb));
            }
            const extension = extensionForMime(image.mime) ?? imageExtensionFromName(image.name, image.mime);
            if (!extension) throw new Error(messages.host.unsupportedImage(image.mime));
            let isDrawioSvg = false;
            if (extension === 'svg') {
                const source = bytes.toString('utf8');
                const drawioSvg = sanitizeDrawioSvg(source);
                isDrawioSvg = drawioSvg !== undefined;
                bytes = Buffer.from(drawioSvg ?? sanitizeSvg(source), 'utf8');
            }
            const timestamp = compactTimestamp(new Date());
            const fileExtension = isDrawioSvg ? DRAWIO_SVG_EXTENSION : `.${extension}`;
            const name = `pasted-${timestamp}-${randomBytes(3).toString('hex')}${fileExtension}`;
            const target = vscode.Uri.joinPath(assetDirectory, name);
            await vscode.workspace.fs.writeFile(target, bytes);
            const relativePath = relativeUriPath(document.uri, target);
            if (isDrawioSvg) {
                // 監視対象の拡張子で作成した直後の通知は内容の更新ではないため、再読込を通知しない。
                this.selfCreatedDrawioFiles.set(target.toString(), Date.now());
                // リンクを画像として解釈させ、プレビューからdraw.io編集を開けるよう、新規作成の経路と同じくエンコードする。
                results.push(encodeDrawioRelativePath(relativePath));
            } else {
                results.push(relativePath);
            }
        }
        return results;
    }

    /**
     * draw.ioの編集モデルを埋め込んだ表示可能なSVGを作成し、Markdown相対URLを返す。
     * 既存ファイルを上書きせず、書込み成功後にだけ呼出元がリンクを挿入する。
     * @param document - 画像参照の基準となるMarkdown文書。
     * @param imageDirectory - 現在の画像保存先設定。
     * @returns Markdownを壊す文字だけを%エスケープした相対SVG参照。
     * @throws 未保存文書、不正な保存先、同名ファイルの存在、または書込み失敗の場合。
     */
    private async createDrawioSvg(document: vscode.TextDocument, imageDirectory: string): Promise<string> {
        if (document.uri.scheme === 'untitled') {
            throw new Error(this.getMessages().host.imageDocumentMustBeSaved);
        }
        return this.saveNewDrawioSvg(document, imageDirectory, createDrawioPlaceholderSvg());
    }

    /**
     * プレビューのMermaid図を、Draw.io Integration拡張機能に同梱のdraw.ioで編集可能な図形へ変換し、
     * リボンのdraw.io図と同じ規則（保存先・ファイル名・排他作成）で .drawio.svg として保存する。
     * 変換はdraw.ioの「挿入 > Mermaid」と同じ変換器・同じ既定値の版で行い、書き出しはDraw.io Integrationの保存と同じxmlsvgを使う。
     * 変換に失敗した場合はファイルを作らない。文書の書き換えは行わず、呼出元（Webview）が応答の参照でブロックを置き換える。
     * ブラウザーは通信を遮断して使うため（drawioMermaid.ts）、ワークスペースの信頼は求めない。
     * @param document - 画像参照の基準となるMarkdown文書。
     * @param source - コードフェンスの中身のMermaidソース。
     * @param imageDirectory - 現在の画像保存先設定。
     * @param signal - パネルの破棄で中止する信号。中止された場合は変換を止め、ファイルを作らない。
     * @returns Markdownを壊す文字だけを%エスケープした相対SVG参照。Draw.io Integrationがない場合は undefined（導入案内を表示済み）。
     * @throws 未保存文書、同梱draw.ioの欠落、変換の失敗・時間切れ・中止、ブラウザーの起動失敗、保存の失敗の場合。
     */
    private async convertMermaidToDrawioSvg(
        document: vscode.TextDocument,
        source: string,
        imageDirectory: string,
        signal?: AbortSignal
    ): Promise<string | undefined> {
        const messages = this.getMessages();
        if (document.uri.scheme === 'untitled') {
            throw new Error(messages.host.imageDocumentMustBeSaved);
        }
        const drawioExtension = vscode.extensions.getExtension(DRAWIO_EXTENSION_ID);
        if (!drawioExtension) {
            showDrawioExtensionMissing(messages);
            return undefined;
        }
        const webappRoot = resolveDrawioWebappRoot(drawioExtension.extensionPath);
        try {
            await vscode.workspace.fs.stat(vscode.Uri.file(path.join(webappRoot, 'index.html')));
        } catch {
            throw new Error(messages.host.drawioConverterUnavailable);
        }
        const browser = await acquirePdfBrowser(this.getLanguage());
        const svg = await convertMermaidToDrawioSvg({
            browser,
            webappRoot,
            source,
            options: readDrawioEditorOptions(document.uri),
            signal
        });
        // 変換の完了とパネルの破棄が重なった場合も、参照されないファイルを残さない。
        signal?.throwIfAborted();
        return this.saveNewDrawioSvg(document, imageDirectory, svg);
    }

    /**
     * draw.io SVGを画像保存先へ新規ファイルとして保存し、Markdown相対URLを返す。
     * 既存ファイルを上書きせず、同じ秒の作成には連番を付ける。保存したファイルは自分の作成として変更通知の対象から外す。
     * @param document - 画像参照の基準となるMarkdown文書。未保存文書の判定は呼出元で行う。
     * @param imageDirectory - 現在の画像保存先設定。
     * @param contents - 保存するUTF-8 SVG。
     * @returns Markdownを壊す文字だけを%エスケープした相対SVG参照。
     * @throws 不正な保存先、同名ファイルの存在が上限まで続いた場合、または書込み失敗の場合。
     */
    private async saveNewDrawioSvg(document: vscode.TextDocument, imageDirectory: string, contents: string): Promise<string> {
        const messages = this.getMessages();
        const directory = await this.ensureAssetDirectory(document, imageDirectory);
        // 貼付画像と同じ秒単位のタイムスタンプ名にする。同じ秒に複数作成した場合は -2, -3 … を付ける。
        const baseName = `diagram-${compactTimestamp(new Date())}`;
        for (let attempt = 1; attempt <= DRAWIO_NAME_ATTEMPTS; attempt++) {
            const name = `${baseName}${attempt === 1 ? '' : `-${attempt}`}${DRAWIO_SVG_EXTENSION}`;
            const target = vscode.Uri.joinPath(directory, name);
            if (await this.tryCreateDrawioSvg(target, contents)) {
                this.selfCreatedDrawioFiles.set(target.toString(), Date.now());
                return encodeDrawioRelativePath(relativeUriPath(document.uri, target));
            }
        }
        throw new Error(messages.host.drawioFileExists);
    }

    /**
     * 指定URIにdraw.io SVGを新規作成する。既存ファイルがあれば何も変更せずfalseを返す。
     * ローカルは `wx` による排他作成で上書きを防ぐ。仮想ファイルシステムのAPIには排他作成がないため
     * 事前に存在を検査する。検査と書込みの間に同名ファイルが作られる余地は残るが、
     * 同じ秒・同じ連番で別の作成が割り込む場合に限られるため許容する。
     * @param target - 作成するファイルのURI。
     * @param contents - 保存するUTF-8 SVG。
     * @returns 作成した場合はtrue、同名ファイルがあった場合はfalse。
     * @throws 存在確認や書込みが衝突以外の理由で失敗した場合。
     */
    private async tryCreateDrawioSvg(target: vscode.Uri, contents: string): Promise<boolean> {
        if (target.scheme === 'file') {
            try {
                await writeDrawioSvgExclusive(target.fsPath, contents);
                return true;
            } catch (error) {
                if ((error as NodeJS.ErrnoException | undefined)?.code === 'EEXIST') return false;
                throw error;
            }
        }
        try {
            await vscode.workspace.fs.stat(target);
            return false;
        } catch (error) {
            if (!isMissingResourceError(error)) throw error;
        }
        await vscode.workspace.fs.writeFile(target, Buffer.from(contents, 'utf8'));
        return true;
    }

    /**
     * ファイル選択ダイアログで選んだ画像を文書へ挿入できる相対パスにする。
     * プレビューで表示できる場所（文書フォルダー配下またはワークスペースフォルダー配下）にある画像は
     * コピーせず、そのファイルを直接参照する。それ以外の画像は相対参照してもプレビューに表示できないため、
     * 貼付画像と同じく画像保存先へコピーする。
     * @param document - 画像を挿入する対象Markdown文書。
     * @param imageDirectory - コピーが必要な画像の保存先ルール。文書フォルダーを基準に展開する。
     * @returns 選択順のMarkdown相対パス一覧と、そのうち保存先へコピーした件数。キャンセル時は空配列と0。
     * @throws 未保存文書、保存先ルールの不正、コピー対象の読込・書込み失敗、サイズ超過、未対応形式の場合。
     */
    private async pickAndSaveImages(
        document: vscode.TextDocument,
        imageDirectory: string
    ): Promise<{ paths: string[]; savedCount: number }> {
        const selected = await vscode.window.showOpenDialog({
            canSelectFiles: true,
            canSelectFolders: false,
            canSelectMany: true,
            filters: { Images: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif', 'apng', 'ico', 'heic', 'heif', 'jxl', 'tif', 'tiff'] },
            openLabel: this.getMessages().ribbon.labels.image
        });
        if (!selected?.length) return { paths: [], savedCount: 0 };
        // 未保存文書には相対パスの基準がないため、参照もコピーもしない。
        if (document.uri.scheme === 'untitled') throw new Error(this.getMessages().host.imageDocumentMustBeSaved);
        const workspaceFolders = (vscode.workspace.workspaceFolders ?? []).map(
            /**
             * ワークスペースフォルダーのURIだけを取り出す。
             * @param folder - 参照可否の判定に使うワークスペースフォルダー。
             * @returns フォルダーのURI。
             */
            (folder) => folder.uri);
        const references: Array<string | undefined> = [];
        const payloads: ImagePayload[] = [];
        for (const uri of selected) {
            const reference = selectedImageReference(document.uri, uri, workspaceFolders);
            references.push(reference);
            if (reference !== undefined) continue;
            // 参照できない画像だけを読み込み、貼付画像と同じ保存処理へ渡す。
            const bytes = await vscode.workspace.fs.readFile(uri);
            payloads.push({
                name: path.basename(uri.fsPath),
                mime: mimeForFile(uri.path),
                base64: Buffer.from(bytes).toString('base64')
            });
        }
        // 保存処理は入力順に相対パスを返すため、参照できなかった位置へ順に戻して選択順を保つ。
        const saved = payloads.length ? await this.saveImages(document, payloads, imageDirectory) : [];
        let savedIndex = 0;
        const paths = references.map(
            /**
             * 直接参照できた画像はそのパスを、コピーした画像は保存先のパスを返す。
             * @param reference - 直接参照するパス。コピーした画像ではundefined。
             * @returns 挿入するMarkdown相対パス。
             */
            (reference) => reference ?? saved[savedIndex++]);
        return { paths, savedCount: saved.length };
    }

    /**
     * 画像保存先規則を文書位置から解決し、必要なディレクトリを用意する。
     * @param document - 画像保存先を解決する対象文書。
     * @param imageDirectory - 文書フォルダーを基準に展開する画像保存先ルール。
     * @returns 作成または確認した画像保存先ディレクトリのURI。
     * @throws 絶対パスや親ディレクトリを含む安全でない設定の場合。
     */
    private async ensureAssetDirectory(document: vscode.TextDocument, imageDirectory: string): Promise<vscode.Uri> {
        // 設定値のプレースホルダーを展開し、安全な相対パスの画像保存先を作成する。
        const normalized = resolveImageDirectoryRule(
            imageDirectory,
            path.basename(document.uri.fsPath, path.extname(document.uri.fsPath))
        );
        if (!normalized) {
            throw new Error(this.getMessages().host.invalidImageDirectory);
        }
        const target = normalized === '.'
            ? vscode.Uri.joinPath(document.uri, '..')
            : vscode.Uri.joinPath(document.uri, '..', ...normalized.split('/'));
        await vscode.workspace.fs.createDirectory(target);
        return target;
    }

    /**
     * Mermaid内の相対・file URI画像をワークスペースルート内で読み込む。
     * @param document - 相対画像の基準Markdown文書。
     * @param source - Mermaid図が参照するローカル画像URIまたはパス。
     * @returns 許可範囲内で読み込めた画像bytes。範囲外または未対応URIはundefined。
     */
    private async readMermaidLocalImage(document: vscode.TextDocument, source: string): Promise<Uint8Array | undefined> {
        if (document.uri.scheme !== 'file') return undefined;
        const clean = decodeLocalResourceSource(source);
        if (!clean || /^(?:[a-z][a-z0-9+.-]*:|[\\/])/i.test(clean) && !/^file:/i.test(clean)) return undefined;
        let uri: vscode.Uri | undefined;
        if (/^file:/i.test(clean)) {
            try {
                uri = vscode.Uri.parse(clean);
                if (uri.authority && uri.authority.toLowerCase() !== 'localhost') return undefined;
            } catch {
                return undefined;
            }
        } else {
            uri = resolveLocalResourceUri(document.uri, clean);
        }
        if (!uri || uri.scheme !== 'file') return undefined;

        const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
        const rootPath = workspaceFolder?.uri.scheme === 'file'
            ? workspaceFolder.uri.fsPath
            : path.dirname(document.uri.fsPath);
        try {
            const [rootRealPath, imageRealPath] = await Promise.all([
                realpath(rootPath),
                realpath(uri.fsPath)
            ]);
            const relative = path.relative(rootRealPath, imageRealPath);
            if (relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return undefined;
            const fileInfo = await stat(imageRealPath);
            if (!fileInfo.isFile() || fileInfo.size > MAX_MERMAID_IMAGE_BYTES) return undefined;
            const file = await open(imageRealPath, 'r');
            try {
                const buffer = Buffer.alloc(MAX_MERMAID_IMAGE_BYTES + 1);
                const { bytesRead } = await file.read(buffer, 0, buffer.byteLength, 0);
                return bytesRead <= MAX_MERMAID_IMAGE_BYTES ? buffer.subarray(0, bytesRead) : undefined;
            } finally {
                await file.close();
            }
        } catch {
            return undefined;
        }
    }

    /**
     * 拡張機能の表示または操作を開始する。
     * @param document - リンク参照を解決して開く基準Markdown文書。
     * @param href - Markdown内のリンク先文字列。相対参照、ファイルパス、file URI、Webview URL、外部URLを受け取る。
     */
    private async openResource(
        document: vscode.TextDocument,
        href: string,
        workspaceRooted = false,
        internal = false
    ): Promise<void> {
        if (internal) {
            if (!isDocumentRelativeResourcePath(href)) return;
            const uri = resolveLocalResourceUri(document.uri, href);
            if (uri) await this.openLocalResource(uri, href);
            return;
        }
        const target = classifyResourceLink(href);
        if (target.kind === 'invalidLocalWebview') return;
        if (target.kind === 'localWebview') {
            await this.openLocalResource(vscode.Uri.file(target.path), href);
            return;
        }
        if (target.kind === 'external') {
            await vscode.env.openExternal(vscode.Uri.parse(target.href));
            return;
        }
        if (target.kind === 'absoluteFile') {
            if (/^file:/i.test(target.href)) {
                const linkedUri = vscode.Uri.parse(target.href);
                await this.openLocalResource(linkedUri.with({ query: '', fragment: '' }), target.href);
                return;
            }
            const uri = resolveLocalResourceUri(document.uri, target.href, workspaceRooted);
            if (uri) await this.openLocalResource(uri, target.href);
            return;
        }
        const uri = resolveLocalResourceUri(document.uri, target.href, workspaceRooted);
        if (uri) await this.openLocalResource(uri, target.href);
    }

    /**
     * 解決済みのローカル参照を開く。
     * draw.io SVGはdraw.io拡張機能の編集画面で開き、Markdownのフラグメントは見出し行へ移動する。
     * それ以外は `vscode.open` で利用者のエディター関連付けに従って開く。
     * @param uri - 呼出元が文書位置・ワークスペース基準で解決したリソースURI。
     * @param href - Markdown上の元のリンク先。フラグメントの取得に使う。
     */
    private async openLocalResource(uri: vscode.Uri, href: string): Promise<void> {
        if (isDrawioSvgReference(uri.path)) {
            await openDrawioSvgEditor(uri, this.getMessages());
            return;
        }
        const fragmentIndex = href.indexOf('#');
        if (fragmentIndex >= 0 && /\.(?:md|markdown|textile)$/i.test(uri.path)) {
            const rawFragment = href.slice(fragmentIndex + 1);
            let id = rawFragment;
            try {
                id = decodeURIComponent(rawFragment);
            } catch {
                // 不正な%エスケープはそのままのIDとして照合する。
            }
            if (id) {
                const target = await vscode.workspace.openTextDocument(uri);
                const format = /\.textile$/i.test(uri.path) ? 'textile' : 'mixed';
                const line = headingLineForAnchor(target.getText(), id, format);
                const editorAssociation = getEditorAssociation(uri);
                const usesMveEditor = editorAssociation === VIEW_TYPE;
                const usesAssociatedCustomEditor = editorAssociation !== undefined
                    && editorAssociation !== 'default'
                    && !usesMveEditor;
                const openUri = usesAssociatedCustomEditor ? uri.with({ fragment: id }) : uri;
                await vscode.commands.executeCommand('vscode.open', openUri);
                if (line !== undefined) {
                    const position = new vscode.Position(line - 1, 0);
                    const activeTabInput = vscode.window.tabGroups.activeTabGroup.activeTab?.input as {
                        viewType?: unknown;
                        uri?: vscode.Uri;
                    } | undefined;
                    const activeCustomEditor = activeTabInput?.viewType === VIEW_TYPE
                        && sameUriResource(activeTabInput.uri, uri);
                    if (activeCustomEditor) {
                        const activePanel = [...(this.panels.get(uri.toString()) ?? [])].find(
                            (candidate) => candidate.active
                        );
                        const panel = activePanel
                            ? this.panelInitialized.has(activePanel)
                                ? activePanel
                                : await this.waitForReadyPanel(uri, (candidate) => candidate === activePanel)
                            : await this.waitForReadyPanel(uri, (candidate) => candidate.active);
                        this.post(panel, {
                            type: 'hostCommand',
                            command: 'navigateToOffset',
                            offset: canonicalOffsetAt(this.canonicalText(target), {
                                line: position.line,
                                character: position.character
                            })
                        });
                    } else {
                        const activeEditor = vscode.window.activeTextEditor;
                        if (activeEditor && sameUriResource(activeEditor.document.uri, uri)) {
                            const range = new vscode.Range(position, position);
                            activeEditor.selection = new vscode.Selection(position, position);
                            activeEditor.revealRange(range, vscode.TextEditorRevealType.InCenter);
                        }
                    }
                }
                return;
            }
        }
        await vscode.commands.executeCommand('vscode.open', uri);
    }

    /**
     * Markdown中のローカル参照を調べ、不足または読み取り不能な資源の診断を集める。
     * @param document - ローカルリソース診断を行うTextDocument。
     * @param markdown - 解析・編集・変換の対象となるMarkdown本文。
     * @returns 未解決または検査に失敗したローカル参照の診断一覧。
     */
    private async checkLocalResources(document: vscode.TextDocument, markdown: string): Promise<Diagnostic[]> {
        const references = collectLocalResourceReferences(markdown);
        const diagnostics = await Promise.all(references.map(
            /**
             * 各referenceからsourceを取り出して一覧化する。
             * @param reference - 診断対象のsourceと種別を持つローカルリソース参照。
             * @returns sourceを取り出した変換結果の一覧。
             */
            async (reference): Promise<Diagnostic | undefined> => {
                const target = resolveLocalResourceUri(document.uri, reference.source, reference.workspaceRooted === true);
                if (!target) return undefined;
                try {
                    await vscode.workspace.fs.stat(target);
                    return undefined;
                } catch (error) {
                    const detail = error instanceof Error ? ` (${error.message})` : '';
                    const missing = isMissingResourceError(error);
                    return {
                        severity: missing ? 'warning' : 'error',
                        code: missing
                            ? reference.kind === 'image' ? 'missing-local-image' : 'missing-local-link'
                            : 'local-resource-check-failed',
                        line: reference.line,
                        source: reference.source,
                        message: this.getMessages().diagnostics.localResource(reference.kind, missing, reference.source, detail)
                    };
                }
            }));
        return sortDiagnostics(diagnostics.filter(
            /**
             * 条件を満たす項目だけを残す。
             * @param item - リソース検査が返した診断。undefinedでなければ一覧に残す。

             */
            (item): item is Diagnostic => item !== undefined));
    }

    /**
     * 出力前のWebview ACKとHost編集キューを照合し、原文と全描画設定を固定する。
     * 旧メッセージや文書版のずれは拒否し、古いWebview HTMLで成功させない。
     */
    private async verifyExportSnapshot(
        document: vscode.TextDocument,
        message: Extract<WebviewToHostMessage, { type: 'exportPdf' | 'exportHtml' | 'exportDocx' | 'exportXlsx' }>
    ): Promise<{ markdown: string; rendering: ExportRenderSnapshot }> {
        if (typeof message.markdown !== 'string' ||
            !Number.isInteger(message.documentVersion) || !message.rendering) {
            throw new Error('Export source snapshot is missing.');
        }
        await (this.editChains.get(document.uri.toString()) ?? Promise.resolve());
        if (document.isClosed || document.version !== message.documentVersion ||
            this.canonicalText(document) !== message.markdown) {
            throw new Error('Export source changed before the Host confirmed it. Please retry.');
        }
        return { markdown: message.markdown, rendering: message.rendering };
    }

    /**
     * 変換タブで切り替えた文書の表示形式を、ワークスペースの状態から読む。保持した本文の指紋が現在の本文と一致する場合だけ返す
     * （外部の変更やテキストエディターでの編集で本文が変わった場合は、古い表示形式で誤って描画しないよう使わない）。
     * @param uri - 文書のURI。
     * @param text - 現在の本文（LF正規化済み）。
     * @returns 保持している表示形式。保持していない、不正な値、または本文が変わった場合はundefined（拡張子から決まる既定の形式）。
     */
    private readRenderFormatOverride(uri: vscode.Uri, text: string): DocumentRenderFormat | undefined {
        return readStoredRenderFormat(this.context.workspaceState.get<unknown>(RENDER_FORMAT_OVERRIDES_STATE_KEY), uri.toString(), text);
    }

    /**
     * 変換タブで切り替えた文書の表示形式を、ワークスペースの状態へ保持する（文書を閉じて開き直しても変換後の記法で表示するため）。
     * 保持する文書の数は{@link MAX_RENDER_FORMAT_OVERRIDES}件までとし、超えた場合は古いものから捨てる。
     * @param uri - 文書のURI。
     * @param format - 保持する表示形式。undefinedなら保持を解除する。
     * @param fingerprint - この表示形式で表示する本文の指紋。`format`を指定する場合に使う。
     */
    private async storeRenderFormatOverride(uri: vscode.Uri, format: DocumentRenderFormat | undefined, fingerprint: string | undefined): Promise<void> {
        const next = updateStoredRenderFormats(
            this.context.workspaceState.get<unknown>(RENDER_FORMAT_OVERRIDES_STATE_KEY),
            uri.toString(),
            format,
            fingerprint,
            MAX_RENDER_FORMAT_OVERRIDES
        );
        await this.context.workspaceState.update(RENDER_FORMAT_OVERRIDES_STATE_KEY, next);
    }

    /**
     * 保存した設定の操作を直列化し、失敗した要求の後も次の操作を受け付ける。
     * Webviewは保存の直前に保留中の印刷設定（setPdfOptions）を送る。その書き込みより先に保存・通知すると、
     * 古い設定値を全Webviewへ配って選択中の設定が一瞬別のものに切り替わるため、受信時点で始まっている
     * global設定の書き込みが終わるのを待ってから実行する。
     * @param operation - 保存・削除・適用などの永続化処理。
     * @returns 実行処理の戻り値。
     */
    private queueOutputPresetMutation<T>(operation: () => Promise<T>): Promise<T> {
        const settingsWritten = this.globalSettingsUpdateChain;
        const pending = this.outputPresetMutationChain.then(() => settingsWritten).then(operation);
        this.outputPresetMutationChain = pending.then(
            /** 成功後は次の操作を続ける。 */() => undefined,
            /** 失敗後もキューは中断させない。 */() => undefined
        );
        return pending;
    }

    /** 永続保存したユーザープリセットを不正値・重複IDを除いて返す。 */
    private getUserOutputPresets(): OutputPreset[] {
        return normalizeStoredOutputPresets(this.context.globalState.get<unknown>(OUTPUT_PRESETS_STATE_KEY));
    }

    /** 選択欄に出す一覧。あらかじめ用意した設定は持たず、ユーザーが保存したものだけを返す。 */
    private getOutputPresets(): OutputPreset[] {
        return this.getUserOutputPresets();
    }

    /** 既存名と重ならないプリセット名か検査する。 */
    private ensureUniqueOutputPresetName(name: string, excludingId?: string): string {
        const valid = normalizeOutputPresetName(name);
        if (!valid) throw new Error('The name must contain 1–64 characters.');
        if (this.getOutputPresets().some((item) =>
            item.id !== excludingId && item.name.toLocaleLowerCase() === valid.toLocaleLowerCase())) {
            throw new Error('Saved settings with this name already exist.');
        }
        return valid;
    }

    /**
     * Webviewから受け取った現在の設定全体をスナップショットとして保存する。
     * presetId付きはユーザープリセットだけ上書きする。
     */
    private async saveOutputPreset(name: string, values: OutputPresetValues, presetId?: string): Promise<void> {
        const saved = this.getUserOutputPresets();
        if (presetId && !saved.some((preset) => preset.id === presetId)) {
            throw new Error('The saved settings were not found.');
        }
        if (!presetId && saved.length >= MAX_OUTPUT_PRESETS) throw new Error('No more settings can be saved.');
        const safeName = this.ensureUniqueOutputPresetName(name, presetId);
        const id = presetId ?? `user-${randomUUID()}`;
        const preset = makeOutputPreset(id, safeName, normalizeOutputPresetValues(values));
        const updated = presetId
            ? saved.map((item) => item.id === presetId ? preset : item)
            : [...saved, preset];
        await this.context.globalState.update(OUTPUT_PRESETS_STATE_KEY, updated);
        await this.context.globalState.update(ACTIVE_OUTPUT_PRESET_STATE_KEY, id);
    }

    /** 対象プリセットの名前を変更し、保存内容は変更しない。 */
    private async renameOutputPreset(id: string, name: string): Promise<void> {
        const saved = this.getUserOutputPresets();
        const existing = saved.find((preset) => preset.id === id);
        if (!existing) throw new Error('The saved settings were not found.');
        const safeName = this.ensureUniqueOutputPresetName(name, id);
        await this.context.globalState.update(OUTPUT_PRESETS_STATE_KEY,
            saved.map((item) => item.id === id ? { ...item, name: safeName } : item));
    }

    /** ユーザープリセットだけ削除する。適用済み設定値自体は消さない。 */
    private async deleteOutputPreset(id: string): Promise<void> {
        const saved = this.getUserOutputPresets();
        if (!saved.some((item) => item.id === id)) throw new Error('The saved settings were not found.');
        await this.context.globalState.update(OUTPUT_PRESETS_STATE_KEY, saved.filter((item) => item.id !== id));
        if (this.context.globalState.get<string>(ACTIVE_OUTPUT_PRESET_STATE_KEY) === id) {
            await this.context.globalState.update(ACTIVE_OUTPUT_PRESET_STATE_KEY, undefined);
        }
    }

    /**
     * 削除した保存した設定を削除前の位置・IDのまま戻し、最後に適用した設定として記録し直す。
     * 削除できるのは選択中の設定だけなので、戻した設定は選択中に戻す。
     * @param preset - Webviewから受け取った削除前の設定（未検証）。
     * @param index - 削除前の位置。
     */
    private async restoreOutputPreset(preset: unknown, index: number): Promise<void> {
        const before = this.getUserOutputPresets();
        const restored = restoreDeletedOutputPreset(before, preset, index);
        const id = restored.find((item) => !before.some((existing) => existing.id === item.id))?.id;
        await this.context.globalState.update(OUTPUT_PRESETS_STATE_KEY, restored);
        if (id) await this.context.globalState.update(ACTIVE_OUTPUT_PRESET_STATE_KEY, id);
    }

    /**
     * 保存した印刷設定を適用する。印刷設定パネルの項目（PDF設定）だけを書き、フォント（プレビューと共通）・
     * テーマ・HTML・DOCX・XLSX の設定と「同じフォルダへ直接出力」は変えない。
     */
    private async applyOutputPreset(id: string): Promise<void> {
        const preset = this.getOutputPresets().find((item) => item.id === id);
        if (!preset) throw new Error('The saved settings were not found.');
        await this.updateGlobalConfiguration(savedPrintSettingsConfigurationEntries(preset));
        await this.context.globalState.update(ACTIVE_OUTPUT_PRESET_STATE_KEY, id);
    }

    /** 既存の保存名を変更せず、インポート元の項目を追加する。 */
    private async importOutputPresetFile(): Promise<boolean> {
        const selected = await vscode.window.showOpenDialog({
            filters: { JSON: ['json'] },
            canSelectMany: false,
            canSelectFiles: true,
            canSelectFolders: false,
            openLabel: this.getLanguage() === 'ja' ? '保存した設定を読み込む' : 'Import saved settings'
        });
        if (!selected?.length) return false;
        const info = await vscode.workspace.fs.stat(selected[0]);
        if (info.size > 1024 * 1024) throw new Error('The saved settings file is too large.');
        const incoming = importOutputPresets(Buffer.from(await vscode.workspace.fs.readFile(selected[0])).toString('utf8'));
        const saved = this.getUserOutputPresets();
        if (saved.length + incoming.length > MAX_OUTPUT_PRESETS) throw new Error('No more settings can be saved.');
        const allNames = new Set(this.getOutputPresets().map((item) => item.name.toLocaleLowerCase()));
        const next = [...saved];
        for (const preset of incoming) {
            const prefix = preset.name.slice(0, 54);
            let name = preset.name;
            let suffix = 2;
            while (allNames.has(name.toLocaleLowerCase())) name = `${prefix} (${suffix++})`;
            allNames.add(name.toLocaleLowerCase());
            next.push(makeOutputPreset(`user-${randomUUID()}`, name, preset));
        }
        await this.context.globalState.update(OUTPUT_PRESETS_STATE_KEY, next);
        return true;
    }

    /** カスタムプリセットを、バージョン付きJSONとして共有できるようにする。 */
    private async exportOutputPresetFile(): Promise<void> {
        const destination = await vscode.window.showSaveDialog({
            filters: { JSON: ['json'] },
            saveLabel: this.getLanguage() === 'ja' ? '保存した設定を書き出す' : 'Export saved settings'
        });
        if (!destination) return;
        const target = destination.path.toLowerCase().endsWith('.json')
            ? destination : destination.with({ path: destination.path + '.json' });
        await vscode.workspace.fs.writeFile(
            target, Buffer.from(exportOutputPresets(this.getUserOutputPresets()), 'utf8'));
    }

    /**
     * VS Code設定とワークスペース信頼状態をWebviewへ渡す設定にまとめる。
     * 文書URIは文書スコープの設定参照に使い、アプリ全体の表示・出力設定はglobal値を使う。
     * @param document 設定の文書スコープを決める文書。省略時はglobalの値を参照する。
     * @returns Webviewの初期化・設定更新に使う設定一式。
     */
    private getSettings(document?: vscode.TextDocument): WebviewSettings {
        // VS Code設定とワークスペース信頼状態をWebview用の設定オブジェクトへまとめる。
        const config = vscode.workspace.getConfiguration('markdownEasyVisualEditor', document?.uri);
        const settings: WebviewSettings = {
            ...this.getFontSettings(config),
            language: this.getLanguage(),
            imageDirectory: config.get('images.directory', 'assets/${documentBasename}'),
            maxPasteSizeMb: config.get('images.maxPasteSizeMb', 20),
            remoteImagesEnabled: config.get('remoteImages.enabled', false),
            mermaidTheme: config.get('mermaid.theme', 'auto'),
            mermaidFontSize: normalizeMermaidFontSize(this.getGlobalSetting(
                config,
                GLOBAL_CONFIGURATION_KEYS.mermaidFontSize,
                undefined,
                DEFAULT_MERMAID_FONT_SIZE
            )),
            mermaidHostRendering: true,
            editorTheme: config.get<WebviewSettings['editorTheme']>('editor.theme', 'dark'),
            viewMode: normalizeViewMode(this.getGlobalSetting(
                config,
                GLOBAL_CONFIGURATION_KEYS.viewMode,
                this.context.globalState.get<unknown>(VIEW_MODE_STATE_KEY),
                'both'
            )),
            outlineVisible: this.getGlobalSetting(
                config,
                GLOBAL_CONFIGURATION_KEYS.outlineVisible,
                this.context.globalState.get<boolean>(OUTLINE_VISIBLE_STATE_KEY),
                true
            ),
            scrollSyncEnabled: this.getGlobalSetting(
                config,
                GLOBAL_CONFIGURATION_KEYS.scrollSyncEnabled,
                this.context.globalState.get<boolean>(SCROLL_SYNC_STATE_KEY),
                true
            ),
            previewImageResizeControlsVisible: this.getGlobalSetting(
                config,
                GLOBAL_CONFIGURATION_KEYS.previewImageResizeControlsVisible,
                this.context.globalState.get<boolean>(PREVIEW_IMAGE_RESIZE_CONTROLS_STATE_KEY),
                true
            ),
            // 型の合わない値（手書きの設定など）は既定の表示に戻す。
            previewMermaidDrawioButtonVisible: this.getGlobalSetting<unknown>(
                config,
                GLOBAL_CONFIGURATION_KEYS.previewMermaidDrawioButtonVisible,
                undefined,
                true
            ) !== false,
            headingNumbering: normalizeHeadingNumberingMode(
                this.getGlobalSetting<unknown>(config, GLOBAL_CONFIGURATION_KEYS.headingNumbering, undefined, 'off')),
            pdfOptions: this.getPdfOptions(config),
            htmlOptions: this.getHtmlOptions(config),
            docxOptions: this.getDocxOptions(config),
            xlsxOptions: this.getXlsxOptions(config),
            outputPresets: this.getOutputPresets(),
            workspaceTrusted: vscode.workspace.isTrusted,
            startupProbe: this.startupBenchmarkEnabled || undefined
        };
        // 一致判定はWebviewが現在値で行う。ここでは「変更あり」の基準にする最後のプリセットを渡す。
        const lastPresetId = this.context.globalState.get<string>(ACTIVE_OUTPUT_PRESET_STATE_KEY);
        settings.activeOutputPresetId = settings.outputPresets?.some((preset) => preset.id === lastPresetId)
            ? lastPresetId : '';
        return settings;
    }

    /**
     * global設定、移行中の旧値、既定値を優先順に解決し、PDF設定を正規化する。
     * @param config PDF設定を読むmarkdownEasyVisualEditor構成。省略時はglobal構成を使う。
     * @returns 数値・余白・用紙値を正規化し、プレビュー用フォントを同期したPDF設定。
     */
    private getPdfOptions(
        config = vscode.workspace.getConfiguration('markdownEasyVisualEditor')
    ): NormalizedPdfOptions {
        const legacy = this.getLegacyPdfOptions();
        const read = /**
         * global値、旧保存値、既定値の順に設定値を読み取る。
         * @param key - VS Code設定のキー。
         * @param legacyValue - global設定にない場合に使う旧保存値。
         * @param defaultValue - global設定と旧保存値の両方がない場合に使う既定値。
         * @returns 優先規則で選択した設定値。
         */ <T>(key: string, legacyValue: T | undefined, defaultValue: T): T =>
                this.getGlobalSetting(config, key, legacyValue, defaultValue);
        const options = normalizePdfOptions({
            format: read(GLOBAL_CONFIGURATION_KEYS.pdf.format, legacy?.format, DEFAULT_PDF_OPTIONS.format),
            orientation: read(GLOBAL_CONFIGURATION_KEYS.pdf.orientation, legacy?.orientation, DEFAULT_PDF_OPTIONS.orientation),
            margins: {
                top: read(GLOBAL_CONFIGURATION_KEYS.pdf.marginTop, legacy?.margins.top, DEFAULT_PDF_OPTIONS.margins.top),
                right: read(GLOBAL_CONFIGURATION_KEYS.pdf.marginRight, legacy?.margins.right, DEFAULT_PDF_OPTIONS.margins.right),
                bottom: read(GLOBAL_CONFIGURATION_KEYS.pdf.marginBottom, legacy?.margins.bottom, DEFAULT_PDF_OPTIONS.margins.bottom),
                left: read(GLOBAL_CONFIGURATION_KEYS.pdf.marginLeft, legacy?.margins.left, DEFAULT_PDF_OPTIONS.margins.left)
            },
            header: read(GLOBAL_CONFIGURATION_KEYS.pdf.header, legacy?.header, DEFAULT_PDF_OPTIONS.header),
            footer: read(GLOBAL_CONFIGURATION_KEYS.pdf.footer, legacy?.footer, DEFAULT_PDF_OPTIONS.footer),
            textReplacements: read(
                GLOBAL_CONFIGURATION_KEYS.output.textReplacements,
                legacy?.textReplacements,
                DEFAULT_PDF_OPTIONS.textReplacements
            ),
            bodyFontSize: read(GLOBAL_CONFIGURATION_KEYS.pdf.bodyFontSize, legacy?.bodyFontSize, DEFAULT_PDF_OPTIONS.bodyFontSize),
            headingFontSizes: {
                h1: read(GLOBAL_CONFIGURATION_KEYS.pdf.headingFontSizeH1, legacy?.headingFontSizes.h1, DEFAULT_PDF_OPTIONS.headingFontSizes.h1),
                h2: read(GLOBAL_CONFIGURATION_KEYS.pdf.headingFontSizeH2, legacy?.headingFontSizes.h2, DEFAULT_PDF_OPTIONS.headingFontSizes.h2),
                h3: read(GLOBAL_CONFIGURATION_KEYS.pdf.headingFontSizeH3, legacy?.headingFontSizes.h3, DEFAULT_PDF_OPTIONS.headingFontSizes.h3),
                h4: read(GLOBAL_CONFIGURATION_KEYS.pdf.headingFontSizeH4, legacy?.headingFontSizes.h4, DEFAULT_PDF_OPTIONS.headingFontSizes.h4),
                h5: read(GLOBAL_CONFIGURATION_KEYS.pdf.headingFontSizeH5, legacy?.headingFontSizes.h5, DEFAULT_PDF_OPTIONS.headingFontSizes.h5),
                h6: read(GLOBAL_CONFIGURATION_KEYS.pdf.headingFontSizeH6, legacy?.headingFontSizes.h6, DEFAULT_PDF_OPTIONS.headingFontSizes.h6)
            },
            codeFontSize: read(GLOBAL_CONFIGURATION_KEYS.pdf.codeFontSize, legacy?.codeFontSize, DEFAULT_PDF_OPTIONS.codeFontSize),
            lineHeight: read(GLOBAL_CONFIGURATION_KEYS.pdf.lineHeight, legacy?.lineHeight, DEFAULT_PDF_OPTIONS.lineHeight),
            paragraphSpacing: read(GLOBAL_CONFIGURATION_KEYS.pdf.paragraphSpacing, legacy?.paragraphSpacing, DEFAULT_PDF_OPTIONS.paragraphSpacing),
            saveWithoutDialog: read(GLOBAL_CONFIGURATION_KEYS.pdf.saveWithoutDialog, legacy?.saveWithoutDialog, DEFAULT_PDF_OPTIONS.saveWithoutDialog)
        });
        const fontSettings = this.getFontSettings(config);
        return {
            ...options,
            fontFamily: fontSettings.previewFontFamily || DEFAULT_PDF_OPTIONS.fontFamily
        };
    }

    /**
     * global設定、移行中の旧値、既定値からHTML出力オプションを組み立てる。
     * @param config HTML出力設定を読むmarkdownEasyVisualEditor構成。省略時はglobal構成を使う。
     * @returns 画像埋め込み・リンク変換・保存ダイアログのHTML出力設定。
     */
    private getHtmlOptions(
        config = vscode.workspace.getConfiguration('markdownEasyVisualEditor')
    ): HtmlExportSettings {
        const legacyValue = this.context.globalState.get<unknown>(HTML_OPTIONS_STATE_KEY);
        const legacy = legacyValue === undefined ? undefined : normalizeHtmlExportSettings(legacyValue);
        return {
            embedImages: this.getGlobalSetting(
                config,
                GLOBAL_CONFIGURATION_KEYS.html.embedImages,
                legacy?.embedImages,
                DEFAULT_HTML_EXPORT_SETTINGS.embedImages
            ),
            convertLinkedMarkdown: this.getGlobalSetting(
                config,
                GLOBAL_CONFIGURATION_KEYS.html.convertLinkedMarkdown,
                legacy?.convertLinkedMarkdown,
                DEFAULT_HTML_EXPORT_SETTINGS.convertLinkedMarkdown
            ),
            showOutlineSidebar: this.getGlobalSetting(
                config,
                GLOBAL_CONFIGURATION_KEYS.html.showOutlineSidebar,
                legacy?.showOutlineSidebar,
                DEFAULT_HTML_EXPORT_SETTINGS.showOutlineSidebar
            ),
            saveWithoutDialog: this.getGlobalSetting(
                config,
                GLOBAL_CONFIGURATION_KEYS.html.saveWithoutDialog,
                legacy?.saveWithoutDialog,
                DEFAULT_HTML_EXPORT_SETTINGS.saveWithoutDialog
            )
        };
    }

    /**
     * global設定と既定値からDOCX出力設定を組み立てる。DOCXは新設の設定のため、旧globalStateからの移行値はない。
     * @param config DOCX出力設定を読むmarkdownEasyVisualEditor構成。省略時はglobal構成を使う。
     * @returns 保存ダイアログを省略するかを含むDOCX出力設定。settings.jsonへ手で書かれた型違いの値は既定値へ戻す。
     */
    private getDocxOptions(
        config = vscode.workspace.getConfiguration('markdownEasyVisualEditor')
    ): DocxExportSettings {
        return normalizeDocxExportSettings({
            saveWithoutDialog: this.getGlobalSetting<unknown>(
                config,
                GLOBAL_CONFIGURATION_KEYS.docx.saveWithoutDialog,
                undefined,
                DEFAULT_DOCX_EXPORT_SETTINGS.saveWithoutDialog
            )
        });
    }

    /**
     * global設定と既定値からXLSX出力設定を組み立てる。XLSXは新設の設定のため、旧globalStateからの移行値はない。
     * @param config XLSX出力設定を読むmarkdownEasyVisualEditor構成。省略時はglobal構成を使う。
     * @returns 保存ダイアログを省略するかを含むXLSX出力設定。settings.jsonへ手で書かれた型違いの値は既定値へ戻す。
     */
    private getXlsxOptions(
        config = vscode.workspace.getConfiguration('markdownEasyVisualEditor')
    ): XlsxExportSettings {
        return normalizeXlsxExportSettings({
            saveWithoutDialog: this.getGlobalSetting<unknown>(
                config,
                GLOBAL_CONFIGURATION_KEYS.xlsx.saveWithoutDialog,
                undefined,
                DEFAULT_XLSX_EXPORT_SETTINGS.saveWithoutDialog
            )
        });
    }

    /**
     * 旧globalState設定をVS Code設定へ移し、既存のユーザー設定は上書きしない。
     * 移行済み印は全設定の保存が成功した後にだけ記録し、失敗時は次回起動で再試行する。
     */
    private async migrateLegacyGlobalSettings(): Promise<void> {
        if (this.context.globalState.get<boolean>(GLOBAL_SETTINGS_MIGRATION_STATE_KEY, false)) return;

        const config = vscode.workspace.getConfiguration('markdownEasyVisualEditor');
        const updates: Array<[string, unknown]> = [];
        const add = /**
         * 旧値があり、新しいglobal値が未設定の場合だけ移行対象へ追加する。
         * @param key - 移行先のVS Code設定キー。
         * @param value - 旧globalStateから読み取った設定値。
         */ (key: string, value: unknown): void => {
                if (value !== undefined && config.inspect(key)?.globalValue === undefined) {
                    updates.push([key, value]);
                }
            };
        const asRecord = /**
         * 旧保存値のオブジェクトだけを安全に各設定へ展開する。
         * @param value - globalStateから読み取った未知の保存値。
         * @returns nullと配列以外のobjectならRecordとして扱った値、それ以外ならundefined。
         */ (value: unknown): Record<string, unknown> | undefined =>
                value !== null && typeof value === 'object' && !Array.isArray(value)
                    ? value as Record<string, unknown>
                    : undefined;

        const viewMode = this.context.globalState.get<unknown>(VIEW_MODE_STATE_KEY);
        if (viewMode !== undefined) add(GLOBAL_CONFIGURATION_KEYS.viewMode, normalizeViewMode(viewMode));
        const outlineVisible = this.context.globalState.get<boolean>(OUTLINE_VISIBLE_STATE_KEY);
        if (outlineVisible !== undefined) add(GLOBAL_CONFIGURATION_KEYS.outlineVisible, outlineVisible);
        const scrollSyncEnabled = this.context.globalState.get<boolean>(SCROLL_SYNC_STATE_KEY);
        if (scrollSyncEnabled !== undefined) add(GLOBAL_CONFIGURATION_KEYS.scrollSyncEnabled, scrollSyncEnabled);
        const resizeControlsVisible = this.context.globalState.get<boolean>(PREVIEW_IMAGE_RESIZE_CONTROLS_STATE_KEY);
        if (resizeControlsVisible !== undefined) {
            add(GLOBAL_CONFIGURATION_KEYS.previewImageResizeControlsVisible, resizeControlsVisible);
        }

        const legacyFontSettings = normalizeFontFamilySettings(
            this.context.globalState.get<unknown>(FONT_FAMILY_STATE_KEY)
        );
        if (legacyFontSettings) {
            add(GLOBAL_CONFIGURATION_KEYS.editorFontFamily, legacyFontSettings.editorFontFamily);
            add(GLOBAL_CONFIGURATION_KEYS.previewFontFamily, legacyFontSettings.previewFontFamily);
        }

        const legacyPdfRecord = asRecord(this.context.globalState.get<unknown>(PDF_OPTIONS_STATE_KEY));
        if (legacyPdfRecord) {
            const legacyPdf = normalizePdfOptions(legacyPdfRecord);
            if ('format' in legacyPdfRecord) add(GLOBAL_CONFIGURATION_KEYS.pdf.format, legacyPdf.format);
            if ('orientation' in legacyPdfRecord) add(GLOBAL_CONFIGURATION_KEYS.pdf.orientation, legacyPdf.orientation);
            const margins = asRecord(legacyPdfRecord.margins);
            if (margins && 'top' in margins) add(GLOBAL_CONFIGURATION_KEYS.pdf.marginTop, legacyPdf.margins.top);
            if (margins && 'right' in margins) add(GLOBAL_CONFIGURATION_KEYS.pdf.marginRight, legacyPdf.margins.right);
            if (margins && 'bottom' in margins) add(GLOBAL_CONFIGURATION_KEYS.pdf.marginBottom, legacyPdf.margins.bottom);
            if (margins && 'left' in margins) add(GLOBAL_CONFIGURATION_KEYS.pdf.marginLeft, legacyPdf.margins.left);
            if ('header' in legacyPdfRecord) add(GLOBAL_CONFIGURATION_KEYS.pdf.header, legacyPdf.header);
            if ('footer' in legacyPdfRecord) add(GLOBAL_CONFIGURATION_KEYS.pdf.footer, legacyPdf.footer);
            if ('bodyFontSize' in legacyPdfRecord) add(GLOBAL_CONFIGURATION_KEYS.pdf.bodyFontSize, legacyPdf.bodyFontSize);
            const headingFontSizes = asRecord(legacyPdfRecord.headingFontSizes);
            if (headingFontSizes && 'h1' in headingFontSizes) add(GLOBAL_CONFIGURATION_KEYS.pdf.headingFontSizeH1, legacyPdf.headingFontSizes.h1);
            if (headingFontSizes && 'h2' in headingFontSizes) add(GLOBAL_CONFIGURATION_KEYS.pdf.headingFontSizeH2, legacyPdf.headingFontSizes.h2);
            if (headingFontSizes && 'h3' in headingFontSizes) add(GLOBAL_CONFIGURATION_KEYS.pdf.headingFontSizeH3, legacyPdf.headingFontSizes.h3);
            if (headingFontSizes && 'h4' in headingFontSizes) add(GLOBAL_CONFIGURATION_KEYS.pdf.headingFontSizeH4, legacyPdf.headingFontSizes.h4);
            if (headingFontSizes && 'h5' in headingFontSizes) add(GLOBAL_CONFIGURATION_KEYS.pdf.headingFontSizeH5, legacyPdf.headingFontSizes.h5);
            if (headingFontSizes && 'h6' in headingFontSizes) add(GLOBAL_CONFIGURATION_KEYS.pdf.headingFontSizeH6, legacyPdf.headingFontSizes.h6);
            if ('codeFontSize' in legacyPdfRecord) add(GLOBAL_CONFIGURATION_KEYS.pdf.codeFontSize, legacyPdf.codeFontSize);
            if ('lineHeight' in legacyPdfRecord) add(GLOBAL_CONFIGURATION_KEYS.pdf.lineHeight, legacyPdf.lineHeight);
            if ('paragraphSpacing' in legacyPdfRecord) add(GLOBAL_CONFIGURATION_KEYS.pdf.paragraphSpacing, legacyPdf.paragraphSpacing);
            if ('saveWithoutDialog' in legacyPdfRecord) {
                add(GLOBAL_CONFIGURATION_KEYS.pdf.saveWithoutDialog, legacyPdf.saveWithoutDialog);
            }

            if (!legacyFontSettings && 'fontFamily' in legacyPdfRecord) {
                const legacyFontFamily = normalizeFontFamily(legacyPdf.fontFamily);
                const defaultFontFamily = normalizeFontFamily(DEFAULT_PDF_OPTIONS.fontFamily);
                if (legacyFontFamily && legacyFontFamily !== defaultFontFamily) {
                    add(GLOBAL_CONFIGURATION_KEYS.previewFontFamily, legacyFontFamily);
                }
            }
        }

        const legacyHtmlRecord = asRecord(this.context.globalState.get<unknown>(HTML_OPTIONS_STATE_KEY));
        if (legacyHtmlRecord) {
            const legacyHtml = normalizeHtmlExportSettings(legacyHtmlRecord);
            if ('embedImages' in legacyHtmlRecord) add(GLOBAL_CONFIGURATION_KEYS.html.embedImages, legacyHtml.embedImages);
            if ('convertLinkedMarkdown' in legacyHtmlRecord) {
                add(GLOBAL_CONFIGURATION_KEYS.html.convertLinkedMarkdown, legacyHtml.convertLinkedMarkdown);
            }
            if ('showOutlineSidebar' in legacyHtmlRecord) {
                add(GLOBAL_CONFIGURATION_KEYS.html.showOutlineSidebar, legacyHtml.showOutlineSidebar);
            }
            if ('saveWithoutDialog' in legacyHtmlRecord) {
                add(GLOBAL_CONFIGURATION_KEYS.html.saveWithoutDialog, legacyHtml.saveWithoutDialog);
            }
        }

        await this.updateGlobalConfiguration(updates, true);
        await this.context.globalState.update(GLOBAL_SETTINGS_MIGRATION_STATE_KEY, true);
    }

    /**
     * global設定を優先し、移行中の旧フォント設定と既定値を使ってフォントを解決する。
     * @param config フォント設定を読むmarkdownEasyVisualEditor構成。省略時はglobal構成を使う。
     * @returns ソースエディターとプレビューで使う正規化済みフォント名。
     */
    private getFontSettings(
        config = vscode.workspace.getConfiguration('markdownEasyVisualEditor')
    ): FontFamilySettings {
        const stored = normalizeFontFamilySettings(
            this.context.globalState.get<unknown>(FONT_FAMILY_STATE_KEY)
        );
        const legacyPdf = this.getLegacyPdfOptions();
        const legacyFontFamily = normalizeFontFamily(legacyPdf?.fontFamily);
        const defaultFontFamily = normalizeFontFamily(DEFAULT_PDF_OPTIONS.fontFamily);
        const legacy = stored ?? {
            ...DEFAULT_FONT_FAMILY_SETTINGS,
            previewFontFamily: legacyFontFamily && legacyFontFamily !== defaultFontFamily
                ? legacyFontFamily
                : DEFAULT_FONT_FAMILY_SETTINGS.previewFontFamily
        };
        return {
            editorFontFamily: normalizeFontFamily(this.getGlobalSetting(
                config,
                GLOBAL_CONFIGURATION_KEYS.editorFontFamily,
                legacy.editorFontFamily,
                DEFAULT_FONT_FAMILY_SETTINGS.editorFontFamily
            )),
            previewFontFamily: normalizeFontFamily(this.getGlobalSetting(
                config,
                GLOBAL_CONFIGURATION_KEYS.previewFontFamily,
                legacy.previewFontFamily,
                DEFAULT_FONT_FAMILY_SETTINGS.previewFontFamily
            ))
        };
    }

    /** 移行完了前だけ旧PDF設定を読み、設定画面を初期化する間の互換表示に使う。 */
    private getLegacyPdfOptions(): NormalizedPdfOptions | undefined {
        if (this.context.globalState.get<boolean>(GLOBAL_SETTINGS_MIGRATION_STATE_KEY, false)) return undefined;
        const legacy = this.context.globalState.get<unknown>(PDF_OPTIONS_STATE_KEY);
        return legacy === undefined ? undefined : normalizePdfOptions(legacy);
    }

    /**
     * 明示されたglobal値、移行前の旧値、構成既定値の順で設定を解決する。
     * 旧値を先に使うことで、非同期移行中にも既存設定が一時的に既定値へ戻るのを防ぐ。
     * @param config 対象キーのglobal値と構成既定値を参照する設定。
     * @param key markdownEasyVisualEditor内のドット区切り設定キー。
     * @param legacyValue 移行前のglobalStateに保存されていた値。未保存ならundefined。
     * @param defaultValue 新旧の保存値がない場合に使う既定値。
     * @returns global値、移行前の値、既定値の順で選んだ設定値。
     */
    private getGlobalSetting<T>(
        config: vscode.WorkspaceConfiguration,
        key: string,
        legacyValue: T | undefined,
        defaultValue: T
    ): T {
        const configuredValue = config.inspect<T>(key)?.globalValue;
        if (configuredValue !== undefined) return configuredValue;
        if (key === GLOBAL_CONFIGURATION_KEYS.output.textReplacements) {
            const previousPdfValue = config.inspect<T>('pdf.textReplacements')?.globalValue;
            if (previousPdfValue !== undefined) return previousPdfValue;
        }
        if (!this.context.globalState.get<boolean>(GLOBAL_SETTINGS_MIGRATION_STATE_KEY, false) &&
            legacyValue !== undefined) {
            return legacyValue;
        }
        return config.get<T>(key, defaultValue);
    }

    /**
     * 設定群の書き込みをExtension Host内で直列化し、中間状態の通知を抑える。
     * 失敗した要求は呼び出し元へ返し、内部キューは後続要求を受け取れる状態へ戻す。
     * @param entries 保存する構成キーと値。配列順を維持して更新する。global値が既に同じ値のキーは書き込まない。
     * @param onlyIfGlobalValueIsUnset trueの場合、既存のglobal値があるキーは維持する。
     * @returns 要求したすべての書き込みが完了したPromise。書き込み失敗時はrejectする。
     */
    private updateGlobalConfiguration(
        entries: ReadonlyArray<readonly [string, unknown]>,
        onlyIfGlobalValueIsUnset = false
    ): Promise<void> {
        const update = this.globalSettingsUpdateChain.then(
            /** 一連の書き込みを排他実行し、設定変更イベントの中間通知を抑える。 */
            async () => {
                const config = vscode.workspace.getConfiguration('markdownEasyVisualEditor');
                this.globalConfigurationUpdateDepth += 1;
                let writeAttempted = false;
                let updateFailed = false;
                try {
                    // 1件ごとにsettings.jsonの書き込みが走る。保存した設定の適用やPDF設定の保存は多数のキーをまとめて渡すため、
                    // 既に同じ値のキーは書かない。選別は前の書き込みを終えた後のこの時点の構成で行う。
                    const toWrite = configurationEntriesToWrite(
                        entries,
                        (key) => config.inspect(key)?.globalValue,
                        onlyIfGlobalValueIsUnset);
                    for (const [key, value] of toWrite) {
                        writeAttempted = true;
                        await config.update(key, value, vscode.ConfigurationTarget.Global);
                    }
                } catch (error) {
                    updateFailed = true;
                    throw error;
                } finally {
                    this.globalConfigurationUpdateDepth -= 1;
                    if (updateFailed && writeAttempted) {
                        try {
                            this.broadcastSettings();
                        } catch (broadcastError) {
                            console.error('Failed to broadcast partially updated Markdown Easy Visual Editor settings.', broadcastError);
                        }
                    }
                }
            });
        this.globalSettingsUpdateChain = update.catch(

            () => undefined);
        return update;
    }

    /**
     * Mermaid描画用の共有ブラウザーと描画ページを先に準備する。準備済み・準備中なら preparePeleRenderer 側で再利用され、二重起動しない。
     * 失敗はここでは通知しない。実際の描画要求で同じ準備を再試行し、その結果をWebviewへ返す。
     */
    private prewarmMermaidRenderer(): void {
        const workerPath = vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'pele-render-worker.js').fsPath;
        void preparePeleRenderer(workerPath, () => acquirePdfBrowser(this.getLanguage())).catch(() => undefined);
    }

    /**
     * 拡張機能の変更または利用者の操作意図を記録し、後続処理へ渡す。
     * @param panel - 起動時間を計測しているWebviewPanel。
     * @param field - 記録する起動計測項目名。
     */
    private markStartup(
        panel: vscode.WebviewPanel,
        field: 'webviewReadyMs' | 'initializedMs' | 'previewReadyMs' | 'firstMermaidRequestedMs' | 'firstMermaidReadyMs'
            | 'richReadyMs' | 'visibleMermaidReadyMs'
    ): void {
        const timing = this.panelStartupTimings.get(panel);
        if (!timing || timing[field] !== undefined) return;
        timing[field] = Date.now() - timing.resolveStartedAt;
        if (field === 'previewReadyMs' || field === 'firstMermaidReadyMs') {
            console.info(`[MVE startup] ${JSON.stringify(this.getStartupTiming(timing.uri))}`);
        }
    }

    /**
     * 設定とVS Codeの言語情報から拡張機能の表示言語を決める。
     * @returns 正規化した表示言語コード。
     */
    private getLanguage() {
        const config = vscode.workspace.getConfiguration('markdownEasyVisualEditor');
        return resolveLanguage(config.get<string>('language', 'auto'), vscode.env.language);
    }

    /**
     * 現在のlocaleで表示する拡張機能の文言を取得する。
     * @returns 現在の言語設定に対応するローカライズ済み文言。
     */
    /**
     * 拡張機能名を付けたエラー通知を表示する。
     * @param error - catch で受け取った値。
     */
    private showHostError(error: unknown): void {
        void vscode.window.showErrorMessage(`${this.getMessages().host.errorPrefix}: ${errorMessage(error)}`);
    }

    private getMessages(): Messages {
        return getMessages(this.getLanguage());
    }

    /**
     * リンク先補完の候補提供元を返す。補完を使わないセッションでファイル操作の購読を増やさないよう、最初の要求時に作る。
     * @returns 拡張機能の終了時に破棄される候補提供元。
     */
    private getLinkCompletionProvider(): LinkCompletionProvider {
        if (!this.linkCompletionProvider) {
            this.linkCompletionProvider = new LinkCompletionProvider();
            this.context.subscriptions.push(this.linkCompletionProvider);
        }
        return this.linkCompletionProvider;
    }

    /**
     * draw.io SVGの保存・変更を監視し、開いているすべてのプレビューへ再読込を通知する。
     * 最初のエディターを開いた時点で一度だけ登録し、拡張機能の終了時にcontext.subscriptionsで破棄する。
     * ワークスペース内はFileSystemWatcherで外部保存も含めて検知し、ワークスペース外のファイルは
     * VS Code上での保存（draw.io拡張機能はTextDocumentとして保存する）で検知する。
     * 同じ保存で両方が発火することがあるため、重複はnotifyDrawioChangedがDRAWIO_NOTIFICATION_DEDUPE_MSの範囲でまとめる。
     */
    private ensureDrawioChangeWatcher(): void {
        if (this.drawioChangeWatcherRegistered) return;
        this.drawioChangeWatcherRegistered = true;
        const watcher = vscode.workspace.createFileSystemWatcher('**/*.{drawio.svg,dio.svg}');
        this.context.subscriptions.push(
            watcher,
            watcher.onDidChange(
                /** @param uri - 内容が変更されたdraw.io SVG。 */
                (uri) => this.notifyDrawioChanged(uri)),
            watcher.onDidCreate(
                /**
                 * 削除後に作り直されたdraw.io SVG（置換保存など）を通知し、参照中の画像を読込失敗から回復させる。
                 * この拡張機能が作成した直後の通知は内容の更新ではないため無視する。
                 * @param uri - 作成されたdraw.io SVG。
                 */
                (uri) => {
                    const key = uri.toString();
                    const createdAt = this.selfCreatedDrawioFiles.get(key);
                    this.selfCreatedDrawioFiles.delete(key);
                    if (createdAt !== undefined && Date.now() - createdAt < DRAWIO_SELF_CREATED_IGNORE_MS) return;
                    this.notifyDrawioChanged(uri);
                }),
            vscode.workspace.onDidSaveTextDocument(
                /** @param saved - 保存された文書。draw.io SVG以外は無視する。 */
                (saved) => {
                    if (isDrawioSvgReference(saved.uri.path)) this.notifyDrawioChanged(saved.uri);
                })
        );
    }

    /**
     * draw.io SVGの更新を、短時間の重複をまとめたうえで全プレビューへ通知する。
     * 同じ保存によるファイル監視と文書保存の通知は DRAWIO_NOTIFICATION_DEDUPE_MS 以内に届くため1回にする。
     * 間隔を空けた別の保存は通知する。
     * @param uri - 内容が変わったdraw.io SVGのURI。
     */
    private notifyDrawioChanged(uri: vscode.Uri): void {
        const key = uri.toString();
        const now = Date.now();
        const last = this.lastDrawioNotificationTimes.get(key);
        if (last !== undefined && now - last < DRAWIO_NOTIFICATION_DEDUPE_MS) return;
        this.lastDrawioNotificationTimes.set(key, now);
        this.broadcastLocalResourceChanged(uri);
    }

    /**
     * ローカル画像の変更を、開いているすべてのパネルへそれぞれのWebview URIで通知する。
     * どの文書が参照しているかは判定せず、参照していないパネルでは一致する画像がないため何も起きない。
     * @param uri - 内容が変わったファイルのURI。
     */
    private broadcastLocalResourceChanged(uri: vscode.Uri): void {
        for (const panels of this.panels.values()) {
            for (const panel of panels) {
                this.post(panel, {
                    type: 'localResourceChanged',
                    resource: panel.webview.asWebviewUri(uri).toString()
                });
            }
        }
    }

    /**
     * 現在の設定を登録済みの全Webviewパネルへ通知する。
     */
    private broadcastSettings(): void {
        // 登録されているすべてのパネルへ現在の設定を通知する。
        for (const [key, panels] of this.panels) {
            const settings = this.getSettings(this.documents.get(key));
            for (const panel of panels) {
                this.post(panel, {
                    type: 'settingsChanged',
                    settings
                });
            }
        }
    }

    /**
     * WebviewのCSP、スクリプトURI、初期設定を含むHTMLシェルを生成する。
     * @param webview - リソースURIとCSPを使ってHTMLを生成するWebview。
     * @param document - 初期設定と本文をHTMLに含める対象TextDocument。
     * @param settings - 呼び出し側が同じ解決処理内で取得済みの getSettings(document) の結果。
     * @param canonicalText - 呼び出し側が document.getText() から作った正規化済み本文。HTML生成時点の文書内容と一致している必要がある。
     * @returns リソースURIと文書初期値を埋め込んだWebview HTML。
     */
    private getWebviewHtml(
        webview: vscode.Webview,
        document: vscode.TextDocument,
        settings: WebviewSettings,
        canonicalText: string
    ): string {
        // Webviewで読み込むリソースURIとCSP nonceを作り、安全なHTMLシェルを生成する。
        const scriptUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.js'));
        const markdownWorkerUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'markdown-worker.js'));
        const markdownRichWorkerUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'markdown-rich-worker.js'));
        const marpWorkerUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'marp-worker.js'));
        const marpFrameUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'marp-frame.js'));
        const marpKatexFontsUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'marp-katex-fonts'));
        const markdownFallbackUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'markdown-fallback.js'));
        const exportFontsUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'export-fonts.css'));
        const styleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'styles.css'));
        const bundledStyleUri = webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, 'dist', 'webview.css'));
        const baseUri = webview.asWebviewUri(vscode.Uri.joinPath(document.uri, '..'));
        const nonce = randomUUID().replace(/-/g, '');
        const markdownWorkerPreload = settings.viewMode !== 'text'
            ? `<link rel="preload" href="${markdownWorkerUri}" as="fetch" crossorigin="anonymous">`
            : '';
        const allowRemote = settings.remoteImagesEnabled ? ' https: http:' : '';
        // 巨大文書をHTML内で複製すると逆にパース・メモリ負荷が増えるため、
        // 通常サイズだけを即時起動し、それ以上は従来のinitメッセージへ戻す。
        const bootstrap = canonicalText.length <= 2 * 1024 * 1024
            ? serializeInlineJson({
                text: canonicalText,
                version: document.version,
                uri: document.uri.toString(),
                settings
            })
            : 'undefined';
        return `<!doctype html>
      <html lang="${this.getLanguage()}">
        <head>
          <meta charset="UTF-8">
          <meta name="viewport" content="width=device-width, initial-scale=1.0">
          <base href="${baseUri.toString()}/">
          <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${webview.cspSource} data: blob:${allowRemote}; font-src ${webview.cspSource} data:; style-src ${webview.cspSource} 'unsafe-inline'; script-src ${webview.cspSource} 'nonce-${nonce}'; worker-src blob: data:; frame-src 'self' ${webview.cspSource}; connect-src ${webview.cspSource} blob:;">
          <link rel="stylesheet" href="${styleUri}">
          <link rel="stylesheet" href="${bundledStyleUri}">
          ${markdownWorkerPreload}
          <title>Markdown Easy Visual Editor</title>
          <script nonce="${nonce}">globalThis.__mveBootstrap=${bootstrap};</script>
        </head>
        <body data-mve-markdown-worker-uri="${markdownWorkerUri.toString()}" data-mve-markdown-rich-worker-uri="${markdownRichWorkerUri.toString()}" data-mve-markdown-fallback-uri="${markdownFallbackUri.toString()}" data-mve-marp-worker-uri="${marpWorkerUri.toString()}" data-mve-marp-frame-uri="${marpFrameUri.toString()}" data-mve-marp-katex-fonts-uri="${marpKatexFontsUri.toString()}/" data-mve-csp-source="${webview.cspSource}" data-mve-csp-nonce="${nonce}" data-mve-remote-images="${settings.remoteImagesEnabled}" data-mve-export-fonts-uri="${exportFontsUri.toString()}">
          <div id="root"></div>
          <script nonce="${nonce}" src="${scriptUri}"></script>
        </body>
      </html>`;
    }

    /**
     * Hostから指定Webviewへメッセージを送信する。
     * @param panel - Hostメッセージの宛先WebviewPanel。
     * @param message - HostとWebviewの間で受け渡すメッセージ。
     */
    private post(panel: vscode.WebviewPanel, message: HostToWebviewMessage): void {
        // Webviewへメッセージを非同期送信する。
        void panel.webview.postMessage(message);
    }
}

/**
 * デバッグが有効な場合に診断情報をコンソールへ記録する。
 * @param message - ログ行の見出しとなる文字列。
 * @param details - ログへ追加する構造化診断データ。
 */
function hostDebug(message: string, details: Record<string, unknown>): void {
    if (process.env.MVE_DEBUG === '1') console.info(message, details);
}

/**
 * 基準本文と現在の文書が一致することを確認してから差分をWorkspaceEditとして適用する。
 * @param document - canonical本文への変更を適用するTextDocument。
 * @param canonicalBaseText 差分計算時点の改行を正規化した本文。
 * @param changes - 本文へ適用する変更範囲の一覧。
 * @returns 条件が成立したかを示す真偽値。
 */
async function applyChangeBatch(
    document: vscode.TextDocument,
    canonicalBaseText: string,
    changes: readonly TextChange[]
): Promise<boolean> {
    // LF同期座標の差分を、現在のVS Code文書EOLを保ったWorkspaceEditへ変換する。
    validateTextChanges(changes, canonicalBaseText.length);
    const currentCanonicalText = toCanonicalText(document.getText());
    if (currentCanonicalText !== canonicalBaseText) {
        throw new Error('Document changed before canonical edit application.');
    }
    const eol = document.eol === vscode.EndOfLine.CRLF ? '\r\n' : '\n';
    const edit = new vscode.WorkspaceEdit();
    for (const change of materializeCanonicalChanges(canonicalBaseText, changes, eol)) {
        edit.replace(
            document.uri,
            new vscode.Range(
                new vscode.Position(change.range.start.line, change.range.start.character),
                new vscode.Position(change.range.end.line, change.range.end.character)
            ),
            change.text
        );
    }
    return vscode.workspace.applyEdit(edit);
}

/**
 * クライアントIDと操作IDを区切り文字付きで連結する。
 * @param clientId - Webviewクライアント登録を識別するID。
 * @param opId - Webview編集要求の操作ID。
 * @returns クライアントIDと操作IDをNUL文字で連結した履歴検索キー。
 */
function operationIdentity(clientId: string, opId: string): string {
    // クライアントIDと操作IDを衝突しない1つのキーへ連結する。
    return `${clientId}\u0000${opId}`;
}

/**
 * 拡張機能の条件を判定する。
 * @param filePath - MarkdownまたはTextileのプレビュー拡張子かを判定するファイルパス。
 * @returns 対応するプレビュー形式を持つファイルならtrue。
 */
function isPreviewableDocumentPath(filePath: string): boolean {
    return /\.(?:md|markdown|textile)$/i.test(filePath);
}

/**
 * 保存値から編集画面の表示モードを選ぶ。
 * @param value - VS Code設定、旧保存値または既定値から得た表示モード候補。'text'と'preview'以外は'both'へ正規化する。
 * @returns text、preview、bothのいずれか。有効値以外はboth。
 */
function normalizeViewMode(value: unknown): ViewMode {
    return value === 'text' || value === 'preview' ? value : 'both';
}
