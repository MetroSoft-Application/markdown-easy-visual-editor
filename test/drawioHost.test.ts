/**
 * @fileoverview Extension Hostのdraw.io SVG作成要求と、プレビューリンクからdraw.io編集画面を開く経路を検証する。
 *
 * 実行境界はtest（Vitest + VS Code APIモック）。Webviewとの往復メッセージ、未保存文書・同名ファイル・
 * 仮想ファイルシステムの失敗経路、draw.io拡張機能の有無による開き方の分岐を、実ファイルを書かずに確認する。
 */
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Extension Hostが参照するVS Code APIのモックと、テストごとに切り替える状態をまとめて生成する。
 */
const vscodeMock = vi.hoisted(
    /** VS Code APIモックの共有状態を作る。 */
    () => {
        /**
         * VS Code URIのうち拡張機能が使うプロパティだけを再現する。
         * @param scheme - URIスキーム。
         * @param uriPath - POSIX形式のパス。
         * @returns テスト用URI。
         */
        const createUri = (scheme: string, uriPath: string): any => ({
            scheme,
            path: uriPath,
            fsPath: uriPath,
            authority: '',
            query: '',
            fragment: '',
            toString: () => `${scheme}://${uriPath}`,
            with: (change: { path?: string }) => createUri(scheme, change.path ?? uriPath),
        });
        /** 登録されたFileSystemWatcherの変更・作成リスナー。テストから外部保存を模擬して呼び出す。 */
        const watcherListeners = {
            change: [] as Array<(uri: any) => void>,
            create: [] as Array<(uri: any) => void>,
        };
        /** 登録されたonDidSaveTextDocumentのリスナー。テストからVS Code上の保存を模擬する。 */
        const saveListeners: Array<(document: any) => void> = [];
        return {
            createUri,
            joinPath: vi.fn(
                /**
                 * `..` を含む区間を正規化して連結する。
                 * @param base - 基準URI。
                 * @param segments - 連結するパス区間。
                 */
                (base: any, ...segments: string[]) =>
                    createUri(base.scheme, path.posix.join(base.path, ...segments))),
            createDirectory: vi.fn(async (_uri: unknown) => undefined),
            stat: vi.fn(async (_uri: unknown): Promise<unknown> => {
                throw Object.assign(new Error('not found'), { code: 'FileNotFound' });
            }),
            writeFile: vi.fn(async (_uri: unknown, _bytes: Uint8Array) => undefined),
            readFile: vi.fn(async (_uri: unknown): Promise<Uint8Array> => new Uint8Array()),
            showOpenDialog: vi.fn(async (_options: unknown): Promise<unknown> => undefined),
            executeCommand: vi.fn(async (_command: string, ..._args: unknown[]) => undefined),
            showInformationMessage: vi.fn(async (..._args: unknown[]): Promise<unknown> => undefined),
            showErrorMessage: vi.fn(async (..._args: unknown[]) => undefined),
            showWarningMessage: vi.fn(async (..._args: unknown[]) => undefined),
            readClipboardText: vi.fn(async (): Promise<string> => ''),
            getExtension: vi.fn((_id: string): unknown => undefined),
            watcherListeners,
            saveListeners,
            createFileSystemWatcher: vi.fn(
                /**
                 * 変更・作成リスナーを記録するFileSystemWatcherを返す。
                 * @param _glob - 監視対象のglob。
                 */
                (_glob: string) => ({
                    dispose: vi.fn(),
                    onDidChange: (listener: (uri: any) => void) => {
                        watcherListeners.change.push(listener);
                        return { dispose: vi.fn() };
                    },
                    onDidCreate: (listener: (uri: any) => void) => {
                        watcherListeners.create.push(listener);
                        return { dispose: vi.fn() };
                    },
                })),
            onDidSaveTextDocument: vi.fn(
                /** @param listener - 保存通知を受けるリスナー。 */
                (listener: (document: any) => void) => {
                    saveListeners.push(listener);
                    return { dispose: vi.fn() };
                }),
            event: vi.fn(() => ({ dispose: vi.fn() })),
            configuration: {
                get: vi.fn((_key: string, fallback: unknown) => fallback),
                inspect: vi.fn(() => undefined),
                update: vi.fn(async () => undefined),
            },
        };
    });

vi.mock('vscode',
    /** draw.io経路が使うVS Code APIだけを持つスタブを返す。 */
    () => ({
        workspace: {
            onDidChangeTextDocument: vscodeMock.event,
            onDidChangeConfiguration: vscodeMock.event,
            onDidGrantWorkspaceTrust: vscodeMock.event,
            getConfiguration: () => vscodeMock.configuration,
            getWorkspaceFolder: () => undefined,
            createFileSystemWatcher: vscodeMock.createFileSystemWatcher,
            onDidSaveTextDocument: vscodeMock.onDidSaveTextDocument,
            isTrusted: true,
            fs: {
                createDirectory: vscodeMock.createDirectory,
                stat: vscodeMock.stat,
                writeFile: vscodeMock.writeFile,
                readFile: vscodeMock.readFile,
            },
        },
        Uri: {
            joinPath: vscodeMock.joinPath,
            file: (filePath: string) => vscodeMock.createUri('file', filePath),
            parse: (value: string) => vscodeMock.createUri('file', value.replace(/^file:\/\//, '')),
        },
        ConfigurationTarget: { Global: 'global' },
        window: {
            showErrorMessage: vscodeMock.showErrorMessage,
            showWarningMessage: vscodeMock.showWarningMessage,
            showInformationMessage: vscodeMock.showInformationMessage,
            showOpenDialog: vscodeMock.showOpenDialog,
            tabGroups: { activeTabGroup: { activeTab: undefined } },
        },
        commands: { executeCommand: vscodeMock.executeCommand },
        extensions: { getExtension: vscodeMock.getExtension },
        env: { language: 'en', clipboard: { readText: vscodeMock.readClipboardText } },
    }));

/** 実ファイルへ書かずに、排他作成の成功・失敗を切り替える。 */
const drawioFileMock = vi.hoisted(() => ({
    writeDrawioSvgExclusive: vi.fn(async (_filePath: string, _contents: string) => undefined),
}));
vi.mock('../src/extension/drawioFile', () => drawioFileMock);

/**
 * Mermaidのdraw.io変換で使う共有ブラウザーと変換器の差し替え。実ブラウザーを起動せず、
 * Host側の分岐（拡張機能の有無・同梱draw.ioの有無・変換の成否・保存）だけを検証する。
 */
const drawioMermaidMock = vi.hoisted(() => ({
    acquirePdfBrowser: vi.fn(async (_language: string): Promise<unknown> => ({ browser: true })),
    convertMermaidToDrawioSvg: vi.fn(async (_request: unknown): Promise<string> =>
        '<svg xmlns="http://www.w3.org/2000/svg" content="&lt;mxfile&gt;&lt;/mxfile&gt;"></svg>'),
}));
vi.mock('../src/extension/pdf', () => ({
    acquirePdfBrowser: drawioMermaidMock.acquirePdfBrowser,
    closePdfBrowser: vi.fn(async () => undefined),
    renderPdf: vi.fn(async () => Buffer.alloc(0)),
}));
vi.mock('../src/extension/drawioMermaid', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../src/extension/drawioMermaid')>()),
    convertMermaidToDrawioSvg: drawioMermaidMock.convertMermaidToDrawioSvg,
}));

