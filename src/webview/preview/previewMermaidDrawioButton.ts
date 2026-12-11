/**
 * @fileoverview プレビューのMermaid図に重ねる「draw.ioに変換」ボタンの表示設定を、Webview全体で共有する。
 *
 * 実行境界はWebview。Extension Hostの `init` / `settingsChanged` に含まれる
 * `previewMermaidDrawioButtonVisible` を受け取り、`<html data-mve-mermaid-drawio-button>` に反映する。
 * ボタン自体の表示・非表示はこの属性を参照するCSS（styles.css）が行い、本文や描画結果は変更しない。
 * リボンの切り替えボタンからの変更はHostへ送り、グローバル設定として保存させる（文書や窓をまたいで共有される）。
 * 旧Hostで値が届かない場合は表示とする。
 */
import type { HostToWebviewMessage } from '../../shared/protocol';
import { sharedVsCodeApi } from '../runtime/vscodeApi';

/**
 * 現在の表示設定。Hostの設定が届くまでは既定値の表示とする。
 */
let visible = true;
/**
 * 表示設定の変更を受け取る購読者（リボンの押下状態など）。
 */
const listeners = new Set<(value: boolean) => void>();

/**
 * 「draw.ioに変換」ボタンを表示する設定かを返す。
 * @returns 表示する場合はtrue。
 */
export function getPreviewMermaidDrawioButtonVisible(): boolean {
    return visible;
}

/**
 * 「draw.ioに変換」ボタンの表示を切り替え、Hostへ保存を依頼する。
 * Hostの保存完了を待たずに画面へ反映し、保存後に届く `settingsChanged` で同じ値に確定する。
 * @param next ボタンを表示する場合はtrue。
 */
export function setPreviewMermaidDrawioButtonVisible(next: boolean): void {
    applyPreviewMermaidDrawioButtonVisibility(next);
    sharedVsCodeApi.postMessage({ type: 'setPreviewMermaidDrawioButtonVisible', visible: next });
}

/**
 * 表示設定を購読する。登録時に現在値で一度呼び、以後は値が変わったときだけ呼ぶ。
 * @param listener 現在と以後の表示設定を受け取るコールバック。
 * @returns 購読を解除する関数。
 */
export function subscribePreviewMermaidDrawioButtonVisible(listener: (value: boolean) => void): () => void {
    listeners.add(listener);
    listener(visible);
    /**
     * この購読者を通知対象から外す。
     */
    return () => listeners.delete(listener);
}

/**
 * Hostからの設定の受信を始め、既定値（表示）を画面へ反映する。
 * Appのマウント前に呼び、最初の `init` の設定を取りこぼさないようにする。Webviewの寿命の間、解除しない。
 */
export function installPreviewMermaidDrawioButton(): void {
    window.addEventListener('message', handleHostSettings);
    applyPreviewMermaidDrawioButtonVisibility(true);
}

/**
 * Extension Hostの設定メッセージから表示設定を取り出して反映する。設定以外のメッセージは無視する。
 * @param event windowへ送られたHostメッセージ。
 */
function handleHostSettings(event: MessageEvent): void {
    const message = event.data as HostToWebviewMessage | undefined;
    if (!message || (message.type !== 'init' && message.type !== 'settingsChanged')) return;
    applyPreviewMermaidDrawioButtonVisibility(message.settings.previewMermaidDrawioButtonVisible !== false);
}

/**
 * 表示設定をDOMの属性へ反映し、値が変わった場合だけ購読者へ通知する。
 * @param next ボタンを表示する場合はtrue。
 */
function applyPreviewMermaidDrawioButtonVisibility(next: boolean): void {
    const changed = visible !== next;
    visible = next;
    document.documentElement.dataset.mveMermaidDrawioButton = next ? 'visible' : 'hidden';
    if (changed) {
        for (const listener of listeners) listener(next);
    }
}
