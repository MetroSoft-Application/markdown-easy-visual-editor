/**
 * @fileoverview draw.io SVGをdraw.io拡張機能（hediet.vscode-drawio）の編集画面で開き、同拡張機能の設定を読み出す。
 *
 * 実行境界はExtension Host。プレビュー内のリンクから解決済みのURIだけを受け取り、
 * パスの解決やワークスペース境界の判定は呼出元の既存リンク処理に任せる。
 * 拡張機能が見つからない場合も利用者の操作を無反応にせず、既定のエディターで開いて導入方法を案内する。
 * Mermaidのdraw.io変換（drawioMermaid.ts）では、同拡張機能のエディターと同じ起動条件・設定をここで作る。
 */
import * as vscode from 'vscode';
import type { Messages } from '../shared/messages';
import type { DrawioEditorOptions } from './drawioMermaid';

/** draw.io拡張機能のID。拡張機能の有無を判定し、未導入時の検索語にも使う。 */
export const DRAWIO_EXTENSION_ID = 'hediet.vscode-drawio';

/**
 * draw.io拡張機能が `*.drawio.svg` と `*.dio.svg` に登録しているカスタムエディターのviewType。
 * 拡張機能 1.x の package.json の customEditors 定義に合わせる。
 */
export const DRAWIO_SVG_EDITOR_VIEW_TYPE = 'hediet.vscode-drawio-text';

/** draw.io拡張機能の設定の名前空間。 */
const DRAWIO_SETTINGS_SECTION = 'hediet.vscode-drawio';

/**
 * draw.io拡張機能の `theme` 設定のうち、draw.ioのURLパラメータ `ui` へそのまま渡せる値。
 * `auto` など一覧にない値は同拡張機能の既定値 kennedy にする。UIテーマは変換結果に影響しない。
 */
const DRAWIO_UI_THEMES: ReadonlySet<string> = new Set(['fusion', 'kennedy', 'min', 'simple', 'sketch']);

/**
 * draw.io拡張機能がdraw.ioの `configure` に個別の設定から渡す項目（同拡張機能の SETTING_CONFIG_KEYS と同じ）。
 * 値は同拡張機能の既定値を含めて VS Code の設定から読む。未定義の項目は渡さない。
 */
const DRAWIO_CONFIG_SETTING_KEYS = [
    'colorNames',
    'customColorSchemes',
    'customFonts',
    'defaultEdgeStyle',
    'defaultVertexStyle',
    'globalVars',
    'presetColors',
    'showConnectHandle',
    'showLinkIcons',
    'showTooltipIcons',
    'simpleLabels',
    'styles',
    'zoomFactor'
] as const;

/**
 * 設定が未定義のときにdraw.io拡張機能が代わりに渡す値（同拡張機能の serializerWithDefault の既定値）。
 * draw.ioは `defaultEdgeStyle` などを受け取るとその値で既定値を置き換えるため（空のオブジェクトでも置き換わる）、
 * 省略すると同拡張機能で挿入した図と辺のスタイルが変わる。ここにない項目（globalVars など）は未定義なら渡さない。
 */
const DRAWIO_CONFIG_SETTING_DEFAULTS: Readonly<Record<string, unknown>> = {
    colorNames: {},
    customColorSchemes: [],
    customFonts: [],
    defaultEdgeStyle: {},
    defaultVertexStyle: {},
    presetColors: [],
    simpleLabels: false,
    styles: [],
    zoomFactor: 1.2
};

/**
 * draw.io拡張機能が真のときだけ渡す（偽なら省く）表示用の項目。
 */
const DRAWIO_CONFIG_TRUTHY_ONLY_KEYS: ReadonlySet<string> = new Set(['showConnectHandle', 'showLinkIcons', 'showTooltipIcons']);

/**
 * draw.io拡張機能が自分で決めるため、自由形式の `config` 設定から上書きさせない項目（同拡張機能の RESERVED_CONFIG_KEYS と同じ）。
 * `compressXml` もここに含まれるため、利用者の設定でこの値は変わらず、同拡張機能と同じになる。
 * なお、SVGに埋め込む図のデータは、この値にかかわらず draw.io の書き出し（xmlsvg）で圧縮される（同拡張機能の保存も同じ）。
 */
const DRAWIO_RESERVED_CONFIG_KEYS: ReadonlySet<string> = new Set([
    'compact', 'compressXml', 'configurationEditor', 'defaultLibraries', 'libraries',
    'noAutoFocus', 'passThroughKeys', 'passiveScroll', 'settingsName', 'suppressNewWindows'
]);

/** オブジェクトの原型を書き換え得るため、設定のキーとして使わない名前。 */
const UNSAFE_CONFIG_KEYS: ReadonlySet<string> = new Set(['__proto__', 'constructor', 'prototype']);