import { MarkdownEasyVisualEditorProvider } from '../src/extension/extension';
import { DRAWIO_EXTENSION_ID, DRAWIO_SVG_EDITOR_VIEW_TYPE, readDrawioEditorOptions } from '../src/extension/drawioEditor';
import { getMessages } from '../src/shared/messages';
import { createDrawioPlaceholderSvg } from '../src/shared/drawioSvg';

/** VS Codeの表示言語モックに対応する英語の文言。 */
const messages = getMessages('en');

/**
 * Providerが購読登録に使うExtension Contextの最小構成を作る。
 * @returns subscriptionsとglobalStateを持つcontext。
 */
function createContext(): any {
    return {
        subscriptions: [],
        globalState: { get: vi.fn((_key: string, fallback?: unknown) => fallback), update: vi.fn() },
        extensionUri: {},
    };
}

/**
 * 指定スキームとパスのMarkdown文書を作る。
 * @param scheme - 文書URIのスキーム。未保存文書はuntitled。
 * @param documentPath - 文書のPOSIXパス。
 * @returns Providerへ渡すTextDocumentのテストdouble。
 */
function createDocument(scheme: string, documentPath: string): any {
    return { uri: vscodeMock.createUri(scheme, documentPath), version: 1, getText: () => '' };
}

/**
 * ProviderとWebviewパネルを用意し、draw.io作成要求を送る。
 * @param document - 要求元のMarkdown文書。
 * @param imageDirectory - Webviewの画像保存先設定。
 * @returns 応答を受け取ったパネルのpostMessageモック。
 */
async function requestDrawioSvg(document: any, imageDirectory = 'images'): Promise<ReturnType<typeof vi.fn>> {
    const provider = new MarkdownEasyVisualEditorProvider(createContext());
    const panel = { webview: { postMessage: vi.fn() } };
    await (provider as any).handleMessage(document, panel, {
        type: 'createDrawioSvg',
        requestId: 'drawio-request',
        imageDirectory,
    });
    return panel.webview.postMessage;
}

afterEach(
    /** テスト間でモックの呼出履歴と差し替えた実装を戻す。 */
    () => {
        vi.clearAllMocks();
        drawioFileMock.writeDrawioSvgExclusive.mockImplementation(async () => undefined);
        vscodeMock.getExtension.mockImplementation(() => undefined);
        vscodeMock.showInformationMessage.mockImplementation(async () => undefined);
        vscodeMock.stat.mockImplementation(async () => {
            throw Object.assign(new Error('not found'), { code: 'FileNotFound' });
        });
    });

describe('draw.io SVG creation in the extension host', () => {
    /** ファイル名の秒単位タイムスタンプを固定するための日時（ローカル時刻 2026-11-04 09:05:07）。 */
    const FIXED_NOW = new Date(2026, 10, 4, 9, 5, 7);

    beforeEach(
        /** Dateだけを固定し、Promiseやタイマーの動作は実時間のまま保つ。 */
        () => {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(FIXED_NOW);
        });

    afterEach(
        /** 他のテストへ固定日時を持ち越さない。 */
        () => {
            vi.useRealTimers();
        });

    /** 成功時だけWebviewへ相対パスを返し、ファイル名は貼付画像と同じ秒単位のタイムスタンプにする。 */
    it('creates a timestamp-named SVG next to the document and returns a Markdown-safe relative path', async () => {
        const document = createDocument('file', '/workspace/docs/guide.md');
        const postMessage = await requestDrawioSvg(document, 'my images');

        expect(drawioFileMock.writeDrawioSvgExclusive).toHaveBeenCalledOnce();
        const [filePath, contents] = drawioFileMock.writeDrawioSvgExclusive.mock.calls[0];
        expect(filePath).toBe('/workspace/docs/my images/diagram-20261104-090507.drawio.svg');
        expect(contents).toContain('content="&lt;mxfile');
        expect(postMessage).toHaveBeenCalledOnce();
        expect(postMessage).toHaveBeenCalledWith({
            type: 'drawioSvgCreated',
            requestId: 'drawio-request',
            path: 'my%20images/diagram-20261104-090507.drawio.svg',
        });
    });

    /** 未保存文書では相対パスの基準がないため、書込みせず要求IDつきで失敗を返す。 */
    it('rejects untitled documents without writing a file', async () => {
        const postMessage = await requestDrawioSvg(createDocument('untitled', 'Untitled-1'));

        expect(drawioFileMock.writeDrawioSvgExclusive).not.toHaveBeenCalled();
        expect(postMessage).toHaveBeenCalledWith({
            type: 'operationFailed',
            requestId: 'drawio-request',
            message: messages.host.imageDocumentMustBeSaved,
        });
    });

    /** 同じ秒に作成済みの図があれば上書きせず、連番付きの名前で作成する。 */
    it('adds a sequence number when a diagram with the same timestamp already exists', async () => {
        drawioFileMock.writeDrawioSvgExclusive.mockRejectedValueOnce(
            Object.assign(new Error('EEXIST: file already exists'), { code: 'EEXIST' }),
        );
        const postMessage = await requestDrawioSvg(createDocument('file', '/workspace/docs/guide.md'));

        expect(drawioFileMock.writeDrawioSvgExclusive.mock.calls.map(([filePath]) => filePath)).toEqual([
            '/workspace/docs/images/diagram-20261104-090507.drawio.svg',
            '/workspace/docs/images/diagram-20261104-090507-2.drawio.svg',
        ]);
        expect(postMessage).toHaveBeenCalledWith({
            type: 'drawioSvgCreated',
            requestId: 'drawio-request',
            path: 'images/diagram-20261104-090507-2.drawio.svg',
        });
    });

    /** 連番の上限まで衝突した場合も既存ファイルを上書きせず、ローカライズ済みエラーを返す。 */
    it('reports a localized error when every candidate name already exists', async () => {
        drawioFileMock.writeDrawioSvgExclusive.mockRejectedValue(
            Object.assign(new Error('EEXIST: file already exists'), { code: 'EEXIST' }),
        );
        const postMessage = await requestDrawioSvg(createDocument('file', '/workspace/docs/guide.md'));

        expect(drawioFileMock.writeDrawioSvgExclusive).toHaveBeenCalledTimes(100);
        expect(postMessage).toHaveBeenCalledWith({
            type: 'operationFailed',
            requestId: 'drawio-request',
            message: messages.host.drawioFileExists,
        });
        expect(postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'drawioSvgCreated' }));
    });

    /** 衝突以外の書込み失敗は連番で再試行せず、原因のエラーをそのまま返す。 */
    it('does not retry on write errors other than an existing file', async () => {
        drawioFileMock.writeDrawioSvgExclusive.mockRejectedValue(
            Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' }),
        );
        const postMessage = await requestDrawioSvg(createDocument('file', '/workspace/docs/guide.md'));

        expect(drawioFileMock.writeDrawioSvgExclusive).toHaveBeenCalledOnce();
        expect(postMessage).toHaveBeenCalledWith({
            type: 'operationFailed',
            requestId: 'drawio-request',
            message: 'EACCES: permission denied',
        });
    });

    /** 排他作成がない仮想ファイルシステムでも、既存ファイルを検出したら次の名前で作成する。 */
    it('skips an existing name on a virtual file system without overwriting it', async () => {
        vscodeMock.stat.mockResolvedValueOnce({ type: 1 });
        const postMessage = await requestDrawioSvg(createDocument('vscode-vfs', '/repo/docs/guide.md'));

        expect(vscodeMock.writeFile).toHaveBeenCalledOnce();
        expect((vscodeMock.writeFile.mock.calls[0][0] as any).path)
            .toBe('/repo/docs/images/diagram-20261104-090507-2.drawio.svg');
        expect(drawioFileMock.writeDrawioSvgExclusive).not.toHaveBeenCalled();
        expect(postMessage).toHaveBeenCalledWith({
            type: 'drawioSvgCreated',
            requestId: 'drawio-request',
            path: 'images/diagram-20261104-090507-2.drawio.svg',
        });
    });
});

