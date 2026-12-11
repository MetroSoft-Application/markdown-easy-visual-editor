/**
 * @fileoverview Mermaidをdraw.ioの編集可能な図へ変換するモジュール（src/extension/drawioMermaid.ts）を検証する。
 *
 * 実行境界はtest（Vitest + Node.js）。前半は通信の遮断・Webアプリ外のファイル拒否・既定値の版の読み取り・
 * draw.ioの起動URLといった安全性と互換性の不変条件を、ブラウザーなしで確認する。
 * 後半は `npm run pdf:install-browser` で導入したChromiumと、Draw.io Integration拡張機能（hediet.vscode-drawio）が
 * 利用者のVS Codeに入っている環境だけで、実際のdraw.ioで変換する。どちらかが無い環境では省略する。
 */
import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { inflateRawSync } from 'node:zlib';
import { chromium, type Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    DRAWIO_CONVERTER_HOST_PATH,
    DRAWIO_CONVERTER_ORIGIN,
    buildDrawioEmbedUrl,
    classifyConverterRequest,
    closeDrawioConverters,
    convertMermaidToDrawioSvg,
    parseMermaidDefaultsVersion,
    resolveDrawioWebappRoot,
    resolveWebappFile
} from '../src/extension/drawioMermaid';
import { findChromium } from './chromium';

describe('draw.io converter safety and compatibility', () => {
    /** 仮想オリジン以外への通信は、Google FontsへのGETを除いてすべて遮断する（図の内容を外部へ送らない）。 */
    it('allows only the virtual origin and font downloads', () => {
        expect(classifyConverterRequest(`${DRAWIO_CONVERTER_ORIGIN}${DRAWIO_CONVERTER_HOST_PATH}`, 'GET')).toBe('host');
        expect(classifyConverterRequest(`${DRAWIO_CONVERTER_ORIGIN}/js/app.min.js`, 'GET')).toBe('webapp');
        expect(classifyConverterRequest('https://fonts.googleapis.com/css?family=Recursive', 'GET')).toBe('font');
        expect(classifyConverterRequest('https://fonts.gstatic.com/s/recursive/a.woff2', 'get')).toBe('font');
        expect(classifyConverterRequest('https://fonts.googleapis.com/css', 'POST')).toBe('block');
        expect(classifyConverterRequest('https://app.diagrams.net/', 'GET')).toBe('block');
        expect(classifyConverterRequest('https://fonts.googleapis.com.example.com/', 'GET')).toBe('block');
        expect(classifyConverterRequest('http://127.0.0.1:8080/', 'GET')).toBe('block');
        expect(classifyConverterRequest('not a url', 'GET')).toBe('block');
    });

    /** Webアプリの外を指すパス（..、エンコードされた区切り、NUL、不正なエスケープ）は配信しない。 */
    it('serves files only inside the webapp folder', () => {
        const root = path.resolve('/drawio/webapp');
        expect(resolveWebappFile(root, '/index.html')).toBe(path.join(root, 'index.html'));
        expect(resolveWebappFile(root, '/js/mermaid/drawio-mermaid.min.js'))
            .toBe(path.join(root, 'js', 'mermaid', 'drawio-mermaid.min.js'));
        expect(resolveWebappFile(root, '/../secret.txt')).toBeUndefined();
        expect(resolveWebappFile(root, '/js/%2e%2e/%2e%2e/secret.txt')).toBeUndefined();
        expect(resolveWebappFile(root, '/%2e%2e%5csecret.txt')).toBeUndefined();
        expect(resolveWebappFile(root, '/index.html%00.js')).toBeUndefined();
        expect(resolveWebappFile(root, '/%E0%A4%A')).toBeUndefined();
        expect(resolveWebappFile(root, '/')).toBeUndefined();
    });

    /** 「挿入 > Mermaid」と同じ版で変換するため、変換器の既定値の版を読む。旧いdraw.ioのように無ければ省略する。 */
    it('reads the defaults version of the Mermaid converter', () => {
        expect(parseMermaidDefaultsVersion('a.DEFAULTS_VERSION="12",b=1')).toBe('12');
        expect(parseMermaidDefaultsVersion("x.DEFAULTS_VERSION = '13';")).toBe('13');
        expect(parseMermaidDefaultsVersion('no version here')).toBeUndefined();
    });

    /** Draw.io Integrationのdraw.ioエディターと同じURLパラメータで起動する。 */
    it('starts draw.io with the same embed parameters as Draw.io Integration', () => {
        const url = new URL(buildDrawioEmbedUrl({ ui: 'sketch', simpleLabels: true }, 'en'));
        expect(url.origin).toBe(DRAWIO_CONVERTER_ORIGIN);
        expect(url.pathname).toBe('/index.html');
        expect(Object.fromEntries(url.searchParams)).toEqual({
            embed: '1', ui: 'sketch', proto: 'json', configure: '1', dark: '0',
            noSaveBtn: '0', noExitBtn: '1', simpleLabels: 'true', lang: 'en'
        });
    });

    /** 同梱draw.ioの場所はDraw.io Integrationのフォルダー構成に合わせる。 */
    it('resolves the bundled webapp folder', () => {
        expect(resolveDrawioWebappRoot('/ext/hediet.vscode-drawio-1.0.0'))
            .toBe(path.join('/ext/hediet.vscode-drawio-1.0.0', 'drawio', 'src', 'main', 'webapp'));
    });
});