/**
 * draw.io SVGを編集用エディターで開く。
 * 拡張機能がある場合は `vscode.openWith` で明示的にdraw.ioエディターを指定し、
 * 利用者のエディター関連付けが別の既定値でも編集画面を開く。
 * 拡張機能がない場合は `vscode.open` で既定のエディターを開き、導入案内を非同期に表示する。
 * 案内の応答は待たないため、通知を閉じなくても呼出元の処理は完了する。
 * @param uri - 開くdraw.io SVGのURI。
 * @param messages - 案内に使う現在の表示言語の文言。
 * @throws エディターを開くコマンドが失敗した場合はその例外。
 */
export async function openDrawioSvgEditor(uri: vscode.Uri, messages: Messages): Promise<void> {
    if (vscode.extensions.getExtension(DRAWIO_EXTENSION_ID)) {
        await vscode.commands.executeCommand('vscode.openWith', uri, DRAWIO_SVG_EDITOR_VIEW_TYPE);
        return;
    }
    showDrawioExtensionMissing(messages);
    await vscode.commands.executeCommand('vscode.open', uri);
}

/**
 * draw.io拡張機能の導入案内を表示する。応答は待たず、通知を閉じなくても呼出元の処理は続く。
 * 案内の「拡張機能を表示」が押された場合だけ、拡張機能ビューでdraw.io拡張機能を検索する。
 * @param messages - 案内に使う現在の表示言語の文言。
 */
export function showDrawioExtensionMissing(messages: Messages): void {
    void vscode.window.showInformationMessage(
        messages.host.drawioExtensionMissing,
        messages.host.drawioShowExtension
    ).then(
        /**
         * 案内のボタンが押された場合だけ拡張機能ビューでdraw.io拡張機能を検索する。
         * @param choice - 押されたボタンの文言。通知を閉じた場合はundefined。
         */
        (choice) => {
            if (choice === messages.host.drawioShowExtension) {
                void vscode.commands.executeCommand('workbench.extensions.search', DRAWIO_EXTENSION_ID);
            }
        },
        /** 通知の表示失敗は図を開く操作に影響しないため無視する。 */
        () => undefined
    );
}

/**
 * draw.io拡張機能の設定から、同拡張機能のdraw.ioエディターと同じ起動条件と `configure` の設定を作る。
 * 設定は文書のURIをスコープにして読み、フォルダーごとの設定も反映する。
 * 同拡張機能と同じく、`compressXml: false` と `defaultLibraries: 'general'` を固定で入れ、
 * 個別の設定（未定義なら同拡張機能の既定値）を入れたうえで、自由形式の `hediet.vscode-drawio.config` を重ねる。重ねるときは予約された項目と、
 * 個別の設定として明示された項目を上書きしない。図形ライブラリ（libraries）はサイドバーの表示だけに使われ、
 * 変換結果に影響しないため渡さない。型の合わない値は既定値に戻し、不正な設定で変換を止めない。
 * @param scope - 設定を読むスコープ（変換元の文書）。
 * @returns UIテーマ、simpleLabels、configure用の設定、SVG書き出しのテーマ、draw.ioの表示言語（ページ名などに表れる）。
 */
export function readDrawioEditorOptions(scope: vscode.Uri): DrawioEditorOptions {
    const settings = vscode.workspace.getConfiguration(DRAWIO_SETTINGS_SECTION, scope);
    const theme = settings.get<unknown>('theme');
    const svgAppearance = settings.get<unknown>('svgAppearance');
    const config: Record<string, unknown> = { compressXml: false, defaultLibraries: 'general' };
    const explicitSettings = new Set<string>();
    for (const key of DRAWIO_CONFIG_SETTING_KEYS) {
        const read = settings.get<unknown>(key);
        const value = read === undefined || read === null ? DRAWIO_CONFIG_SETTING_DEFAULTS[key] : read;
        if (value !== undefined && (!DRAWIO_CONFIG_TRUTHY_ONLY_KEYS.has(key) || value)) config[key] = value;
        const inspected = settings.inspect<unknown>(key);
        if (inspected && (inspected.globalValue !== undefined || inspected.workspaceValue !== undefined
            || inspected.workspaceFolderValue !== undefined)) {
            explicitSettings.add(key);
        }
    }
    const freeForm = settings.get<unknown>('config');
    if (freeForm && typeof freeForm === 'object' && !Array.isArray(freeForm)) {
        for (const [key, value] of Object.entries(freeForm as Record<string, unknown>)) {
            if (UNSAFE_CONFIG_KEYS.has(key) || DRAWIO_RESERVED_CONFIG_KEYS.has(key) || explicitSettings.has(key)) continue;
            config[key] = value;
        }
    }
    return {
        ui: typeof theme === 'string' && DRAWIO_UI_THEMES.has(theme) ? theme : 'kennedy',
        simpleLabels: settings.get<unknown>('simpleLabels') === true,
        config,
        svgTheme: svgAppearance === 'dark' || svgAppearance === 'auto' ? svgAppearance : 'light',
        // Draw.io Integrationと同じ規則: zh-tw だけは地域まで、それ以外は言語の部分だけを使う。
        language: vscode.env.language.toLowerCase() === 'zh-tw' ? 'zh-tw' : vscode.env.language.split('-')[0].toLowerCase()
    };
}