describe('Mermaid to draw.io conversion in the extension host', () => {
    /** ファイル名の秒単位タイムスタンプを固定するための日時（ローカル時刻 2026-12-11 10:20:30）。 */
    const FIXED_NOW = new Date(2026, 11, 11, 10, 20, 30);
    /** 変換するMermaidのソース。 */
    const SOURCE = 'flowchart TD\n  A --> B';

    beforeEach(
        /** Dateだけを固定し、Promiseやタイマーの動作は実時間のまま保つ。 */
        () => {
            vi.useFakeTimers({ toFake: ['Date'] });
            vi.setSystemTime(FIXED_NOW);
        });

    afterEach(
        /** 他のテストへ固定日時と差し替えた変換結果を持ち越さない。 */
        () => {
            vi.useRealTimers();
            drawioMermaidMock.convertMermaidToDrawioSvg.mockImplementation(async () =>
                '<svg xmlns="http://www.w3.org/2000/svg" content="&lt;mxfile&gt;&lt;/mxfile&gt;"></svg>');
        });

    /**
     * ProviderとWebviewパネルを用意し、Mermaidのdraw.io変換要求を送る。
     * @param document - 要求元のMarkdown文書。
     * @returns 応答を受け取ったパネルのpostMessageモック。
     */
    async function requestConversion(document: any): Promise<ReturnType<typeof vi.fn>> {
        const provider = new MarkdownEasyVisualEditorProvider(createContext());
        const panel = { webview: { postMessage: vi.fn() } };
        await (provider as any).handleMessage(document, panel, {
            type: 'convertMermaidToDrawio',
            requestId: 'mermaid-drawio',
            source: SOURCE,
            imageDirectory: 'images',
        });
        return panel.webview.postMessage;
    }

    /** Draw.io Integrationがある場合だけ同梱draw.ioで変換し、リボンの図と同じ規則で保存して相対パスを返す。 */
    it('converts with the bundled draw.io and saves the result like the ribbon diagram', async () => {
        vscodeMock.getExtension.mockImplementation(() => ({ extensionPath: '/ext/drawio' }));
        vscodeMock.stat.mockResolvedValueOnce({ type: 1 });
        const postMessage = await requestConversion(createDocument('file', '/workspace/docs/guide.md'));

        expect(drawioMermaidMock.convertMermaidToDrawioSvg).toHaveBeenCalledOnce();
        const request = drawioMermaidMock.convertMermaidToDrawioSvg.mock.calls[0][0] as any;
        expect(request.webappRoot).toBe(path.join('/ext/drawio', 'drawio', 'src', 'main', 'webapp'));
        expect(request.source).toBe(SOURCE);
        expect(request.options).toEqual({
            ui: 'kennedy',
            simpleLabels: false,
            config: {
                compressXml: false, defaultLibraries: 'general', colorNames: {}, customColorSchemes: [], customFonts: [],
                defaultEdgeStyle: {}, defaultVertexStyle: {}, presetColors: [], simpleLabels: false, styles: [], zoomFactor: 1.2
            },
            svgTheme: 'light',
            language: 'en'
        });
        expect(drawioFileMock.writeDrawioSvgExclusive).toHaveBeenCalledWith(
            '/workspace/docs/images/diagram-20261211-102030.drawio.svg',
            '<svg xmlns="http://www.w3.org/2000/svg" content="&lt;mxfile&gt;&lt;/mxfile&gt;"></svg>',
        );
        expect(postMessage).toHaveBeenCalledWith({
            type: 'mermaidDrawioConverted',
            requestId: 'mermaid-drawio',
            path: 'images/diagram-20261211-102030.drawio.svg',
        });
    });

    /**
     * 変換中にパネルが破棄されると、変換に取消の信号が渡されて中止され、参照されないファイルを残さない。
     * 変換の完了と破棄が重なった場合（変換関数が結果を返した後に中止されていた場合）も保存しない。
     */
    it('does not save the diagram when the panel is disposed during the conversion', async () => {
        vscodeMock.getExtension.mockImplementation(() => ({ extensionPath: '/ext/drawio' }));
        vscodeMock.stat.mockResolvedValueOnce({ type: 1 });
        const provider = new MarkdownEasyVisualEditorProvider(createContext());
        const panel = { webview: { postMessage: vi.fn() } };
        drawioMermaidMock.convertMermaidToDrawioSvg.mockImplementationOnce(async (request: any) => {
            expect(request.signal).toBeInstanceOf(AbortSignal);
            // パネルの破棄（onDidDispose）と同じく、このパネルのコントローラーを中止する。
            (provider as any).mermaidDrawioAbortControllers.get(panel).abort();
            return '<svg xmlns="http://www.w3.org/2000/svg" content="&lt;mxfile&gt;&lt;/mxfile&gt;"></svg>';
        });

        await (provider as any).handleMessage(createDocument('file', '/workspace/docs/guide.md'), panel, {
            type: 'convertMermaidToDrawio',
            requestId: 'mermaid-drawio',
            source: SOURCE,
            imageDirectory: 'images',
        });

        expect(drawioFileMock.writeDrawioSvgExclusive).not.toHaveBeenCalled();
        expect(panel.webview.postMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'mermaidDrawioConverted' }));
    });

    /** 拡張機能がない場合は変換も保存もせず、導入案内を出して処理中の表示を解除させる。 */
    it('shows the install prompt and fails without converting when Draw.io Integration is missing', async () => {
        const postMessage = await requestConversion(createDocument('file', '/workspace/docs/guide.md'));

        expect(vscodeMock.showInformationMessage).toHaveBeenCalledWith(
            messages.host.drawioExtensionMissing,
            messages.host.drawioShowExtension,
        );
        expect(vscodeMock.showErrorMessage).not.toHaveBeenCalled();
        expect(drawioMermaidMock.convertMermaidToDrawioSvg).not.toHaveBeenCalled();
        expect(drawioFileMock.writeDrawioSvgExclusive).not.toHaveBeenCalled();
        expect(postMessage).toHaveBeenCalledWith({
            type: 'operationFailed',
            requestId: 'mermaid-drawio',
            message: messages.host.drawioExtensionMissing,
        });
    });

    /** 拡張機能に同梱のdraw.io本体が無い場合は、原因の分かるエラーで止める。 */
    it('reports a missing bundled draw.io without converting', async () => {
        vscodeMock.getExtension.mockImplementation(() => ({ extensionPath: '/ext/drawio' }));
        const postMessage = await requestConversion(createDocument('file', '/workspace/docs/guide.md'));

        expect(drawioMermaidMock.convertMermaidToDrawioSvg).not.toHaveBeenCalled();
        expect(drawioFileMock.writeDrawioSvgExclusive).not.toHaveBeenCalled();
        expect(postMessage).toHaveBeenCalledWith({
            type: 'operationFailed',
            requestId: 'mermaid-drawio',
            message: messages.host.drawioConverterUnavailable,
        });
    });

    /** draw.ioが変換できない構文などで失敗した場合は、ファイルを作らずに理由を返す。 */
    it('does not create a file when draw.io cannot convert the diagram', async () => {
        vscodeMock.getExtension.mockImplementation(() => ({ extensionPath: '/ext/drawio' }));
        vscodeMock.stat.mockResolvedValueOnce({ type: 1 });
        drawioMermaidMock.convertMermaidToDrawioSvg.mockRejectedValueOnce(new Error('Unsupported diagram type'));
        const postMessage = await requestConversion(createDocument('file', '/workspace/docs/guide.md'));

        expect(drawioFileMock.writeDrawioSvgExclusive).not.toHaveBeenCalled();
        expect(postMessage).toHaveBeenCalledWith({
            type: 'operationFailed',
            requestId: 'mermaid-drawio',
            message: 'Unsupported diagram type',
        });
    });

    /** 未保存文書では相対パスの基準がないため、変換を始めずに失敗を返す。 */
    it('rejects untitled documents before starting the conversion', async () => {
        vscodeMock.getExtension.mockImplementation(() => ({ extensionPath: '/ext/drawio' }));
        const postMessage = await requestConversion(createDocument('untitled', 'Untitled-1'));

        expect(drawioMermaidMock.acquirePdfBrowser).not.toHaveBeenCalled();
        expect(drawioMermaidMock.convertMermaidToDrawioSvg).not.toHaveBeenCalled();
        expect(postMessage).toHaveBeenCalledWith({
            type: 'operationFailed',
            requestId: 'mermaid-drawio',
            message: messages.host.imageDocumentMustBeSaved,
        });
    });
});

