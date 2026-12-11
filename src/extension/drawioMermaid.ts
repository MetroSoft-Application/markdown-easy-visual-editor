/**
 * @fileoverview Mermaidのソースを、draw.ioの「配置 > 挿入 > Mermaid」と同じ変換器で編集可能な図形にし、.drawio.svgの内容として返す。
 *
 * 実行境界はExtension Host（Node.js）。draw.io本体は同梱せず、Draw.io Integration拡張機能（hediet.vscode-drawio）が
 * 同梱するdraw.ioのWebアプリを、PDF出力と共有するheadless Chromium（Edge/Chrome）の中で読み込む。
 * draw.ioは埋め込みプロトコル（embed=1, proto=json）で操作する。空の図を読み込んだあと、iframe内で「挿入 > Mermaid」の
 * ダイアログが行う処理（parseMermaidDiagram, wrapGroup, addMermaidTooltip, importXml）を同じ引数で呼び、手動挿入と同じ図を作る。
 * それらの内部関数が無い版のdraw.ioでは、公開の `load` アクションのdescriptor（format: mermaid）で変換する。
 * 書き出しはDraw.io Integrationが .drawio.svg を保存するときと同じ `export`（format: xmlsvg）を使う。
 *
 * 不変条件:
 * - 通信はルーティングで遮断し、draw.ioのWebアプリのファイルと、draw.ioが図のフォントを読む Google Fonts へのGETだけを通す。
 *   Mermaidのソースや図の内容を外部へ送ることはない。
 * - Webアプリ外のファイルは配信しない（パストラバーサルを拒否する）。
 * - draw.ioの起動（約1.5秒）を変換のたびに繰り返さないよう、draw.ioを読み込んだ変換用のブラウザーコンテキストを1つだけ保持し、
 *   次の変換では空の図を読み込み直してから挿入する。変換は1件ずつ順に行い、前の変換の図や状態を次の変換へ持ち越さない。
 * - 保持したコンテキストは、失敗・取消・ブラウザーや設定の変更・一定時間の未使用・closeDrawioConverters のいずれかで閉じる。
 *   共有ブラウザー自体は閉じない。
 * - ファイルの保存や文書の書き換えは行わない。呼出元が返された内容を保存する。
 */
import type { Browser, BrowserContext, Frame, Page, Route } from 'playwright-core';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * draw.ioのWebアプリを配信する仮想オリジン。`.invalid` は名前解決されない予約済みTLDで、
 * ルーティングで横取りできなかった要求が外部へ出ることはない。書き出した図の mxfile の host 属性にもこの名前が入る。
 */
export const DRAWIO_CONVERTER_ORIGIN = 'https://drawio.invalid';

/**
 * draw.ioのiframeを置く親ページの仮想パス。draw.ioの埋め込みモードは親ウィンドウとだけメッセージを交わすため、
 * Webアプリを最上位で開くと init が届かない。Webアプリと同じ仮想オリジンから配信し、Webアプリ内の同名ファイルとは衝突しない名前にする。
 */
export const DRAWIO_CONVERTER_HOST_PATH = '/__mve_drawio_converter_host.html';

/**
 * 図のフォント取得に限って通信を許可するオリジン。draw.ioのMermaid変換は既定でGoogle FontsのRecursiveを指定し、
 * 書き出し時に取得できたフォントをSVGへ埋め込む。手動の挿入と同じ書き出し結果にするため、この2つだけGETを通す。
 * オフラインで取得できない場合もdraw.ioと同様に `@import` の参照だけを残して書き出しを続ける。
 */
export const DRAWIO_FONT_ORIGINS: ReadonlySet<string> = new Set([
    'https://fonts.googleapis.com',
    'https://fonts.gstatic.com'
]);

/** 変換1回あたりの既定の上限時間（ミリ秒）。draw.ioのコールド起動は数秒のため、低速な環境でも足りる値にする。 */
export const DRAWIO_CONVERSION_TIMEOUT_MS = 60_000;

/**
 * 変換用のコンテキストを使われないまま保持する時間（ミリ秒）。続けて変換するときにdraw.ioの起動を省くためのもので、
 * 過ぎたら閉じてブラウザーのメモリを返す。次の変換はdraw.ioの起動からやり直す。
 */
export const DRAWIO_CONVERTER_IDLE_MS = 5 * 60_000;

/** Draw.io Integration拡張機能のフォルダーから、同梱されたdraw.ioのWebアプリまでの相対パス。 */
const DRAWIO_WEBAPP_RELATIVE_PATH = ['drawio', 'src', 'main', 'webapp'] as const;

/**
 * draw.ioのMermaid変換器のスクリプト。新規の図に使う既定値の版（DEFAULTS_VERSION）をここから読む。
 */