/**
 * 利用者のVS CodeにあるDraw.io Integrationの同梱draw.ioを探す。最も新しい名前のフォルダーを使う。
 * @returns Webアプリのルート。見つからなければ undefined。
 */
function findInstalledDrawioWebapp(): string | undefined {
    const extensions = path.join(os.homedir(), '.vscode', 'extensions');
    if (!existsSync(extensions)) return undefined;
    const candidates = readdirSync(extensions)
        .filter((name) => name.startsWith('hediet.vscode-drawio-'))
        .sort()
        .reverse()
        .map((name) => resolveDrawioWebappRoot(path.join(extensions, name)))
        .filter((root) => existsSync(path.join(root, 'index.html')));
    return candidates[0];
}

/**
 * .drawio.svg の content 属性から、draw.ioの編集モデル（mxGraphModel のXML）を取り出す。
 * draw.ioは図をdeflate＋base64＋URIエンコードで圧縮して保存する場合があるため、その場合は展開する。
 * @param svg - 変換結果のSVG。
 * @returns 編集モデルのXML。
 */
function readDrawioModel(svg: string): string {
    const content = /\scontent="([^"]*)"/.exec(svg)?.[1] ?? '';
    const xml = content
        .replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
        .replace(/&#10;/g, '\n').replace(/&amp;/g, '&');
    const diagram = /<diagram[^>]*>([\s\S]*?)<\/diagram>/.exec(xml)?.[1]?.trim() ?? '';
    if (diagram.startsWith('<')) return diagram;
    return decodeURIComponent(inflateRawSync(Buffer.from(diagram, 'base64')).toString('utf8'));
}

/** `npm run pdf:install-browser` で導入したChromium。 */
const executablePath = findChromium();
/** 利用者のVS CodeにあるDraw.io Integrationの同梱draw.io。 */
const webappRoot = findInstalledDrawioWebapp();
/** Chromiumと同梱draw.ioの両方がある場合だけ実際の変換を検証する。 */
const withDrawio = executablePath && webappRoot ? describe : describe.skip;