describe('draw.io settings for the Mermaid conversion', () => {
    afterEach(
        /** 他のテストへ差し替えた設定値を持ち越さない。 */
        () => {
            vscodeMock.configuration.get.mockImplementation((_key: string, fallback: unknown) => fallback);
            vscodeMock.configuration.inspect.mockImplementation(() => undefined);
        });

    /**
     * Draw.io Integrationと同じ configure を作る。未定義の設定は同拡張機能の既定値（空の既定スタイルなど）で補う。
     * 図は非圧縮で保存され、自由形式の config は
     * 予約された項目（compressXml など）と個別に設定された項目を上書きできない。危険なキーも無視する。
     */
    it('builds the same configure settings as Draw.io Integration', () => {
        const values: Record<string, unknown> = {
            theme: 'sketch',
            svgAppearance: 'dark',
            simpleLabels: true,
            styles: [],
            defaultEdgeStyle: { rounded: 1 },
            showTooltipIcons: false,
            showLinkIcons: true,
            zoomFactor: 1.2,
            config: JSON.parse('{"compressXml":true,"libraries":["x"],"defaultEdgeStyle":{"rounded":0},"defaultFonts":["Arial"],"__proto__":{"polluted":1}}'),
        };
        vscodeMock.configuration.get.mockImplementation((key: string) => values[key]);
        vscodeMock.configuration.inspect.mockImplementation(
            /** defaultEdgeStyle だけを利用者が明示した設定として返す。 */
            ((key: string) => (key === 'defaultEdgeStyle' ? { globalValue: { rounded: 1 } } : undefined)) as any);

        const options = readDrawioEditorOptions(vscodeMock.createUri('file', '/workspace/a.md'));

        expect(options.ui).toBe('sketch');
        expect(options.svgTheme).toBe('dark');
        expect(options.simpleLabels).toBe(true);
        expect(options.config).toEqual({
            compressXml: false,
            defaultLibraries: 'general',
            colorNames: {},
            customColorSchemes: [],
            customFonts: [],
            defaultVertexStyle: {},
            presetColors: [],
            simpleLabels: true,
            styles: [],
            defaultEdgeStyle: { rounded: 1 },
            showLinkIcons: true,
            zoomFactor: 1.2,
            defaultFonts: ['Arial'],
        });
        expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    });
});