const DRAWIO_MERMAID_SCRIPT = ['js', 'mermaid', 'drawio-mermaid.min.js'] as const;

/** xmlsvgの書き出し結果が持つdata URIの接頭辞。 */
const SVG_DATA_URI_PREFIX = 'data:image/svg+xml;base64,';

/**
 * Draw.io Integrationのdraw.ioエディターに合わせる設定。呼出元がVS Codeの設定から作る。
 */
export interface DrawioEditorOptions {
    /**
     * `hediet.vscode-drawio.theme` に相当するdraw.ioのUIテーマ。URLパラメータ `ui` に渡す。
     * 図の変換結果には影響しないが、手動の編集画面と同じ起動条件にそろえる。
     */
    ui: string;
    /** `hediet.vscode-drawio.simpleLabels`。真のときdraw.ioはHTMLラベルを使わない。 */
    simpleLabels: boolean;
    /**
     * draw.ioの `configure` アクションへ渡す設定。Draw.io Integrationが渡すスタイル・色・フォント・
     * `hediet.vscode-drawio.config` の内容に相当し、Mermaidの既定設定（mermaid キー）もここで反映される。
     */
    config: Record<string, unknown>;
    /**
     * xmlsvg書き出しのテーマ。`hediet.vscode-drawio.svgAppearance` と同じ値（light/dark/auto）を受け取る。
     */
    svgTheme: 'light' | 'dark' | 'auto';
    /**
     * draw.ioの表示言語（URLパラメータ `lang`）。Draw.io Integrationと同じくVS Codeの表示言語から決める。
     * 新しい図のページ名（例: 日本語なら「ページ-1」）と、変換できない場合のdraw.ioの理由の言語に表れる。
     */
    language: string;
}

/**
 * MermaidをDraw.io SVGへ変換する要求。
 */
export interface DrawioMermaidConversionRequest {
    /** PDF出力と共有するheadless Chromium。呼出元が取得し、この関数は閉じない。 */
    browser: Browser;
    /** 同梱draw.ioのWebアプリのルートフォルダー（`index.html` を含む）。 */
    webappRoot: string;
    /** 変換するMermaidのソース。コードフェンスの中身だけを渡す。 */
    source: string;
    /** draw.ioの起動条件と設定。 */
    options: DrawioEditorOptions;
    /** 呼出元の取消。取消時はコンテキストを閉じて例外を送出する。 */
    signal?: AbortSignal;
    /** 上限時間（ミリ秒）。省略時は DRAWIO_CONVERSION_TIMEOUT_MS。 */
    timeoutMs?: number;
}

/**
 * Draw.io Integration拡張機能のフォルダーから同梱draw.ioのWebアプリのルートを求める。
 * 存在の確認は行わない。存在しない場合は変換時にファイルが見つからず失敗するため、呼出元で事前に確認する。
 * @param extensionPath - Draw.io Integration拡張機能のインストール先。
 * @returns Webアプリのルートフォルダーの絶対パス。
 */
export function resolveDrawioWebappRoot(extensionPath: string): string {
    return path.join(extensionPath, ...DRAWIO_WEBAPP_RELATIVE_PATH);
}

/**
 * draw.ioのMermaid変換器のスクリプトから、新規の図に使う既定値の版を取り出す。
 * draw.ioの「挿入 > Mermaid」は EditorUi.getInsertMermaidVersion()（= mxMermaidToDrawio.DEFAULTS_VERSION）で変換するが、
 * 埋め込みのdescriptorは版を省略すると旧版（Mermaid 11）の既定値で変換するため、descriptorで変換する代替経路では同じ版を明示する。
 * 手動挿入と同じ経路でも、draw.ioが版を返せない場合の予備として使う。
 * 版の仕組みを持たない旧いdraw.ioでは見つからず undefined を返す。その場合は挿入側も版を使わないため、省略が同じ挙動になる。
 * @param script - drawio-mermaid.min.js の内容。
 * @returns 版の文字列（例: "12"）。見つからなければ undefined。
 */
