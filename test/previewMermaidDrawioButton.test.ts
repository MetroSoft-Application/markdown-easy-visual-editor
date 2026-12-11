/**
 * @fileoverview Webviewの「draw.ioに変換」ボタンの表示設定（previewMermaidDrawioButton.ts）を検証する。
 *
 * 守る仕様: Hostの設定（init / settingsChanged）をhtml要素の属性へ反映し、CSSでボタンを隠せること。
 * 旧Hostで値が届かない場合は表示すること。リボンからの切り替えはすぐ画面へ反映し、Hostへ保存を依頼すること。
 * 購読者（リボンの押下状態）へは値が変わったときだけ通知すること。DOMを持たないテスト環境のため、
 * window と document は必要な部分だけを差し替える。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/webview/runtime/vscodeApi', () => ({
    sharedVsCodeApi: {
        postMessage: vi.fn()
    }
}));

import { sharedVsCodeApi } from '../src/webview/runtime/vscodeApi';
import {
    getPreviewMermaidDrawioButtonVisible,
    installPreviewMermaidDrawioButton,
    setPreviewMermaidDrawioButtonVisible,
    subscribePreviewMermaidDrawioButtonVisible
} from '../src/webview/preview/previewMermaidDrawioButton';

/** windowへ登録されたmessageリスナー。Hostからのメッセージを模擬して送るために保持する。 */
let messageListener: ((event: { data: unknown }) => void) | undefined;
/** html要素のdataset。表示設定の属性を確認する。 */
let dataset: Record<string, string>;

/**
 * Hostからのメッセージを、installで登録されたリスナーへ送る。
 * @param data - Hostが送るメッセージ。
 */
function sendFromHost(data: unknown): void {
    messageListener?.({ data });
}

describe('Mermaid draw.io button visibility in the Webview', () => {
    /** 各テストの前に window と document を差し替え、既定の表示状態から始める。 */
    beforeEach(() => {
        dataset = {};
        messageListener = undefined;
        vi.stubGlobal('window', {
            addEventListener: (type: string, listener: (event: { data: unknown }) => void) => {
                if (type === 'message') messageListener = listener;
            }
        });
        vi.stubGlobal('document', { documentElement: { dataset } });
        vi.mocked(sharedVsCodeApi.postMessage).mockReset();
        installPreviewMermaidDrawioButton();
    });

    /** 差し替えた window と document を元に戻す。 */
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    /** 設定が届く前と、値を含まない旧Hostの設定では表示する。 */
    it('is visible by default and when an older host omits the value', () => {
        expect(getPreviewMermaidDrawioButtonVisible()).toBe(true);
        expect(dataset.mveMermaidDrawioButton).toBe('visible');
        sendFromHost({ type: 'init', settings: {} });
        expect(dataset.mveMermaidDrawioButton).toBe('visible');
    });

    /** Hostの設定（init / settingsChanged）で隠し、再び表示できる。それ以外のメッセージは無視する。 */
    it('follows the host settings and ignores other messages', () => {
        sendFromHost({ type: 'init', settings: { previewMermaidDrawioButtonVisible: false } });
        expect(getPreviewMermaidDrawioButtonVisible()).toBe(false);
        expect(dataset.mveMermaidDrawioButton).toBe('hidden');
        sendFromHost({ type: 'documentChanged', settings: { previewMermaidDrawioButtonVisible: true } });
        expect(dataset.mveMermaidDrawioButton).toBe('hidden');
        sendFromHost({ type: 'settingsChanged', settings: { previewMermaidDrawioButtonVisible: true } });
        expect(dataset.mveMermaidDrawioButton).toBe('visible');
    });

    /** リボンからの切り替えはすぐ反映し、Hostへ保存を依頼する。 */
    it('applies the ribbon toggle at once and asks the host to save it', () => {
        setPreviewMermaidDrawioButtonVisible(false);
        expect(dataset.mveMermaidDrawioButton).toBe('hidden');
        expect(sharedVsCodeApi.postMessage).toHaveBeenCalledWith({ type: 'setPreviewMermaidDrawioButtonVisible', visible: false });
    });

    /** 購読者は登録時に現在値を受け取り、以後は値が変わったときだけ通知され、解除後は通知されない。 */
    it('notifies subscribers only when the value changes', () => {
        const listener = vi.fn();
        const unsubscribe = subscribePreviewMermaidDrawioButtonVisible(listener);
        expect(listener).toHaveBeenLastCalledWith(true);
        sendFromHost({ type: 'settingsChanged', settings: { previewMermaidDrawioButtonVisible: true } });
        expect(listener).toHaveBeenCalledTimes(1);
        sendFromHost({ type: 'settingsChanged', settings: { previewMermaidDrawioButtonVisible: false } });
        expect(listener).toHaveBeenLastCalledWith(false);
        unsubscribe();
        sendFromHost({ type: 'settingsChanged', settings: { previewMermaidDrawioButtonVisible: true } });
        expect(listener).toHaveBeenCalledTimes(2);
    });
});