describe('pasting SVG text from the clipboard', () => {
    /**
     * アクティブなパネルを持つProviderで「SVGとして貼り付け」を実行する。
     * @param clipboardText - OSクリップボードの文字列。
     * @param documentPath - 貼り付け先の文書パス。
     * @returns Provider、応答を受けるpostMessage、書き込まれたファイルの一覧。
     */
    async function pasteSvg(clipboardText: string, documentPath = '/workspace/docs/guide.md'): Promise<{
        provider: any;
        postMessage: ReturnType<typeof vi.fn>;
        written: Array<{ path: string; text: string; uri: any }>;
    }> {
        vscodeMock.readClipboardText.mockResolvedValue(clipboardText);
        const provider = new MarkdownEasyVisualEditorProvider(createContext()) as any;
        const postMessage = vi.fn();
        provider.activePanel = { webview: { postMessage } };
        provider.activeDocument = createDocument('file', documentPath);
        await provider.pasteSvgFromClipboard();
        const written = vscodeMock.writeFile.mock.calls.map(([uri, bytes]) => ({
            path: (uri as any).path as string,
            text: Buffer.from(bytes).toString('utf8'),
            uri,
        }));
        return { provider, postMessage, written };
    }

    /** draw.io SVGはdraw.io拡張機能の対象拡張子で保存し、編集モデルを失わず、同じパスをリンクとして挿入する。 */
    it('saves a draw.io SVG with the .drawio.svg extension and keeps its model', async () => {
        const source = createDrawioPlaceholderSvg();
        const { postMessage, written } = await pasteSvg(source);

        expect(written).toHaveLength(1);
        expect(written[0].path).toMatch(/^\/workspace\/docs\/assets\/guide\/pasted-\d{8}-\d{6}-[0-9a-f]{6}\.drawio\.svg$/);
        expect(written[0].text).toBe(source.trim());
        expect(postMessage).toHaveBeenCalledOnce();
        expect(postMessage).toHaveBeenCalledWith({
            type: 'imagesSaved',
            requestId: expect.stringMatching(/^clipboard-svg-/),
            paths: [written[0].path.replace('/workspace/docs/', '')],
        });
    });

    /** draw.ioの編集モデルを持たないSVGは従来どおり.svgで保存する。 */
    it('keeps the .svg extension for an ordinary SVG', async () => {
        const { postMessage, written } = await pasteSvg('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0"/></svg>');

        expect(written).toHaveLength(1);
        expect(written[0].path).toMatch(/\/pasted-\d{8}-\d{6}-[0-9a-f]{6}\.svg$/);
        expect(written[0].path).not.toContain('.drawio.');
        expect(postMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'imagesSaved' }));
    });

    /** draw.io SVGでも既存のSVGサニタイズを迂回しない。 */
    it('still sanitizes a draw.io SVG', async () => {
        const { written } = await pasteSvg(
            '<svg content="&lt;mxfile&gt;&lt;/mxfile&gt;" onload="alert(1)"><script>alert(1)</script></svg>',
        );

        expect(written[0].path).toMatch(/\.drawio\.svg$/);
        expect(written[0].text).toBe('<svg content="&lt;mxfile&gt;&lt;/mxfile&gt;"></svg>');
    });

    /** 既存サニタイズが壊す文字列を含むラベルやリンクでも、draw.ioの編集モデルは1文字も変えず、モデルの外だけをサニタイズする。 */
    it('keeps the draw.io model byte-for-byte while sanitizing the rest', async () => {
        const model = '&lt;mxfile&gt;&lt;mxCell value=&quot;JavaScript: frontend&quot; link=&quot;javascript:foo()&quot; '
            + "online='yes' style='onclick=&quot;x()&quot;'/&gt;&lt;/mxfile&gt;";
        const { written } = await pasteSvg(
            `<svg content="${model}" onload="alert(1)"><script>alert(1)</script><a href="javascript:alert(1)"/></svg>`,
        );

        expect(written[0].path).toMatch(/\.drawio\.svg$/);
        expect(written[0].text).toBe(`<svg content="${model}"><a href="alert(1)"/></svg>`);
    });

    /** サニタイズでモデルが失われる細工文書はdraw.io SVGとして扱わず、拡張子と内容を一致させる。 */
    it('falls back to .svg when sanitizing removes the model', async () => {
        const { written } = await pasteSvg('<svg a="<script>" content="&lt;mxfile&gt;" b="</script>"></svg>');

        expect(written[0].path).toMatch(/\/pasted-\d{8}-\d{6}-[0-9a-f]{6}\.svg$/);
        expect(written[0].text).not.toContain('mxfile');
    });

    /** 除去で引用符の対応が崩れる細工文書では、未サニタイズのモデルを属性値の外へ出さず、全体をサニタイズする。 */
    it('never restores the model outside its attribute value', async () => {
        const { written } = await pasteSvg(
            `<svg a="<script>" b='</script>' content="<mxfile><script>alert(1)</script></mxfile>"></svg>`,
        );

        expect(written[0].path).not.toContain('.drawio.');
        expect(written[0].text).not.toContain('<script');
    });

    /** XMLとHTMLで解釈が分かれる文書は、モデルを保護せず全体をサニタイズして.svgで保存する。 */
    it.each([
        ['an entity value with a fake root', `<!DOCTYPE svg [<!ENTITY e "><svg content='<mxfile ">]><svg xmlns="x"><script>alert(1)</script></svg>`],
        ['an empty attribute name', '<svg =a="x content="<mxfile><script>alert(1)</script>"></svg>'],
    ])('does not protect %s from sanitizing', async (_name, source) => {
        const { written } = await pasteSvg(source);

        expect(written[0].path).toMatch(/\/pasted-\d{8}-\d{6}-[0-9a-f]{6}\.svg$/);
        expect(written[0].text).not.toContain('<script');
    });

    /** 保存先に空白があっても、draw.io SVGのリンクが画像として解釈されるようエンコードする。 */
    it('encodes the inserted path of a draw.io SVG', async () => {
        const { postMessage, written } = await pasteSvg(createDrawioPlaceholderSvg(), '/workspace/docs/my doc.md');

        expect(written[0].path).toContain('/assets/my doc/');
        const [message] = postMessage.mock.calls[0];
        expect(message.paths[0]).toMatch(/^assets\/my%20doc\/pasted-[^ ]+\.drawio\.svg$/);
    });

    /** SVGでない文字列は保存も挿入もせず、警告だけを出す。 */
    it('does not save invalid clipboard text', async () => {
        const { postMessage, written } = await pasteSvg('plain text');

        expect(written).toHaveLength(0);
        expect(postMessage).not.toHaveBeenCalled();
        expect(vscodeMock.showWarningMessage).toHaveBeenCalledWith(messages.host.clipboardSvgInvalid);
    });

    /** 保存失敗時はリンクを挿入せず、存在しないファイルへの参照を文書へ残さない。 */
    it('does not insert a link when writing fails', async () => {
        vscodeMock.writeFile.mockRejectedValueOnce(new Error('EACCES: permission denied'));
        const { postMessage } = await pasteSvg(createDrawioPlaceholderSvg());

        expect(postMessage).not.toHaveBeenCalled();
        expect(vscodeMock.showErrorMessage).toHaveBeenCalledWith(
            expect.stringContaining('EACCES: permission denied'),
        );
    });

    /** 貼り付けで作成した直後の監視通知は内容の更新ではないため、プレビューへ再読込を通知しない。 */
    it('ignores the creation event for a pasted draw.io SVG', async () => {
        vscodeMock.watcherListeners.create.length = 0;
        const { provider, written } = await pasteSvg(createDrawioPlaceholderSvg());
        provider.ensureDrawioChangeWatcher();
        const panel = { webview: { postMessage: vi.fn(), asWebviewUri: vi.fn((uri: any) => uri) } };
        provider.panels.set('file:///workspace/docs/guide.md', new Set([panel]));

        vscodeMock.watcherListeners.create[0](written[0].uri);

        expect(panel.webview.postMessage).not.toHaveBeenCalled();
    });
});