export function parseMermaidDefaultsVersion(script: string): string | undefined {
    return /DEFAULTS_VERSION\s*=\s*["'](\d+)["']/.exec(script)?.[1];
}

/**
 * 仮想オリジンの要求パスを、Webアプリ内のファイルパスへ解決する。
 * `..` やエンコードされた区切りでWebアプリの外を指す要求、不正な%エスケープは undefined にして配信しない。
 * @param webappRoot - Webアプリのルートフォルダー。
 * @param pathname - 要求URLのパス部分（`/` で始まる）。
 * @returns 配信してよいファイルの絶対パス。拒否する場合は undefined。
 */
export function resolveWebappFile(webappRoot: string, pathname: string): string | undefined {
    let decoded: string;
    try {
        decoded = decodeURIComponent(pathname);
    } catch {
        return undefined;
    }
    if (decoded.includes('\0')) return undefined;
    const root = path.resolve(webappRoot);
    const file = path.resolve(root, `.${decoded.startsWith('/') ? decoded : `/${decoded}`}`);
    const relative = path.relative(root, file);
    if (!relative || relative.startsWith('..') || path.isAbsolute(relative)) return undefined;
    return file;
}

/**
 * ブラウザー内の要求をどう扱うかの判定結果。
 * host: 親ページを返す。webapp: Webアプリのファイルを返す。font: 外部のフォント取得を通す。block: 遮断する。
 */
export type ConverterRequestDecision = 'host' | 'webapp' | 'font' | 'block';

/**
 * 変換用ブラウザーコンテキストでの要求を分類する。仮想オリジン以外への通信は、フォント取得のGETを除いてすべて遮断する。
 * @param url - 要求URL。
 * @param method - HTTPメソッド。
 * @returns 要求の扱い。
 */
export function classifyConverterRequest(url: string, method: string): ConverterRequestDecision {
    let parsed: URL;
    try {
        parsed = new URL(url);
    } catch {
        return 'block';
    }
    if (parsed.origin === DRAWIO_CONVERTER_ORIGIN) {
        return parsed.pathname === DRAWIO_CONVERTER_HOST_PATH ? 'host' : 'webapp';
    }
    if (method.toUpperCase() === 'GET' && DRAWIO_FONT_ORIGINS.has(parsed.origin)) return 'font';
    return 'block';
}

/**
 * Draw.io Integrationのdraw.ioエディターと同じURLパラメータで、埋め込みモードのdraw.ioのURLを作る。
 * `dark` は0に固定する。暗い外観は表示の切替だけで、変換後の図のスタイルには使われないため、明るい外観で変換する。
 * @param options - UIテーマとsimpleLabels。
 * @param language - draw.ioの表示言語。新しい図のページ名とdraw.ioの表示文言に表れる。
 * @returns iframeに読み込ませるURL。
 */
export function buildDrawioEmbedUrl(options: Pick<DrawioEditorOptions, 'ui' | 'simpleLabels'>, language: string): string {
    const params = new URLSearchParams({
        embed: '1',
        ui: options.ui,
        proto: 'json',
        configure: '1',
        dark: '0',
        noSaveBtn: '0',
        noExitBtn: '1',
        simpleLabels: String(options.simpleLabels),
        lang: language
    });
    return `${DRAWIO_CONVERTER_ORIGIN}/index.html?${params.toString()}`;
}

/**
 * draw.ioのiframeを置く親ページ。draw.ioから届くイベントを `window.__mveDrawio.events` に記録し、
 * `configure` には `window.__mveDrawio.config` を返す。送信元が自分のiframeでないメッセージは無視する。
 */
const CONVERTER_HOST_HTML = `<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>draw.io converter</title></head>
<body style="margin:0">
<iframe id="drawio" style="width:1200px;height:900px;border:0"></iframe>
<script>
window.__mveDrawio = { events: [], config: {} };
window.addEventListener('message', function (event) {
  var frame = document.getElementById('drawio');
  if (!frame || event.source !== frame.contentWindow || typeof event.data !== 'string') return;
  var data;
  try { data = JSON.parse(event.data); } catch (error) { return; }
  if (!data || typeof data.event !== 'string') return;
  if (data.event === 'configure') {
    frame.contentWindow.postMessage(JSON.stringify({ action: 'configure', config: window.__mveDrawio.config }), '*');
    return;
  }
  window.__mveDrawio.events.push(data);
});
</script>
</body></html>`;

/**
 * draw.ioから受け取ったイベント。ここで使う項目だけを定義する。
 */
interface DrawioEvent {
    /** イベント種別（init, load, export など）。 */
    event: string;
    /** load の失敗時にdraw.ioが付ける理由。 */
    error?: string;
    /** export の結果（data URI）。 */
    data?: string;
}

/**
 * MermaidのソースをDraw.io SVG（編集モデルを content 属性に持つSVG）へ変換する。
 * draw.ioの「挿入 > Mermaid」と同じ関数・同じ引数で、Mermaidのソースと版を保持する編集可能なグループにして空の図へ挿入する。
 * VS Code の Draw.io Integration で新しい .drawio.svg に手動挿入した図と、編集モデルは図形のID（draw.ioが乱数で振る）と
 * 画面のスクロール位置（mxGraphModel の dx/dy）を除いて一致する。ただし、文字の幅を測って図形の大きさを決める図
 * （eventmodeling など）は、測るときに使われるフォントが VS Code の Webview とブラウザーとで異なるため、図形の幅が変わることがある。
 * SVGの外側の属性（mxfile の host など）は、手動挿入の保存結果と異なる。
 * draw.ioの内部関数が無い版ではdescriptor読込で変換し、その場合は図が原点へ寄り、挿入時の既定の辺スタイルが付かない
 * （この経路を通ったことは Extension Host のログに警告として残す）。
 * 変換は1件ずつ順に行う（前の変換が終わるまで待つ）。draw.ioを読み込んだコンテキストは次の変換のために残し、
 * DRAWIO_CONVERTER_IDLE_MS 使われなければ閉じる。2回目以降は毎回空の図を読み込み直すため、結果は1回目と同じになる。
 * @param request - 共有ブラウザー、Webアプリのルート、ソース、設定、取消、上限時間。
 * @returns 保存してよいUTF-8のSVG文字列。
 * @throws draw.ioが変換できない構文の場合はdraw.ioの理由、上限時間の超過、取消、ブラウザーの異常の場合はその例外。
 */
export async function convertMermaidToDrawioSvg(request: DrawioMermaidConversionRequest): Promise<string> {
    request.signal?.throwIfAborted();
    const run = conversionQueue.then(
        /** 前の変換の後に、この変換を行う。 */
        () => convertInSession(request));
    // 失敗した変換で後続を止めないよう、順番待ちの鎖には結果を問わず完了だけをつなぐ。
    conversionQueue = run.then(
        /** 成功した変換の結果は鎖に残さない。 */
        () => undefined,
        /** 失敗は呼出元へ返すため、鎖では握りつぶす。 */
        () => undefined);
    return run;
}

/**
 * 保持している変換用のコンテキストをすべて閉じる。拡張機能の終了時に呼ぶ。変換中のものは失敗として終わる。
 * 次の変換はdraw.ioの起動からやり直す。
 */
export async function closeDrawioConverters(): Promise<void> {
    const session = currentSession;
    currentSession = undefined;
    clearIdleTimer();
    if (session) await closeSession(session);
}

/**
 * draw.ioを読み込んで次の変換を待っている変換用のコンテキスト。
 */
interface ConverterSession {
    /** コンテキストを作ったブラウザー。共有ブラウザーが作り直されたら使わない。 */
    browser: Browser;
    /** Webアプリのルートとdraw.ioの起動条件から作ったキー。異なる条件の変換には使わない。 */
    key: string;
    /** 変換用のコンテキスト。閉じると中のページとdraw.ioも終わる。 */
    context: BrowserContext;
    /** draw.ioのiframeを置いた親ページ。 */
    page: Page;
    /** draw.ioのiframe。取得できない場合は null（descriptor 読込で変換する）。 */
    frame: Frame | null;
    /** 「挿入 > Mermaid」と同じ関数を呼ぶためのEditorUiの記録を仕掛けられたか。 */
    captured: boolean;
    /** Mermaid変換器の既定値の版。 */
    version: string | undefined;
}

/** 次の変換に使う変換用のコンテキスト。無ければ次の変換で作る。 */
let currentSession: ConverterSession | undefined;

/** 変換を1件ずつ順に行うための鎖。最後に受け付けた変換の完了（成否を問わない）で解決する。 */
let conversionQueue: Promise<void> = Promise.resolve();

/** 使われない変換用のコンテキストを閉じるタイマー。 */
let idleTimer: ReturnType<typeof setTimeout> | undefined;

/** 未使用で閉じるタイマーを止める。変換を始めるときと、すべて閉じるときに呼ぶ。 */
function clearIdleTimer(): void {
    if (idleTimer !== undefined) clearTimeout(idleTimer);
    idleTimer = undefined;
}

/**
 * 変換用のコンテキストを閉じる。閉じる途中の失敗（ブラウザーが既に終了しているなど）は無視する。
 * @param session - 閉じるコンテキスト。
 */
async function closeSession(session: ConverterSession): Promise<void> {
    await closeContext(session.context);
}

/** 閉じ始めたコンテキストと、その完了を待つ約束。 */
const closingContexts = new WeakMap<BrowserContext, Promise<void>>();

/**
 * コンテキストを閉じ、閉じ終わるまで待つ。失敗は無視する。
 * Playwright の close() は閉じる途中のコンテキストに対して呼ぶと完了を待たずに戻るため、取消（onAbort）で閉じ始めた
 * コンテキストを後から閉じる側も同じ約束を待ち、閉じ終わる前に「閉じた」と扱わないようにする。
 * @param context - 閉じるコンテキスト。
 */
function closeContext(context: BrowserContext): Promise<void> {
    let closing = closingContexts.get(context);
    if (!closing) {
        closing = context.close().catch(
            /** ブラウザーが既に終了している場合などの失敗は、閉じたものとして扱う。 */
            () => undefined);
        closingContexts.set(context, closing);
    }
    return closing;
}

/**
 * 保持している変換用のコンテキストを1件の変換に使う。条件の合うものが無ければdraw.ioを起動して作る。
 * 失敗・取消のときはコンテキストを閉じて捨て、draw.ioの途中の状態を次の変換へ残さない。
 * 成功したときは残し、DRAWIO_CONVERTER_IDLE_MS 後に閉じるタイマーを掛ける。
 * @param request - 変換の要求。
 * @returns 保存してよいUTF-8のSVG文字列。
 * @throws convertMermaidToDrawioSvg と同じ。
 */
async function convertInSession(request: DrawioMermaidConversionRequest): Promise<string> {
    const { browser, webappRoot, source, options, signal } = request;
    const timeoutMs = request.timeoutMs ?? DRAWIO_CONVERSION_TIMEOUT_MS;
    clearIdleTimer();
    // 順番を待つ間に取り消された場合、abort はもう発火しないため、ここで確かめる。
    signal?.throwIfAborted();
    const key = JSON.stringify([webappRoot, options.ui, options.simpleLabels, options.language, options.config]);
    let session = currentSession;
    if (session && (session.browser !== browser || session.key !== key || !browser.isConnected() || session.page.isClosed())) {
        currentSession = undefined;
        await closeSession(session);
        session = undefined;
    }
    let context: BrowserContext | undefined = session?.context;
    /** 取消時にコンテキストを閉じ、待機中の操作を例外で終わらせる。 */
    const onAbort = (): void => {
        if (context) void closeContext(context);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    let succeeded = false;
    try {
        if (!session) {
            session = await openSession(browser, webappRoot, options, key, timeoutMs,
                /**
                 * 作ったコンテキストを取消の対象にする。作成の途中で取り消された場合はすぐに閉じる。
                 * @param created - 作成したコンテキスト。
                 */
                (created) => {
                    context = created;
                    signal?.throwIfAborted();
                });
        }
        signal?.throwIfAborted();
        const { page, frame, captured, version } = session;
        page.setDefaultTimeout(timeoutMs);
        // Draw.io Integrationが新しい .drawio.svg を開くときと同じく、空の図を読み込んでから挿入する。
        // 使い回すコンテキストでも、ここで前の変換の図を捨てて新しい空の図にする。
        await clearDrawioEvents(page);
        await postToDrawio(page, { action: 'load', xml: '' });
        const blank = await waitForDrawioEvent(page, 'load', timeoutMs);
        if (blank.error) throw new Error(blank.error);
        const inserted: MenuInsertResult = captured && frame
            ? await withTimeout(frame.evaluate(insertMermaidLikeMenu, [source, version ?? null] as const), timeoutMs)
            : { status: 'unavailable' };
        if (inserted.status === 'error') throw new Error(inserted.message);
        if (inserted.status === 'unavailable') {
            // draw.ioの内部関数が見つからない版では、公開の埋め込みプロトコル（descriptor）で変換する。
            // こちらは図を原点へ寄せ（normalize）、挿入時の既定の辺スタイルを足さないため、手動挿入とわずかに異なる。
            // 結果が手動挿入と変わることを後から追えるよう、ログに残す。
            console.warn('[Markdown Easy Visual Editor] draw.io の内部関数が見つからないため、Mermaid を descriptor 読込で変換します（手動挿入と配置・辺のスタイルが異なります）。');
            const descriptor: Record<string, unknown> = { format: 'mermaid', data: source, wrap: true };
            if (version !== undefined) descriptor.version = version;
            await postToDrawio(page, { action: 'load', descriptor });
            const loaded = await waitForDrawioEvent(page, 'load', timeoutMs);
            if (loaded.error) throw new Error(loaded.error);
        }
        await postToDrawio(page, { action: 'export', format: 'xmlsvg', theme: options.svgTheme });
        const exported = await waitForDrawioEvent(page, 'export', timeoutMs);
        if (typeof exported.data !== 'string' || !exported.data.startsWith(SVG_DATA_URI_PREFIX)) {
            throw new Error('draw.io returned an unexpected export result.');
        }
        const svg = Buffer.from(exported.data.slice(SVG_DATA_URI_PREFIX.length), 'base64').toString('utf8');
        // 書き出しの完了と取消が重なった場合は、コンテキストが閉じられているため残さない。
        signal?.throwIfAborted();
        succeeded = true;
        currentSession = session;
        return svg;
    } catch (error) {
        signal?.throwIfAborted();
        throw error;
    } finally {
        signal?.removeEventListener('abort', onAbort);
        if (!succeeded) {
            // 途中で止まったdraw.ioの状態を次の変換へ持ち越さないよう、コンテキストごと捨てる。
            if (session && currentSession === session) currentSession = undefined;
            if (context) await closeContext(context);
        } else {
            idleTimer = setTimeout(
                /** 一定時間使われなかった変換用のコンテキストを閉じる。 */
                () => {
                    idleTimer = undefined;
                    void closeDrawioConverters();
                }, DRAWIO_CONVERTER_IDLE_MS);
            // 待っているだけのタイマーで Extension Host の終了を妨げない。
            idleTimer.unref?.();
        }
    }
}

/**
 * 変換用のコンテキストを作り、draw.ioを読み込んで起動を待つ。空の図の読込と挿入は呼出元が行う。
 * 途中で失敗した場合は作ったコンテキストを閉じてから例外を送出する。
 * @param browser - 共有ブラウザー。
 * @param webappRoot - Webアプリのルートフォルダー。
 * @param options - draw.ioの起動条件と設定。
 * @param key - この起動条件のキー（convertInSession が作る）。
 * @param timeoutMs - draw.ioの起動を待つ上限時間（ミリ秒）。
 * @param onCreated - コンテキストを作った直後に呼ぶ。取消の対象にするためのもので、例外を送出すると作成を中止する。
 * @returns draw.ioの起動を終えた変換用のコンテキスト。
 * @throws draw.ioの起動の失敗・上限時間の超過、ブラウザーの異常、onCreated の例外。
 */
async function openSession(
    browser: Browser,
    webappRoot: string,
    options: DrawioEditorOptions,
    key: string,
    timeoutMs: number,
    onCreated: (context: BrowserContext) => void
): Promise<ConverterSession> {
    const version = await readMermaidDefaultsVersion(webappRoot);
    const context = await browser.newContext({ viewport: { width: 1200, height: 900 } });
    try {
        onCreated(context);
        await context.route('**/*',
            /**
             * 要求を分類し、親ページ・Webアプリのファイル・フォント取得だけを通す。
             * @param route - 横取りした要求。
             */
            (route) => routeConverterRequest(route, webappRoot));
        const page = await context.newPage();
        page.setDefaultTimeout(timeoutMs);
        await page.goto(`${DRAWIO_CONVERTER_ORIGIN}${DRAWIO_CONVERTER_HOST_PATH}`);
        await page.evaluate(
            /**
             * draw.ioへ返す設定を置き、iframeにdraw.ioを読み込ませる。
             * @param arg - 設定とdraw.ioのURL。
             */
            ([config, url]) => {
                const state = (window as unknown as { __mveDrawio: { config: unknown } }).__mveDrawio;
                state.config = config;
                (document.getElementById('drawio') as HTMLIFrameElement).src = url;
            },
            [options.config, buildDrawioEmbedUrl(options, options.language)] as const
        );
        await waitForDrawioEvent(page, 'init', timeoutMs);
        const frame = await (await page.$('#drawio'))?.contentFrame() ?? null;
        // EditorUi は最初の空の図の load 応答を作るときに記録される。以後の変換は同じ EditorUi を使う。
        const captured = frame ? await frame.evaluate(installEditorUiCapture) : false;
        return { browser, key, context, page, frame, captured, version };
    } catch (error) {
        await closeContext(context);
        throw error;
    }
}

/**
 * 親ページが記録したdraw.ioのイベントを捨てる。使い回すコンテキストで、前の変換の後に届いたイベント
 * （自動保存の通知など）を今回の応答と取り違えないようにする。
 * @param page - 親ページ。
 */
async function clearDrawioEvents(page: Page): Promise<void> {
    await page.evaluate(
        /** 記録済みのイベントを空にする。 */
        () => {
            (window as unknown as { __mveDrawio: { events: unknown[] } }).__mveDrawio.events.length = 0;
        });
}

/**
 * draw.ioのiframe内で行った「挿入 > Mermaid」相当の処理の結果。
 * - inserted: 手動挿入と同じ関数で図に挿入した。
 * - error: draw.ioが変換できなかった。message はdraw.ioの理由。
 * - unavailable: 必要な内部関数が見つからない版のdraw.io。呼出元は公開プロトコルで変換し直す。
 */
type MenuInsertResult = { status: 'inserted' } | { status: 'error'; message: string } | { status: 'unavailable' };

/**
 * draw.ioのiframe内で実行し、次に `createLoadMessage` を呼んだEditorUiを `window.__mveDrawioUi` に記録させる。
 * draw.ioはEditorUiをグローバルに公開しないため、空の図の `load` 応答を作る呼出から受け取る。
 * 一度記録したら元の関数へ戻し、応答の内容は変えない。
 * @returns 記録の準備ができたか。EditorUi が無い版では false。
 */
function installEditorUiCapture(): boolean {
    const scope = window as unknown as {
        EditorUi?: { prototype: { createLoadMessage?: (...args: unknown[]) => unknown } };
        __mveDrawioUi?: unknown;
    };
    const proto = scope.EditorUi?.prototype;
    const original = proto?.createLoadMessage;
    if (!proto || typeof original !== 'function') return false;
    proto.createLoadMessage = function captureEditorUi(this: unknown, ...args: unknown[]): unknown {
        scope.__mveDrawioUi = this;
        proto.createLoadMessage = original;
        return original.apply(this, args);
    };
    return true;
}

/**
 * draw.ioのiframe内で実行し、「配置 > 挿入 > Mermaid」のダイアログが「挿入」で行う処理を同じ関数・同じ引数で行う。
 * すなわち、挿入時の既定の版で parseMermaidDiagram し、wrapGroup で編集可能なグループにし、addMermaidTooltip で
 * 代替テキストをツールチップにし、importXml で空の図の空き位置（最小20）へ既定の辺スタイル付きで取り込む。
 * 変換の失敗はdraw.ioのエラー表示を出さずに理由を返す。
 * @param args - Mermaidのソースと、draw.ioが版を返せない場合に使う版（スクリプトから読んだもの）。
 * @returns 挿入の結果。
 */
function insertMermaidLikeMenu(args: readonly [string, string | null]): Promise<MenuInsertResult> {
    const [text, fallbackVersion] = args;
    /** ここで使うdraw.ioの内部関数。版によって無い場合がある。 */
    type Graph = {
        getFreeInsertPoint(): { x: number; y: number };
        getModel(): { beginUpdate(): void; endUpdate(): void };
        setSelectionCells(cells: unknown): void;
    };
    /** 「挿入 > Mermaid」のダイアログが使う EditorUi のメソッド。版によって無い場合があるため、すべて省略可能として扱う。 */
    type Ui = {
        editor?: { graph?: Graph };
        parseMermaidDiagram?: (data: string, config: null, success: (xml: string) => void, error: (e: unknown) => void, unused: null, version: string | null) => void;
        importXml?: (xml: string, dx: number, dy: number, crop: boolean, noErrorHandling: null, addNewPage: null, styles: unknown) => unknown;
        addMermaidTooltip?: (xml: string) => string;
        getConvertedDiagramStyles?: () => unknown;
    };
    const scope = window as unknown as {
        __mveDrawioUi?: Ui;
        EditorUi?: { getInsertMermaidVersion?: () => string | null; getInsertMermaidConfig?: () => unknown };
        mxMermaidToDrawio?: { wrapGroup?: (xml: string, data: string, config: unknown, options: unknown) => string };
    };
    const ui = scope.__mveDrawioUi;
    const statics = scope.EditorUi;
    const graph = ui?.editor?.graph;
    if (!ui || !graph || !statics || typeof ui.parseMermaidDiagram !== 'function' || typeof ui.importXml !== 'function'
        || typeof ui.addMermaidTooltip !== 'function' || typeof ui.getConvertedDiagramStyles !== 'function'
        || typeof statics.getInsertMermaidVersion !== 'function' || typeof statics.getInsertMermaidConfig !== 'function') {
        return Promise.resolve({ status: 'unavailable' });
    }
    /** 失敗の理由をdraw.ioのエラーオブジェクトから取り出す。 */
    const reason = (error: unknown): string =>
        (error as { message?: unknown } | null)?.message ? String((error as { message: unknown }).message) : 'Mermaid conversion failed.';
    return new Promise(
        /**
         * draw.ioの非同期の変換を待ち、成功・失敗のどちらでも必ず一度だけ結果で解決する（拒否はしない）。
         * @param resolve - 挿入の結果で約束を解決する関数。
         */
        (resolve) => {
            const insertPoint = graph.getFreeInsertPoint();
            const version = statics.getInsertMermaidVersion?.() ?? fallbackVersion;
            ui.parseMermaidDiagram?.(text, null,
                /**
                 * 変換に成功したXMLを、ダイアログと同じ手順で編集可能なグループにして空き位置へ取り込む。
                 * @param xml - draw.ioがMermaidから作った図のXML。
                 */
                (xml) => {
                    const converter = scope.mxMermaidToDrawio;
                    if (typeof converter?.wrapGroup !== 'function') {
                        resolve({ status: 'unavailable' });
                        return;
                    }
                    try {
                        const wrapped = converter.wrapGroup(xml, text, statics.getInsertMermaidConfig?.(), version != null ? { version } : null);
                        graph.getModel().beginUpdate();
                        try {
                            const cells = ui.importXml?.(ui.addMermaidTooltip?.(wrapped) ?? wrapped,
                                Math.max(insertPoint.x, 20), Math.max(insertPoint.y, 20), true, null, null, ui.getConvertedDiagramStyles?.());
                            graph.setSelectionCells(cells);
                        } finally {
                            graph.getModel().endUpdate();
                        }
                        resolve({ status: 'inserted' });
                    } catch (error) {
                        resolve({ status: 'error', message: reason(error) });
                    }
                },
                /**
                 * draw.ioが変換できなかった理由を、エラー表示を出さずに返す。
                 * @param error - draw.ioのエラーオブジェクト。
                 */
                (error) => resolve({ status: 'error', message: reason(error) }), null, version);
        });
}

/**
 * 約束が上限時間内に終わらなければ例外にする。終わらなかった処理は呼出元がコンテキストを閉じて止める。
 * @param promise - 待つ処理。
 * @param timeoutMs - 上限時間（ミリ秒）。
 * @returns 処理の結果。
 * @throws 上限時間を過ぎた場合、または処理自体が失敗した場合。
 */
async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
        return await Promise.race([
            promise,
            new Promise<never>(
                /**
                 * 上限時間で拒否する約束を作る。タイマーは finally で必ず解除する。
                 * @param _ - 使わない解決関数。
                 * @param reject - 上限時間の超過で拒否する関数。
                 */
                (_, reject) => {
                    timer = setTimeout(
                        /** 上限時間を過ぎたことを例外で知らせる。 */
                        () => reject(new Error(`draw.io did not finish the Mermaid conversion within ${timeoutMs} ms.`)), timeoutMs);
                })
        ]);
    } finally {
        clearTimeout(timer);
    }
}