withDrawio('conversion with the bundled draw.io', () => {
    /** テスト全体で共有するheadless Chromium。 */
    let browser: Browser;

    beforeAll(
        /** 実際の変換で使うChromiumを1回だけ起動する。 */
        async () => {
            browser = await chromium.launch({ executablePath, headless: true });
        });

    afterAll(
        /** 保持している変換用のコンテキストを閉じてから、起動したChromiumを閉じる。 */
        async () => {
            await closeDrawioConverters();
            await browser?.close();
        });

    /** 編集可能なグループに元のMermaidと「挿入 > Mermaid」と同じ既定値の版が保持され、ノードが図形になる。 */
    it('creates an editable group that keeps the Mermaid source and the defaults version', async () => {
        const source = 'flowchart TD\n  A[Start] --> B{Check}\n  B -->|Yes| C[Done]';
        const svg = await convertMermaidToDrawioSvg({
            browser,
            webappRoot: webappRoot as string,
            source,
            options: { ui: 'kennedy', simpleLabels: false, config: {}, svgTheme: 'light', language: 'en' }
        });
        const version = parseMermaidDefaultsVersion(
            await readFile(path.join(webappRoot as string, 'js', 'mermaid', 'drawio-mermaid.min.js'), 'utf8'));
        const model = readDrawioModel(svg);
        const mermaidData = /mermaidData="([^"]*)"/.exec(model)?.[1] ?? '';
        const data = JSON.parse(mermaidData.replace(/&quot;/g, '"').replace(/&#10;/g, '\n')
            .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&'));

        expect(svg.startsWith('<svg')).toBe(true);
        expect(data.data).toBe(source);
        expect(data.version).toBe(version);
        expect(model).toContain('label="Start"');
        expect(model).toContain('mermaidId="n:A"');
        expect(model.match(/edge="1"/g)?.length).toBeGreaterThanOrEqual(2);
    }, 120_000);

    /**
     * 手動の「挿入 > Mermaid」と同じ取り込み方になっている（descriptor読込の代替経路に落ちていない）。
     * 手動挿入は空き位置（最小20）へ取り込み、既定の辺スタイル（rounded=0 など）を辺に足すため、
     * 図形が原点に寄った（グループ余白10だけの）位置にあったり、辺に rounded が無かったりすれば代替経路である。
     */
    it('inserts the diagram the same way as Insert > Mermaid', async () => {
        const source = 'journey\n  title Day\n  section Work\n    Write: 5: Me\n    Review: 3: Me';
        const svg = await convertMermaidToDrawioSvg({
            browser,
            webappRoot: webappRoot as string,
            source,
            options: { ui: 'kennedy', simpleLabels: false, config: {}, svgTheme: 'light', language: 'en' }
        });
        const model = readDrawioModel(svg);
        const edgeStyles = [...model.matchAll(/<mxCell[^>]*edge="1"[^>]*style="([^"]*)"/g)].map((match) => match[1]);
        const xs = [...model.matchAll(/<mxGeometry[^>]*\sx="([^"]*)"[^>]*as="geometry"/g)].map((match) => Number(match[1]));

        expect(edgeStyles.length).toBeGreaterThan(0);
        for (const style of edgeStyles) expect(style).toMatch(/(^|;)rounded=/);
        expect(Math.min(...xs)).toBeGreaterThanOrEqual(20);
    }, 120_000);

    /**
     * Draw.io Integrationの既定の configure（空の既定スタイルなど）と表示言語で変換できる。
     * 言語は新しい図のページ名に表れるため、手動挿入と同じ言語で起動していることをページ名で確かめる。
     * 編集モデルが圧縮されるかどうかは同拡張機能の保存（xmlsvg 書き出し）と同じ規則に従うため、ここでは問わない。
     */
    it('converts with the Draw.io Integration configure settings and display language', async () => {
        const svg = await convertMermaidToDrawioSvg({
            browser,
            webappRoot: webappRoot as string,
            source: 'flowchart TD\n  A --> B',
            options: {
                ui: 'kennedy',
                simpleLabels: false,
                config: {
                    compressXml: false, defaultLibraries: 'general', colorNames: {}, customColorSchemes: [], customFonts: [],
                    defaultEdgeStyle: {}, defaultVertexStyle: {}, presetColors: [], simpleLabels: false, styles: [], zoomFactor: 1.2
                },
                svgTheme: 'light',
                language: 'ja'
            }
        });
        const content = (/\scontent="([^"]*)"/.exec(svg)?.[1] ?? '').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"').replace(/&amp;/g, '&');
        const pageName = /<diagram[^>]*\sname="([^"]*)"/.exec(content)?.[1];

        expect(readDrawioModel(svg)).toContain('mermaidData=');
        expect(pageName).toBeDefined();
        expect(pageName).not.toBe('Page-1');
    }, 120_000);

    /** draw.ioが変換できない入力は例外になり、呼出元はファイルを作らない。 */
    it('rejects input that draw.io cannot convert', async () => {
        await expect(convertMermaidToDrawioSvg({
            browser,
            webappRoot: webappRoot as string,
            source: 'this is not a mermaid diagram',
            options: { ui: 'kennedy', simpleLabels: false, config: {}, svgTheme: 'light', language: 'en' }
        })).rejects.toThrow();
    }, 120_000);

    /** 取消された要求は変換を始めずに例外になる。 */
    it('does not start when the request is already cancelled', async () => {
        const controller = new AbortController();
        controller.abort();
        await expect(convertMermaidToDrawioSvg({
            browser,
            webappRoot: webappRoot as string,
            source: 'flowchart TD\n  A --> B',
            options: { ui: 'kennedy', simpleLabels: false, config: {}, svgTheme: 'light', language: 'en' },
            signal: controller.signal
        })).rejects.toThrow();
    });

    /** 使い回しの検証で使う既定の起動条件。 */
    const reuseOptions = { ui: 'kennedy', simpleLabels: false, config: {}, svgTheme: 'light', language: 'en' } as const;

    /**
     * 図形ID（draw.ioが乱数で振る）を出現順の番号に置き換え、mxGraphModel の dx/dy を除いた編集モデル。
     * 同じソースを変換した結果どうしは、これが完全に一致する。
     * @param svg - 変換結果のSVG。
     * @returns 比較用の編集モデル。
     */
    function comparableModel(svg: string): string {
        const xml = readDrawioModel(svg);
        const ids = new Map<string, string>();
        for (const match of xml.matchAll(/\sid="([^"]*)"/g)) if (!ids.has(match[1])) ids.set(match[1], `#${ids.size}`);
        return xml
            .replace(/\s(id|parent|source|target)="([^"]*)"/g, (all, key: string, value: string) => ids.has(value) ? ` ${key}="${ids.get(value)}"` : all)
            .replace(/<mxGraphModel([^>]*)>/, (_all, attrs: string) => `<mxGraphModel${attrs.replace(/\s(dx|dy)="[^"]*"/g, '')}>`);
    }

    /**
     * draw.ioを使い回しても、前の変換の図が次の変換に残らない（毎回空の図から作る）。
     * 最初に変換した図と、別の図を挟んでもう一度変換した図の編集モデルが一致し、変換用のコンテキストは1つだけである。
     */
    it('reuses draw.io without carrying the previous diagram into the next conversion', async () => {
        await closeDrawioConverters();
        const first = 'flowchart LR\n  A[One] --> B[Two]';
        const other = 'sequenceDiagram\n  Alice->>Bob: Hi\n  Bob-->>Alice: Hello';
        const initial = await convertMermaidToDrawioSvg({ browser, webappRoot: webappRoot as string, source: first, options: reuseOptions });
        const between = await convertMermaidToDrawioSvg({ browser, webappRoot: webappRoot as string, source: other, options: reuseOptions });
        const again = await convertMermaidToDrawioSvg({ browser, webappRoot: webappRoot as string, source: first, options: reuseOptions });

        expect(comparableModel(again)).toBe(comparableModel(initial));
        expect(readDrawioModel(again)).not.toContain('Alice');
        expect(readDrawioModel(between)).not.toContain('One');
        expect(browser.contexts()).toHaveLength(1);
    }, 120_000);

    /** 同時に受け付けた変換も1件ずつ順に行い、それぞれが自分のソースの図になる。 */
    it('converts concurrent requests one at a time with their own sources', async () => {
        const sources = ['flowchart TD\n  P1 --> Q1', 'flowchart TD\n  P2 --> Q2', 'flowchart TD\n  P3 --> Q3'];
        const results = await Promise.all(sources.map((source) =>
            convertMermaidToDrawioSvg({ browser, webappRoot: webappRoot as string, source, options: reuseOptions })));

        results.forEach((svg, index) => {
            const model = readDrawioModel(svg);
            expect(model).toContain(`mermaidId="n:P${index + 1}"`);
            for (const other of [1, 2, 3].filter((n) => n !== index + 1)) expect(model).not.toContain(`mermaidId="n:P${other}"`);
        });
        expect(browser.contexts()).toHaveLength(1);
    }, 120_000);

    /** 変換の失敗と途中の取消の後でも、次の変換は成功し、途中の状態のコンテキストは残らない。 */
    it('recovers after a failed or cancelled conversion', async () => {
        await expect(convertMermaidToDrawioSvg({
            browser, webappRoot: webappRoot as string, source: 'this is not a mermaid diagram', options: reuseOptions
        })).rejects.toThrow();
        expect(browser.contexts()).toHaveLength(0);

        const controller = new AbortController();
        const cancelled = convertMermaidToDrawioSvg({
            browser, webappRoot: webappRoot as string, source: 'flowchart TD\n  X --> Y', options: reuseOptions, signal: controller.signal
        });
        setTimeout(() => controller.abort(), 200);
        await expect(cancelled).rejects.toThrow();
        expect(browser.contexts()).toHaveLength(0);

        const svg = await convertMermaidToDrawioSvg({
            browser, webappRoot: webappRoot as string, source: 'flowchart TD\n  R --> S', options: reuseOptions
        });
        expect(readDrawioModel(svg)).toContain('mermaidId="n:R"');
    }, 120_000);

    /** 起動条件（表示言語など）が変わると、古いコンテキストを閉じて新しい条件でdraw.ioを起動し直す。閉じる関数で何も残らない。 */
    it('restarts draw.io when the options change and closes it on request', async () => {
        await convertMermaidToDrawioSvg({ browser, webappRoot: webappRoot as string, source: 'flowchart TD\n  A --> B', options: reuseOptions });
        const svg = await convertMermaidToDrawioSvg({
            browser, webappRoot: webappRoot as string, source: 'flowchart TD\n  A --> B', options: { ...reuseOptions, language: 'ja' }
        });
        const content = (/\scontent="([^"]*)"/.exec(svg)?.[1] ?? '').replace(/&quot;/g, '"');

        expect(/<diagram[^>]*\sname="([^"]*)"/.exec(content)?.[1]).not.toBe('Page-1');
        expect(browser.contexts()).toHaveLength(1);
        await closeDrawioConverters();
        expect(browser.contexts()).toHaveLength(0);
    }, 120_000);
});