describe('saving SVG files through the other image routes', () => {
    /**
     * テキストをWebviewの画像ペイロードへ変換する。
     * @param name - 元のファイル名。
     * @param mime - MIME型。
     * @param text - ファイルの内容。
     * @returns saveImagesへ渡すペイロード。
     */
    const payload = (name: string, mime: string, text: string) => ({
        name, mime, base64: Buffer.from(text, 'utf8').toString('base64'),
    });

    /**
     * 書き込まれたファイルを取り出す。
     * @returns 書込み順のパスと内容。
     */
    const writtenFiles = () => vscodeMock.writeFile.mock.calls.map(([uri, bytes]) => ({
        path: (uri as any).path as string,
        text: Buffer.from(bytes).toString('utf8'),
        uri,
    }));

    /** Ctrl+Vとドロップが送るsaveImagesと同じ引数で、draw.io SVGのモデルと拡張子を保ち、リンクをエンコードする。 */
    it('saves a pasted or dropped draw.io SVG file as .drawio.svg', async () => {
        const source = createDrawioPlaceholderSvg();
        const provider = new MarkdownEasyVisualEditorProvider(createContext()) as any;

        const paths = await provider.saveImages(
            createDocument('file', '/workspace/docs/my doc.md'),
            [payload('diagram.drawio.svg', 'image/svg+xml', source)],
            'my assets',
        );

        const [file] = writtenFiles();
        expect(file.path).toMatch(/\/pasted-\d{8}-\d{6}-[0-9a-f]{6}\.drawio\.svg$/);
        expect(file.text).toBe(source);
        expect(paths[0]).toMatch(/^my%20assets\/pasted-[^ ]+\.drawio\.svg$/);
        expect(provider.selfCreatedDrawioFiles.has((file.uri as any).toString())).toBe(true);
    });

    /** 判定は入力の名前でなく内容で行い、複数の画像を入力順に、それぞれの形式で保存する。 */
    it('decides each extension from the content and keeps the order', async () => {
        const provider = new MarkdownEasyVisualEditorProvider(createContext()) as any;

        await provider.saveImages(createDocument('file', '/workspace/docs/guide.md'), [
            payload('photo.png', 'image/png', 'png-bytes'),
            payload('renamed.svg', 'image/svg+xml', createDrawioPlaceholderSvg()),
            payload('plain.svg', 'image/svg+xml', '<svg xmlns="http://www.w3.org/2000/svg"></svg>'),
            payload('no-model.drawio.svg', 'image/svg+xml', '<svg onload="alert(1)"></svg>'),
        ]);

        const files = writtenFiles();
        expect(files.map(({ path: filePath }) => filePath.replace(/^.*pasted-[^.]+/, ''))).toEqual([
            '.png', '.drawio.svg', '.svg', '.svg',
        ]);
        expect(files[3].text).toBe('<svg></svg>');
    });

    /** BOM付きファイルも右クリックの経路と同じくdraw.io SVGと判定し、モデルを変更せずBOMだけを除く。BOM付きの通常のSVGは従来どおりBOMを残す。 */
    it('treats a draw.io SVG file with a BOM like the clipboard route', async () => {
        const source = '<svg content="&lt;mxfile&gt;&lt;mxCell value=&quot;JavaScript: x&quot;/&gt;&lt;/mxfile&gt;"></svg>';
        const provider = new MarkdownEasyVisualEditorProvider(createContext()) as any;

        await provider.saveImages(createDocument('file', '/workspace/docs/guide.md'), [
            payload('bom.drawio.svg', 'image/svg+xml', `\uFEFF${source}`),
            payload('bom-plain.svg', 'image/svg+xml', '\uFEFF<svg></svg>'),
        ]);

        const [drawio, plain] = writtenFiles();
        expect(drawio.path).toMatch(/\.drawio\.svg$/);
        expect(drawio.text).toBe(source);
        expect(plain.path).not.toContain('.drawio.');
        expect(plain.text).toBe('\uFEFF<svg></svg>');
    });

    /** プレビューできない場所のdraw.io SVGは、選択したファイルのコピーでも.drawio.svgを保つ。 */
    it('keeps .drawio.svg when a picked file must be copied', async () => {
        const source = createDrawioPlaceholderSvg();
        vscodeMock.showOpenDialog.mockResolvedValueOnce([vscodeMock.createUri('file', '/outside/diagram.drawio.svg')]);
        vscodeMock.readFile.mockResolvedValueOnce(Buffer.from(source, 'utf8'));
        const provider = new MarkdownEasyVisualEditorProvider(createContext()) as any;

        const result = await provider.pickAndSaveImages(createDocument('file', '/workspace/docs/guide.md'), 'assets');

        const [file] = writtenFiles();
        expect(file.path).toMatch(/\/workspace\/docs\/assets\/pasted-[^/]+\.drawio\.svg$/);
        expect(file.text).toBe(source);
        expect(result).toEqual({ paths: [file.path.replace('/workspace/docs/', '')], savedCount: 1 });
    });

    /** プレビューできる場所のファイルは従来どおりコピーせず、そのファイルを直接参照する。 */
    it('references a picked draw.io SVG directly when it is inside the document folder', async () => {
        vscodeMock.showOpenDialog.mockResolvedValueOnce([vscodeMock.createUri('file', '/workspace/docs/diagram.drawio.svg')]);
        const provider = new MarkdownEasyVisualEditorProvider(createContext()) as any;

        const result = await provider.pickAndSaveImages(createDocument('file', '/workspace/docs/guide.md'), 'assets');

        expect(vscodeMock.writeFile).not.toHaveBeenCalled();
        expect(result).toEqual({ paths: ['diagram.drawio.svg'], savedCount: 0 });
    });
});