/**
 * Mermaid変換器のスクリプトを読み、既定値の版を返す。読めない場合は版を使わない（undefined）。
 * @param webappRoot - Webアプリのルートフォルダー。
 * @returns 版の文字列、または undefined。
 */
async function readMermaidDefaultsVersion(webappRoot: string): Promise<string | undefined> {
    try {
        return parseMermaidDefaultsVersion(await readFile(path.join(webappRoot, ...DRAWIO_MERMAID_SCRIPT), 'utf8'));
    } catch {
        return undefined;
    }
}

/**
 * 横取りした要求に応答する。分類は classifyConverterRequest に従う。
 * Webアプリに無いファイルは404にする（draw.ioは任意のリソースの欠落を許容する）。
 * @param route - 横取りした要求。
 * @param webappRoot - Webアプリのルートフォルダー。
 */
async function routeConverterRequest(route: Route, webappRoot: string): Promise<void> {
    const request = route.request();
    const decision = classifyConverterRequest(request.url(), request.method());
    if (decision === 'host') {
        await route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: CONVERTER_HOST_HTML });
        return;
    }
    if (decision === 'font') {
        await route.continue();
        return;
    }
    if (decision === 'block') {
        await route.abort('blockedbyclient');
        return;
    }
    const file = resolveWebappFile(webappRoot, new URL(request.url()).pathname);
    if (!file) {
        await route.abort('blockedbyclient');
        return;
    }
    try {
        await route.fulfill({ path: file });
    } catch {
        await route.fulfill({ status: 404, body: '' });
    }
}

/**
 * draw.ioのiframeへアクションを送る。
 * @param page - 親ページ。
 * @param message - JSONにして送るアクション。
 */
async function postToDrawio(page: Page, message: Record<string, unknown>): Promise<void> {
    await page.evaluate(
        /**
         * 親ページからiframeへメッセージを送る。
         * @param text - JSON文字列にしたアクション。
         */
        (text) => {
            (document.getElementById('drawio') as HTMLIFrameElement).contentWindow?.postMessage(text, '*');
        },
        JSON.stringify(message)
    );
}

/**
 * draw.ioから指定したイベントが届くまで待ち、最初に届いたものを返す。
 * 受け取ったイベントは記録から取り除き、同じ種別の後続イベントと取り違えないようにする。
 * @param page - 親ページ。
 * @param name - 待つイベント種別。
 * @param timeoutMs - 上限時間（ミリ秒）。
 * @returns 届いたイベント。
 * @throws 上限時間を過ぎた場合、またはページが閉じられた場合。
 */
async function waitForDrawioEvent(page: Page, name: string, timeoutMs: number): Promise<DrawioEvent> {
    const handle = await page.waitForFunction(
        /**
         * 記録済みイベントから指定種別を探し、見つかれば取り除いて返す。
         * @param eventName - 待つイベント種別。
         * @returns 見つかったイベント。なければ undefined（待機を続ける）。
         */
        (eventName) => {
            const events = (window as unknown as { __mveDrawio: { events: { event: string }[] } }).__mveDrawio.events;
            const index = events.findIndex((item) => item.event === eventName);
            return index < 0 ? undefined : events.splice(index, 1)[0];
        },
        name,
        { timeout: timeoutMs, polling: 50 }
    );
    return (await handle.jsonValue()) as DrawioEvent;
}

/**
 * テストから参照するための内部定数。
 */
export const drawioMermaidTestHooks = {
    CONVERTER_HOST_HTML,
    DRAWIO_MERMAID_SCRIPT
} as const;