describe('opening draw.io SVG links from the preview', () => {
    /**
     * プレビューのリンクと同じopenResource経路で文書相対パスを開く。
     * @param href - Markdown上のリンク先。
     */
    async function openFromPreview(href: string): Promise<void> {
        const provider = new MarkdownEasyVisualEditorProvider(createContext());
        await (provider as any).openResource(createDocument('file', '/workspace/docs/guide.md'), href);
    }

    /** 拡張機能がある場合は関連付けに依存せずdraw.ioエディターを明示指定する。 */
    it('opens .drawio.svg with the draw.io editor when the extension is installed', async () => {
        vscodeMock.getExtension.mockImplementation((id: string) => (id === DRAWIO_EXTENSION_ID ? {} : undefined));

        await openFromPreview('my%20images/%E5%9B%B3.drawio.svg');

        expect(vscodeMock.executeCommand).toHaveBeenCalledOnce();
        const [command, uri, viewType] = vscodeMock.executeCommand.mock.calls[0];
        expect(command).toBe('vscode.openWith');
        expect((uri as any).path).toBe('/workspace/docs/my images/図.drawio.svg');
        expect(viewType).toBe(DRAWIO_SVG_EDITOR_VIEW_TYPE);
        expect(vscodeMock.showInformationMessage).not.toHaveBeenCalled();
    });

    /** `.dio.svg` もdraw.io拡張機能の対象拡張子として扱う。 */
    it('treats .dio.svg as a draw.io diagram', async () => {
        vscodeMock.getExtension.mockImplementation(() => ({}));

        await openFromPreview('./diagram.dio.svg');

        expect(vscodeMock.executeCommand).toHaveBeenCalledWith(
            'vscode.openWith', expect.objectContaining({ path: '/workspace/docs/diagram.dio.svg' }), DRAWIO_SVG_EDITOR_VIEW_TYPE,
        );
    });

    /** 拡張機能がない場合も操作を無反応にせず、既定エディターで開いて導入を案内する。 */
    it('falls back to the default editor and offers the extension when it is missing', async () => {
        vscodeMock.showInformationMessage.mockImplementation(async (_message, action) => action);

        await openFromPreview('images/diagram.drawio.svg');
        await vi.waitFor(() => expect(vscodeMock.executeCommand).toHaveBeenCalledTimes(2));

        expect(vscodeMock.showInformationMessage).toHaveBeenCalledWith(
            messages.host.drawioExtensionMissing,
            messages.host.drawioShowExtension,
        );
        expect(vscodeMock.executeCommand).toHaveBeenCalledWith(
            'vscode.open', expect.objectContaining({ path: '/workspace/docs/images/diagram.drawio.svg' }),
        );
        expect(vscodeMock.executeCommand).toHaveBeenCalledWith('workbench.extensions.search', DRAWIO_EXTENSION_ID);
    });

    /** 通常のSVGは従来どおり既定のエディターで開き、draw.ioへ振り分けない。 */
    it('keeps opening ordinary SVG files with vscode.open', async () => {
        vscodeMock.getExtension.mockImplementation(() => ({}));

        await openFromPreview('images/plain.svg');

        expect(vscodeMock.executeCommand).toHaveBeenCalledOnce();
        expect(vscodeMock.executeCommand.mock.calls[0][0]).toBe('vscode.open');
        expect(vscodeMock.getExtension).not.toHaveBeenCalled();
    });
});

describe('refreshing previews after a draw.io diagram is saved', () => {
    /**
     * 監視を登録したProviderと、2文書分のWebviewパネルを用意する。
     * パネルごとにasWebviewUriの結果が異なることを再現し、各パネル用のURIで通知されることを確認できるようにする。
     * @returns Providerと2つのパネル。
     */
    function setUpPanels(): { provider: any; panels: any[] } {
        vscodeMock.watcherListeners.change.length = 0;
        vscodeMock.watcherListeners.create.length = 0;
        vscodeMock.saveListeners.length = 0;
        const provider = new MarkdownEasyVisualEditorProvider(createContext()) as any;
        provider.ensureDrawioChangeWatcher();
        const panels = ['panel-a', 'panel-b'].map((name) => ({
            webview: {
                postMessage: vi.fn(),
                asWebviewUri: vi.fn((uri: any) => ({ toString: () => `https://${name}.test${uri.path}` })),
            },
        }));
        provider.panels.set('file:///workspace/a.md', new Set([panels[0]]));
        provider.panels.set('file:///workspace/b.md', new Set([panels[1]]));
        return { provider, panels };
    }

    /** 監視は最初のエディター表示時に一度だけ登録し、パネルを開くたびに増えない。 */
    it('registers the draw.io watcher only once', () => {
        const { provider } = setUpPanels();
        provider.ensureDrawioChangeWatcher();
        expect(vscodeMock.createFileSystemWatcher).toHaveBeenCalledOnce();
        expect(vscodeMock.createFileSystemWatcher).toHaveBeenCalledWith('**/*.{drawio.svg,dio.svg}');
        expect(vscodeMock.saveListeners).toHaveLength(1);
    });

    /** 外部保存（ファイル監視）を検知したら、全パネルへそれぞれのWebview URIで再読込を通知する。 */
    it('notifies every panel with its own webview URI when the file changes', () => {
        const { panels } = setUpPanels();
        vscodeMock.watcherListeners.change[0](vscodeMock.createUri('file', '/workspace/images/a.drawio.svg'));

        expect(panels[0].webview.postMessage).toHaveBeenCalledWith({
            type: 'localResourceChanged',
            resource: 'https://panel-a.test/workspace/images/a.drawio.svg',
        });
        expect(panels[1].webview.postMessage).toHaveBeenCalledWith({
            type: 'localResourceChanged',
            resource: 'https://panel-b.test/workspace/images/a.drawio.svg',
        });
    });

    /** draw.io拡張機能での保存（TextDocumentの保存）でも通知し、Markdownなど他の保存では通知しない。 */
    it('notifies on draw.io document saves and ignores other saves', () => {
        const { panels } = setUpPanels();
        vscodeMock.saveListeners[0]({ uri: vscodeMock.createUri('file', '/outside/diagram.dio.svg') });
        vscodeMock.saveListeners[0]({ uri: vscodeMock.createUri('file', '/workspace/a.md') });
        vscodeMock.saveListeners[0]({ uri: vscodeMock.createUri('file', '/workspace/plain.svg') });

        expect(panels[0].webview.postMessage).toHaveBeenCalledOnce();
        expect(panels[0].webview.postMessage).toHaveBeenCalledWith({
            type: 'localResourceChanged',
            resource: 'https://panel-a.test/outside/diagram.dio.svg',
        });
    });
    /** 1回の保存でファイル監視と文書保存の両方が届いても、再読込の通知は1回にまとめる。間隔を空けた次の保存は通知する。 */
    it('coalesces duplicate notifications from one save and still notifies a later save', () => {
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            vi.setSystemTime(new Date(2026, 10, 5, 10, 0, 0));
            const { panels } = setUpPanels();
            const uri = vscodeMock.createUri('file', '/workspace/images/a.drawio.svg');
            vscodeMock.watcherListeners.change[0](uri);
            vscodeMock.saveListeners[0]({ uri });
            expect(panels[0].webview.postMessage).toHaveBeenCalledOnce();
            vi.setSystemTime(new Date(2026, 10, 5, 10, 0, 2));
            vscodeMock.saveListeners[0]({ uri });
            expect(panels[0].webview.postMessage).toHaveBeenCalledTimes(2);
        } finally {
            vi.useRealTimers();
        }
    });

    /** 拡張機能自身が作成した直後の作成通知は内容の更新ではないため通知しないが、後の置換保存（作成通知）は通知する。 */
    it('ignores the creation event for a diagram the extension just created', async () => {
        const { provider, panels } = setUpPanels();
        const document = createDocument('file', '/workspace/docs/guide.md');
        await provider.handleMessage(document, { webview: { postMessage: vi.fn() } }, {
            type: 'createDrawioSvg', requestId: 'self-created', imageDirectory: 'images',
        });
        const [createdPath] = drawioFileMock.writeDrawioSvgExclusive.mock.calls[0];
        const createdUri = vscodeMock.createUri('file', createdPath);
        vscodeMock.watcherListeners.create[0](createdUri);
        expect(panels[0].webview.postMessage).not.toHaveBeenCalled();
        vscodeMock.watcherListeners.create[0](createdUri);
        expect(panels[0].webview.postMessage).toHaveBeenCalledOnce();
    });
});

/**
 * リボン「表示 > プレビュー」の「draw.io変換ボタン」の表示設定を、Hostがグローバル設定として保存し、
 * 各Webviewへの設定に含めることを確認する。保存漏れや既定値の誤りは、再起動後にボタンの表示が戻る回帰になる。
 */
describe('Mermaid draw.io button visibility setting', () => {
    /** 各テストの前に、設定の読み出しと保存の記録を初期化する。 */
    beforeEach(() => {
        vscodeMock.configuration.get.mockImplementation((_key: string, fallback: unknown) => fallback);
        vscodeMock.configuration.inspect.mockImplementation(() => undefined);
        vscodeMock.configuration.update.mockClear();
    });

    /** 未設定（既定値）ではボタンを表示する。 */
    it('shows the button by default', () => {
        const provider = new MarkdownEasyVisualEditorProvider(createContext()) as any;
        expect(provider.getSettings().previewMermaidDrawioButtonVisible).toBe(true);
    });

    /** 保存済みの値を読み、型の合わない値は既定の表示に戻す。 */
    it('reads the saved value and treats invalid values as visible', () => {
        const provider = new MarkdownEasyVisualEditorProvider(createContext()) as any;
        for (const [saved, expected] of [[false, false], [true, true], ['no', true], [0, true]] as const) {
            // 共通の模擬は常にundefinedを返す型のため、このテストでは値を返せる型として扱う。
            (vscodeMock.configuration.inspect as ReturnType<typeof vi.fn>).mockImplementation((key: string) =>
                key === 'preview.mermaidDrawioButtonVisible' ? { globalValue: saved } : undefined);
            expect(provider.getSettings().previewMermaidDrawioButtonVisible).toBe(expected);
        }
    });

    /** リボンからの切り替えをグローバル設定へ保存する（文書・窓・再起動をまたいで共有される）。 */
    it('saves the toggle from the ribbon as a global setting', async () => {
        const provider = new MarkdownEasyVisualEditorProvider(createContext()) as any;
        await provider.handleMessage(createDocument('file', '/workspace/docs/guide.md'), { webview: { postMessage: vi.fn() } }, {
            type: 'setPreviewMermaidDrawioButtonVisible', visible: false,
        });
        expect(vscodeMock.configuration.update).toHaveBeenCalledWith(
            'preview.mermaidDrawioButtonVisible', false, expect.anything());
    });
});
