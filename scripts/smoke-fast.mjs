/**
 * @fileoverview ビルド済みWebviewをChromiumで起動し、主要UI、編集応答、描画Workerの基本経路を短時間で確認する。
 */
import { chromium } from 'playwright-core';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { startWebviewAssetServer } from './webview-test-server.mjs';

/**
 * 指定した名前のファイルを検証用ディレクトリから再帰的に探す。
 * @param root - 再帰検索を始めるビルド出力ディレクトリ。
 * @param name - 大文字・小文字を区別せず照合するファイル名。
 * @returns 見つかったファイルのパス。配下にない場合はundefined。
 */
async function findFile(root, name) {
  for (const entry of await readdir(root, { withFileTypes: true })) {
    const candidate = path.join(root, entry.name);
    if (entry.isFile() && entry.name.toLowerCase() === name.toLowerCase()) return candidate;
    if (entry.isDirectory()) {
      const nested = await findFile(candidate, name);
      if (nested) return nested;
    }
  }
}

/**
 * プレビューのdraw.io SVG画像が拡大表示ではなくdraw.io編集リンクとして動くことを検証する。
 * リンクなしの旧形式とリンク付きの新形式はどちらもHostへopenResourceを送り、拡大ダイアログを開かない。
 * 通常のSVG画像は従来どおり拡大ダイアログを開くことも確認し、既存の拡大操作の退行を検出する。
 * 相対画像は検証サーバーに実体がないため、小さなSVGを返すルートで応答する。
 * 404のまま残すと読込エラーが非同期に届き、除外処理の後に記録されてスモーク全体が不定期に失敗する。
 * 版番号付きの再読込や遅れて始まる読込にも応答するよう、ルートはページを閉じるまで残す。
 * 画像のクリックは要素のclickでReactのクリック処理を直接起動する。
 * @param page - 分割表示のWebviewを開いているPlaywrightページ。
 * @throws 送信されたメッセージや拡大ダイアログの表示が期待と異なる場合。
 */
async function runDrawioClickSmoke(page) {
  await page.route('**/images/**',
  /**
   * 検証用の相対画像へ20px四方のSVGを返す。
   * @param route - 横取りした画像リクエスト。
   */
  (route) => route.fulfill({
    status: 200,
    contentType: 'image/svg+xml',
    body: '<svg xmlns="http://www.w3.org/2000/svg" width="20" height="20"><rect width="20" height="20" fill="#999"/></svg>',
  }));
  const source = [
    '# draw.io click smoke',
    '',
    '![draw.io](images/old%20diagram.drawio.svg)',
    '',
    '[![draw.io](images/資料%201/new.drawio.svg)](images/資料%201/new.drawio.svg)',
    '',
    '![plain](images/plain.svg)',
    '',
  ].join('\n');
  await page.evaluate(
  /**
   * Host側の本文を差し替え、外部変更としてWebviewへ通知する。
   * @param text - draw.io画像と通常画像を含むMarkdown本文。
   */
  (text) => {
    const previousText = window.__mveHostText;
    const baseVersion = window.__mveHostVersion;
    window.__mveHostText = text;
    window.__mvePhysicalText = text.replace(/\n/g, '\r\n');
    window.__mveHostVersion += 1;
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'externalChanges',
        baseVersion,
        version: window.__mveHostVersion,
        changes: [{ rangeOffset: 0, rangeLength: previousText.length, text }]
      }
    }));
  }, source);
  await page.waitForFunction(
  /**
   * 差し替えた本文がプレビューへ描画され、3つの画像がそろうまで待機する。
   * @param length - プレビューのdata-document-lengthと照合する期待本文長。
   */
  (length) => Number(
    document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-document-length'),
  ) === length && document.querySelectorAll('.split-preview img[data-original-src]').length === 3, source.length);

  /**
   * 指定画像をクリックし、その間にHostへ送られたopenResourceのhrefと拡大ダイアログの有無を返す。
   * @param originalSource - クリックする画像のdata-original-src。
   * @returns 送信されたhref一覧と、クリック後に拡大ダイアログが表示されたか。
   */
  const clickImage = (originalSource) => page.evaluate(
  /**
   * ブラウザー内で画像をクリックし、送信メッセージとダイアログ表示を読み取る。
   * @param value - クリックする画像のdata-original-src。
   * @returns openResourceのhref一覧と拡大ダイアログの有無。
   */
  (value) => {
    const before = window.__mveMessages.length;
    const image = [...document.querySelectorAll('.split-preview img[data-original-src]')]
      .find((element) => element.getAttribute('data-original-src') === value);
    if (!image) return { missing: true, hrefs: [], dialog: false };
    image.click();
    return {
      missing: false,
      cursor: getComputedStyle(image).cursor,
      hrefs: window.__mveMessages.slice(before)
        .filter((message) => message.type === 'openResource')
        .map((message) => message.href),
      dialog: document.querySelector('.image-preview-dialog') !== null,
    };
  }, originalSource);

  const legacy = await clickImage('images/old%20diagram.drawio.svg');
  if (legacy.missing || legacy.dialog || legacy.cursor !== 'pointer'
    || JSON.stringify(legacy.hrefs) !== JSON.stringify(['images/old%20diagram.drawio.svg'])) {
    throw new Error(`unlinked draw.io image did not open the draw.io editor: ${JSON.stringify(legacy)}`);
  }
  const linked = await clickImage('images/資料%201/new.drawio.svg');
  if (linked.missing || linked.dialog || linked.cursor !== 'pointer'
    || JSON.stringify(linked.hrefs) !== JSON.stringify(['images/資料%201/new.drawio.svg'])) {
    throw new Error(`linked draw.io image did not open the draw.io editor: ${JSON.stringify(linked)}`);
  }
  const plain = await clickImage('images/plain.svg');
  if (plain.missing || plain.hrefs.length || plain.cursor !== 'zoom-in') {
    throw new Error(`plain image click changed unexpectedly: ${JSON.stringify(plain)}`);
  }
  await page.locator('.image-preview-dialog').waitFor();
  // 拡大ダイアログは固定の上限幅を持たず、Webview（エディター領域）から四方8pxを除いた大きさに広がる。
  const dialogSize = await page.evaluate(
  /**
   * 拡大ダイアログの外寸とWebviewの大きさを読み取る。
   * @returns ダイアログとWebviewの幅・高さ。
   */
  () => {
    const rect = document.querySelector('.image-preview-dialog').getBoundingClientRect();
    return { width: rect.width, height: rect.height, viewWidth: window.innerWidth, viewHeight: window.innerHeight };
  });
  if (Math.abs(dialogSize.width - (dialogSize.viewWidth - 16)) > 1
    || Math.abs(dialogSize.height - (dialogSize.viewHeight - 16)) > 1) {
    throw new Error(`image preview dialog does not fill the editor area: ${JSON.stringify(dialogSize)}`);
  }
  await page.keyboard.press('Escape');
  await page.locator('.image-preview-dialog').waitFor({ state: 'detached' });

  // draw.io保存の通知を受けたら、該当画像だけを版番号付きURLで読み直し、本文と元参照は変えないことを確認する。
  await page.evaluate(
  /**
   * HostのlocalResourceChanged通知を模擬する。
   */
  () => {
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'localResourceChanged',
        resource: new URL('images/old%20diagram.drawio.svg', document.baseURI).href,
      },
    }));
  });
  // 固定時間ではなく、対象画像のsrcが版番号付きへ変わるまで待つ。変わらなければタイムアウトで失敗する。
  await page.waitForFunction(
  /**
   * 通知対象の画像のsrcに版番号が付くまで待機する。
   */
  () => /mve-v=/.test(
    document.querySelector('.split-preview img[data-original-src="images/old%20diagram.drawio.svg"]')?.getAttribute('src') ?? '',
  ), undefined, { timeout: 5000 });
  const refreshed = await page.evaluate(
  /**
   * 各画像のsrcと元参照、本文を読み取る。
   * @param text - 通知前のMarkdown本文。
   * @returns 版番号付きになった画像、元参照、本文の変化有無。
   */
  (text) => {
    const images = [...document.querySelectorAll('.split-preview img[data-original-src]')];
    return {
      sources: images.map((image) => image.getAttribute('src')),
      originals: images.map((image) => image.getAttribute('data-original-src')),
      textUnchanged: window.__mveHostText === text,
    };
  }, source);
  if (!/old%20diagram\.drawio\.svg\?mve-v=1$/.test(refreshed.sources[0] ?? '')
    || /mve-v=/.test(refreshed.sources[1] ?? '') || /mve-v=/.test(refreshed.sources[2] ?? '')
    || refreshed.originals[0] !== 'images/old%20diagram.drawio.svg' || !refreshed.textUnchanged) {
    throw new Error(`draw.io save did not refresh only the changed preview image: ${JSON.stringify(refreshed)}`);
  }
}

/**
 * プレビューのMermaid図の「draw.ioに変換」ボタンを検証する。
 * 図にポインターを重ねるとボタンが表示され、押すとHostへ変換要求（ソースと画像保存先）が送られ、応答待ちの間は無効になる。
 * 失敗の応答では本文を変えずにボタンを戻し、成功の応答ではコードブロックだけを図へのリンク付き画像へ1件の編集で置き換える。
 * Mermaidの描画はHostの役割のため、このスモークでは描画要求に小さなSVGを返す。
 * @param page - 分割表示のWebviewを開いているPlaywrightページ。
 */
async function runMermaidDrawioSmoke(page) {
  const diagram = 'flowchart TD\n  A --> B';
  const source = ['# Mermaid to draw.io smoke', '', '```mermaid', diagram, '```', '', 'after', ''].join('\n');
  await page.evaluate(
  /**
   * Host側の本文を差し替えて外部変更として通知し、以後のMermaid描画要求に小さなSVGで応答する。
   * @param text - Mermaidのコードブロックを含むMarkdown本文。
   */
  (text) => {
    const previousText = window.__mveHostText;
    const baseVersion = window.__mveHostVersion;
    window.__mveHostText = text;
    window.__mvePhysicalText = text.replace(/\n/g, '\r\n');
    window.__mveHostVersion += 1;
    window.__mveMermaidAnswered = new Set();
    window.__mveMermaidResponder = window.setInterval(
    /** 未応答のMermaid描画要求へ描画結果を返す。 */
    () => {
      for (const message of window.__mveMessages) {
        if (message.type !== 'renderMermaid' || window.__mveMermaidAnswered.has(message.requestId)) continue;
        window.__mveMermaidAnswered.add(message.requestId);
        window.dispatchEvent(new MessageEvent('message', {
          data: {
            type: 'mermaidRendered',
            requestId: message.requestId,
            svg: '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="80" viewBox="0 0 200 80"><rect width="200" height="80" fill="#ddd"/></svg>',
            interactions: [],
            ariaLabel: 'diagram',
          },
        }));
      }
    }, 20);
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'externalChanges',
        baseVersion,
        version: window.__mveHostVersion,
        changes: [{ rangeOffset: 0, rangeLength: previousText.length, text }]
      }
    }));
  }, source);
  try {
    const button = page.locator('.split-preview .diagram-block.mermaid > button[data-mermaid-drawio]');
    await button.waitFor({ state: 'attached' });
    await page.locator('.split-preview .diagram-block.mermaid').hover();
    // 表示は短いフェードで切り替わるため、不透明度が1になるまで待つ（表示されなければタイムアウトで失敗する）。
    await page.waitForFunction(
    /** ホバー中の図のボタンが完全に表示されるまで待つ。 */
    () => getComputedStyle(
      document.querySelector('.split-preview .diagram-block.mermaid > button[data-mermaid-drawio]'),
    ).opacity === '1');
    const idle = await button.evaluate(
    /**
     * ボタンの表示状態とラベルを読み取る。
     * @param element - 「draw.ioに変換」ボタン。
     * @returns 不透明度、ラベル、ツールチップ、無効状態。
     */
    (element) => ({
      opacity: getComputedStyle(element).opacity,
      text: element.textContent,
      title: element.title,
      disabled: element.disabled,
    }));
    if (idle.opacity !== '1' || idle.text !== 'draw.ioに変換' || !idle.title || idle.disabled) {
      throw new Error(`Mermaid draw.io button is not shown on hover: ${JSON.stringify(idle)}`);
    }

    // リボン「表示 > プレビュー」の切り替えで、変換ボタンを隠してHostへ保存を依頼し、もう一度押すと元に戻ること。
    await page.getByRole('tab', { name: '表示', exact: true }).click();
    const toggle = page.getByRole('button', { name: 'draw.io変換ボタン', exact: true });
    const toggleMessagesBefore = await page.evaluate(
    /** 切り替え前に記録済みのメッセージ数を返す。 */
    () => window.__mveMessages.length);
    await toggle.click();
    await page.locator('.split-preview .diagram-block.mermaid').hover();
    const hidden = await button.evaluate(
    /**
     * 非表示に切り替えた後のボタンの表示とhtml要素の属性を読み取る。
     * @param element - 「draw.ioに変換」ボタン。
     * @returns display と html要素の属性値。
     */
    (element) => ({
      display: getComputedStyle(element).display,
      state: document.documentElement.dataset.mveMermaidDrawioButton,
    }));
    const saved = await page.evaluate(
    /**
     * 切り替え後にHostへ送られた保存要求を返す。
     * @param from - 切り替え前のメッセージ数。
     * @returns 保存要求。送られていなければundefined。
     */
    (from) => window.__mveMessages.slice(from).find((message) => message.type === 'setPreviewMermaidDrawioButtonVisible'),
    toggleMessagesBefore);
    if (hidden.display !== 'none' || hidden.state !== 'hidden' || saved?.visible !== false
      || await toggle.getAttribute('aria-pressed') !== 'false') {
      throw new Error(`ribbon toggle did not hide the Mermaid draw.io button: ${JSON.stringify({ hidden, saved })}`);
    }
    await toggle.click();
    await page.locator('.split-preview .diagram-block.mermaid').hover();
    const shownAgain = await button.evaluate(
    /**
     * 表示に戻した後のボタンの display を読み取る。
     * @param element - 「draw.ioに変換」ボタン。
     * @returns display の値。
     */
    (element) => getComputedStyle(element).display);
    if (shownAgain === 'none' || await toggle.getAttribute('aria-pressed') !== 'true') {
      throw new Error(`ribbon toggle did not show the Mermaid draw.io button again: ${shownAgain}`);
    }
    await page.getByRole('tab', { name: 'ホーム', exact: true }).click();

    /**
     * ボタンを押し、送られた変換要求を返す。
     * @returns 送信された convertMermaidToDrawio 要求。
     */
    const clickAndReadRequest = async () => {
      const start = await page.evaluate(
      /** クリック前に記録済みのメッセージ数を返す。 */
      () => window.__mveMessages.length);
      await button.click();
      const requests = await page.evaluate(
      /**
       * 押下後に送られた変換要求を読み取る。
       * @param from - 押下前のメッセージ数。
       * @returns 変換要求の一覧。
       */
      (from) => window.__mveMessages.slice(from).filter((message) => message.type === 'convertMermaidToDrawio'), start);
      // 画像保存先は先行のスモークが設定を変えるため値は固定せず、現在の設定が渡ることだけを確かめる。
      if (requests.length !== 1 || requests[0].source !== diagram
        || typeof requests[0].imageDirectory !== 'string' || !requests[0].imageDirectory) {
        throw new Error(`Mermaid draw.io button did not send one conversion request: ${JSON.stringify(requests)}`);
      }
      await page.waitForFunction(
      /** 応答待ちの間はボタンが無効になり、処理中のラベルに変わるまで待つ。 */
      () => {
        const element = document.querySelector('.split-preview .diagram-block.mermaid > button[data-mermaid-drawio]');
        return element?.disabled === true && element.getAttribute('aria-busy') === 'true' && element.textContent === 'draw.ioに変換中...';
      });
      return requests[0];
    };

    // 失敗の応答: 本文は変わらず、ボタンは再び押せる状態に戻る。
    const failed = await clickAndReadRequest();
    await page.evaluate(
    /**
     * Hostの失敗応答を模擬する。
     * @param requestId - 変換要求のID。
     */
    (requestId) => window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'operationFailed', requestId, message: 'Unsupported diagram type' },
    })), failed.requestId);
    await page.waitForFunction(
    /** 失敗後にボタンが通常の状態へ戻るまで待つ。 */
    () => {
      const element = document.querySelector('.split-preview .diagram-block.mermaid > button[data-mermaid-drawio]');
      return element?.disabled === false && element.textContent === 'draw.ioに変換';
    });
    if (await page.evaluate(
    /** 失敗の応答の後のHost側の本文を返す。 */
    () => window.__mveHostText) !== source) {
      throw new Error('a failed Mermaid draw.io conversion changed the document');
    }

    // 成功の応答: コードブロックだけが図へのリンク付き画像へ置き換わり、前後の本文と改行は保たれる。
    await page.locator('.split-preview .diagram-block.mermaid').hover();
    const converted = await clickAndReadRequest();
    const path = 'assets/smoke/diagram-20261211-102030.drawio.svg';
    await page.evaluate(
    /**
     * Hostの成功応答を模擬する。
     * @param arg - 変換要求のIDと保存した図の参照。
     */
    ({ requestId, path: savedPath }) => window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'mermaidDrawioConverted', requestId, path: savedPath },
    })), { requestId: converted.requestId, path });
    const expected = ['# Mermaid to draw.io smoke', '', `[![draw.io](${path})](${path})`, '', 'after', ''].join('\n');
    await page.waitForFunction(
    /**
     * Host側の本文が期待どおりに置き換わるまで待つ。
     * @param text - 置き換え後の本文。
     */
    (text) => window.__mveHostText === text, expected);
  } finally {
    await page.evaluate(
    /** Mermaid描画要求への応答を止める。 */
    () => window.clearInterval(window.__mveMermaidResponder));
  }
}

/**
 * 幅指定のない画像が、読込前の仮幅320pxではなく実寸（表示可能幅が上限）で表示されることを検証する。
 * 枠の作成時点で未ロードの状態を確実に再現するため、画像の応答を「2枚とも枠が作られるまで」保留する。
 * 固定時間の遅延では、入力中や表示領域判定で枠の作成が遅れたときに先に読込が終わり、修正前の不具合を見逃す。
 * @param page - 分割表示のWebviewを開いているPlaywrightページ。
 * @throws 画像の枠幅が実寸または表示可能幅と一致しない場合。
 */
async function runUnsizedImageWidthSmoke(page) {
  /** 保留後に返すSVG。320pxより小さい画像と、表示可能幅より大きい画像を用意する。 */
  const svgs = {
    'delayed-small.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="40"><rect width="200" height="40" fill="#e66"/></svg>',
    'delayed-large.svg': '<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="40"><rect width="1600" height="40" fill="#6a6"/></svg>',
  };
  /** 枠の作成を確認した時点で解決し、保留中の画像応答を一斉に返させる。 */
  let releaseImages;
  const imagesReleased = new Promise((resolve) => { releaseImages = resolve; });
  /**
   * 検証用SVGの応答を、枠の作成を確認するまで保留してから返す。
   * @param route - 横取りした画像リクエスト。
   */
  const delayedImage = async (route) => {
    const name = new URL(route.request().url()).pathname.split('/').pop();
    await imagesReleased;
    await route.fulfill({ status: 200, contentType: 'image/svg+xml', body: svgs[name] ?? '' });
  };
  await page.route('**/width-smoke/delayed-*.svg', delayedImage);
  try {
    const source = '# Unsized image width\n\n![small](width-smoke/delayed-small.svg)\n\n![large](width-smoke/delayed-large.svg)\n';
    await page.evaluate(
    /**
     * Host側の本文を差し替え、外部変更としてWebviewへ通知する。
     * @param text - 幅指定のない画像だけを含むMarkdown本文。
     */
    (text) => {
      const previousText = window.__mveHostText;
      const baseVersion = window.__mveHostVersion;
      window.__mveHostText = text;
      window.__mvePhysicalText = text.replace(/\n/g, '\r\n');
      window.__mveHostVersion += 1;
      window.dispatchEvent(new MessageEvent('message', {
        data: {
          type: 'externalChanges',
          baseVersion,
          version: window.__mveHostVersion,
          changes: [{ rangeOffset: 0, rangeLength: previousText.length, text }]
        }
      }));
    }, source);
    await page.waitForFunction(
    /**
     * 2枚の画像が未ロードのまま枠に入るまで待機する（応答は保留中なので読込は終わらない）。
     */
    () => {
      const images = [...document.querySelectorAll('.split-preview img[data-original-src]')];
      return images.length === 2 && images.every((image) => image.naturalWidth === 0
        && image.closest('.mve-image-frame'));
    });
    releaseImages();
    await page.waitForFunction(
    /**
     * 保留を解いた2枚の画像の読込が終わるまで待機する。
     */
    () => [...document.querySelectorAll('.split-preview img[data-original-src]')]
      .every((image) => image.complete && image.naturalWidth > 0));
    // load処理による枠幅の決め直しが描画へ反映されるまで1フレーム待つ。
    await page.evaluate(
    /**
     * 次の描画フレームまで待ち、load処理で決め直した枠幅を読み取れる状態にする。
     * @returns 次のフレームで解決するPromise。
     */
    () => new Promise((resolve) => requestAnimationFrame(() => resolve(undefined))));
    const widths = await page.evaluate(
    /**
     * 各画像の枠幅と、プレビューが画像に許す最大幅を読み取る。
     * 最大幅はWebviewのgetAvailableImageWidthと同じく、内寸から左右余白とスクロールバーを除いた値。
     * @returns 枠幅の一覧と最大幅。
     */
    () => {
      const root = document.querySelector('.split-preview .rendered-markdown');
      const styles = getComputedStyle(root);
      const padding = parseFloat(styles.paddingLeft || '0') + parseFloat(styles.paddingRight || '0');
      return {
        frames: [...document.querySelectorAll('.split-preview .mve-image-frame')]
          .map((frame) => Math.round(parseFloat(frame.style.width))),
        available: Math.max(120, Math.floor(root.clientWidth - padding - (root.offsetWidth - root.clientWidth))),
      };
    });
    const [small, large] = widths.frames;
    // 小さい画像は実寸、大きい画像は表示可能幅ちょうど。どちらも仮幅320pxが残っていれば一致しない。
    if (small !== 200 || large !== widths.available || widths.available === 320) {
      throw new Error(`unsized images kept the provisional width instead of their natural size: ${JSON.stringify(widths)}`);
    }
  } finally {
    // 途中で失敗しても保留中の応答を残さない。
    releaseImages();
    await page.unroute('**/width-smoke/delayed-*.svg', delayedImage);
  }
}

/**
 * 挿入タブの分割ボタン（コードブロック・Mermaid・絵文字。RibbonSplitMenuButton.tsx）の操作を検証する。
 * 回帰リスク: 一覧から選んだ後にソースエディターのフォーカスとカーソルが失われ、続けて入力できなくなる（実際に起きた不具合）。
 * Tab で一覧を閉じたときにフォーカスがリボンの外（body）へ外れる。一覧の開閉・キー操作・外のクリックで閉じること・画面内への配置が崩れる。
 * Mermaid の一覧が公式サイトの 31 種類（ZenUML を除く）でなくなる。本体が最後に選んだものを挿入しなくなる。
 * 本文はHostへの外部変更として差し替え、各操作の結果はHost側の本文（window.__mveHostText）で確かめる。
 * @param page - 分割表示のWebviewを開いているPlaywrightページ（表示言語は日本語）。
 * @throws 一覧の状態、挿入結果、フォーカスの位置が期待と異なる場合。
 */
async function runRibbonSplitButtonSmoke(page) {
  const source = '# Split\n\nend\n';
  await page.evaluate(
  /**
   * Host側の本文を差し替え、外部変更としてWebviewへ通知する。
   * @param text - 検証の開始時の本文。
   */
  (text) => {
    const previousText = window.__mveHostText;
    const baseVersion = window.__mveHostVersion;
    window.__mveHostText = text;
    window.__mvePhysicalText = text.replace(/\n/g, '\r\n');
    window.__mveHostVersion += 1;
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'externalChanges', baseVersion, version: window.__mveHostVersion, changes: [{ rangeOffset: 0, rangeLength: previousText.length, text }] }
    }));
  }, source);
  await page.locator('.split-editor .cm-line', { hasText: 'end' }).first().click();
  await page.keyboard.press('Control+End');
  await page.getByRole('tab', { name: '挿入', exact: true }).click();
  const mermaidCaret = page.getByRole('button', { name: 'Mermaid の図の種類を選ぶ' });
  const popup = page.locator('.ribbon-popup');
  /**
   * Host側の本文に、指定の文字列が指定の回数以上含まれるまで待つ。
   * @param text - 探す文字列。
   * @param count - 必要な回数。
   */
  const waitHost = (text, count = 1) => page.waitForFunction(
  /**
   * @param args - 探す文字列と回数。
   * @returns Host本文に必要な回数だけ含まれるか。
   */
  (args) => window.__mveHostText.split(args.text).length - 1 >= args.count, { text, count });
  /**
   * フォーカスがソースエディターにあるかを読む。
   * @returns ソースエディターにあれば true。
   */
  const focusInEditor = () => page.evaluate(
  /** @returns ソースエディターにフォーカスがあるか。 */
  () => Boolean(document.activeElement?.closest('.source-editor')));

  // 1. マウスで開く：31 項目、本体に入るもの（フローチャート）に ✓、aria-expanded が true、画面内に収まる。
  await mermaidCaret.click();
  await popup.waitFor();
  const opened = await page.evaluate(
  /** @returns 一覧の項目数、✓ の項目、aria-expanded、一覧の位置と画面の大きさ。 */
  () => {
    const menu = document.querySelector('.ribbon-popup');
    const rect = menu.getBoundingClientRect();
    return {
      count: menu.querySelectorAll('[role=menuitemradio]').length,
      checked: menu.querySelector('[aria-checked=true]')?.textContent,
      expanded: document.querySelector('[aria-label="Mermaid の図の種類を選ぶ"]').getAttribute('aria-expanded'),
      inside: rect.left >= 0 && rect.top >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight
    };
  });
  if (opened.count !== 31 || opened.checked !== 'フローチャート' || opened.expanded !== 'true' || !opened.inside) {
    throw new Error(`split button popup state unexpected: ${JSON.stringify(opened)}`);
  }

  // 2. マウスで「クラス図」を選ぶ → 挿入され、一覧が閉じ、ソースエディターで続けて入力できる（フォーカスを奪わない）。
  await popup.getByRole('menuitemradio', { name: 'クラス図', exact: true }).click();
  const pickedAt = await page.evaluate(
  /** @returns 一覧で選んだ直後のページの時刻（ミリ秒）。手順 3 の重複抑止の判定に使う。 */
  () => performance.now());
  await waitHost('classDiagram');
  if (await popup.count() !== 0) throw new Error('split button popup did not close after picking');
  if (!(await focusInEditor())) throw new Error('split button pick did not return focus to the source editor');
  await page.keyboard.type('Z1');
  await waitHost('Z1');

  // 3. 本体は最後に選んだもの（クラス図）を挿入する。同じ挿入が 250ms 以内に届くと 1 回にまとめる仕組みがあるため、
  //    固定の待ちではなく、一覧で選んでから 300ms 経ったことをページの時刻で確かめてから押す。
  await page.waitForFunction(
  /**
   * @param since - 一覧で選んだ直後のページの時刻。
   * @returns 300ms 経ったか。
   */
  (since) => performance.now() - since >= 300, pickedAt);
  await page.locator('.ribbon-split-main', { hasText: 'クラス図' }).click();
  await waitHost('classDiagram', 2);

  // 4. Esc で閉じると、一覧を開く前の場所（ソースエディター）へフォーカスが戻る。
  await mermaidCaret.click();
  await popup.waitFor();
  await page.keyboard.press('Escape');
  await popup.waitFor({ state: 'detached' });
  if (!(await focusInEditor())) throw new Error('Escape did not return focus to where it was before opening');

  // 5. キーボード：「▾」で ↓ を押すと ✓ の項目（クラス図）へフォーカスし、↓・Enter で次の種類（状態遷移図）を挿入する。
  await mermaidCaret.focus();
  await page.keyboard.press('ArrowDown');
  await popup.waitFor();
  const focusedLabel = await page.evaluate(
  /** @returns フォーカスしている項目の表示名。 */
  () => document.activeElement?.textContent);
  if (focusedLabel !== 'クラス図') throw new Error(`ArrowDown focused ${focusedLabel}`);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await waitHost('stateDiagram-v2');

  // 6. Tab で閉じると、フォーカスはリボンの中の次の部品へ移り、body やリボンの外へ外れない。
  await mermaidCaret.focus();
  await page.keyboard.press('ArrowDown');
  await popup.waitFor();
  await page.keyboard.press('Tab');
  await popup.waitFor({ state: 'detached' });
  const afterTab = await page.evaluate(
  /** @returns Tab 後のフォーカスがリボンの中にあるか、とその表示名。 */
  () => ({ inRibbon: document.activeElement?.closest('.ribbon') !== null, text: document.activeElement?.textContent?.trim() }));
  if (!afterTab.inRibbon || afterTab.text !== '数式') throw new Error(`Tab moved focus unexpectedly: ${JSON.stringify(afterTab)}`);

  // 7. 一覧の外をクリックすると閉じる。フォーカスを受け取らないリボンの余白（グループ名）を押した場合は、
  //    フォーカスが body に落ちたままにならず、一覧を開く前の場所（ソースエディター）へ戻る。
  await page.locator('.split-editor .cm-line').last().click();
  await mermaidCaret.click();
  await popup.waitFor();
  await page.locator('.ribbon-group-label').first().click();
  await popup.waitFor({ state: 'detached' });
  await page.waitForFunction(
  /** @returns ソースエディターにフォーカスが戻ったか。 */
  () => Boolean(document.activeElement?.closest('.source-editor')));
  await mermaidCaret.click();
  await popup.waitFor();
  await page.locator('.split-preview').click({ position: { x: 20, y: 20 } });
  await popup.waitFor({ state: 'detached' });

  // 8. コードブロック：頭文字「p」で Python へ移り、Enter で Python のコードブロックにする。本体の下が Python になる。
  await page.locator('.split-editor .cm-line').last().click();
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Enter');
  await page.getByRole('button', { name: 'コードブロックの言語を選ぶ' }).click();
  await popup.waitFor();
  await page.keyboard.press('p');
  await page.keyboard.press('Enter');
  await waitHost('```python');
  const codeCurrent = await page.locator('.ribbon-split-main small').first().textContent();
  if (codeCurrent !== 'Python') throw new Error(`code block main shows ${codeCurrent}`);

  // 9. 絵文字の格子：↓（2 行目）と → 5 回で 12 番目（U+2705）へ移り、Enter で挿入する。
  await page.locator('.split-editor .cm-line').last().click();
  await page.keyboard.press('Control+End');
  await page.getByRole('button', { name: '絵文字を選ぶ' }).focus();
  await page.keyboard.press('ArrowDown');
  await popup.waitFor();
  await page.keyboard.press('Home');
  await page.keyboard.press('ArrowDown');
  for (let step = 0; step < 5; step += 1) await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Enter');
  await waitHost('\u{2705}');
}

/**
 * 本文エディターのリンクについて、ツールチップの表示、Ctrl+クリックでのopenResource送信、
 * 修飾キーなしのクリックで何も送らないことを、実際のマウス操作で検証する。
 * 検証用のChromiumはWindows以外でも動くため、修飾キーは実行環境に合わせる（macOSはMeta）。
 * @param page - 分割表示のWebviewを開いているPlaywrightページ。
 * @throws ツールチップ、送信メッセージが期待と異なる場合。
 */
async function runEditorLinkSmoke(page) {
  const source = '# Editor links\n\nopen [the guide](guide.md#intro "MVE workspace-root link") now\n\njump [down](#target) plain words here\n\n## Target\n\nbody\n';
  await page.evaluate(
  /**
   * Host側の本文を差し替え、外部変更としてWebviewへ通知する。
   * @param text - リンクを含むMarkdown本文。
   */
  (text) => {
    const previousText = window.__mveHostText;
    const baseVersion = window.__mveHostVersion;
    window.__mveHostText = text;
    window.__mvePhysicalText = text.replace(/\n/g, '\r\n');
    window.__mveHostVersion += 1;
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'externalChanges',
        baseVersion,
        version: window.__mveHostVersion,
        changes: [{ rangeOffset: 0, rangeLength: previousText.length, text }]
      }
    }));
  }, source);
  const linkText = page.locator('.split-editor .cm-line', { hasText: 'the guide' }).first();
  await linkText.waitFor();
  const point = await linkText.evaluate(
  /**
   * 行の中のリンク文字列の「guide」（リンク先の guide.md ではない方）の中央座標を求める。
   * CodeMirrorは角括弧とリンク文字列を、空白の可視化が有効なら空白も別々の要素に描画するため、
   * 「guide」を含みリンク先ではない最初のテキストで探す。
   * @param line - リンクを含む行要素。
   * @returns 画面座標。
   */
  (line) => {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.textContent.indexOf('guide');
      if (index < 0 || node.textContent.startsWith('guide.md', index)) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + 'guide'.length);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    return null;
  });
  if (!point) throw new Error('editor link text was not rendered');
  const modifier = process.platform === 'darwin' ? 'Meta' : 'Control';
  /** 直近に送られたopenResourceメッセージだけを読み取る。 */
  const openMessages = () => page.evaluate(
  /**
   * テストHostに記録されたopenResourceメッセージを返す。
   * @returns openResourceメッセージの一覧。
   */
  () => window.__mveMessages.filter((message) => message.type === 'openResource'));
  const before = (await openMessages()).length;

  await page.mouse.move(point.x - 3, point.y);
  await page.mouse.move(point.x, point.y, { steps: 2 });
  await page.locator('.cm-mve-link-tooltip').waitFor();
  const tooltip = await page.locator('.cm-mve-link-tooltip').innerText();
  if (!tooltip.includes('guide.md#intro')) throw new Error(`editor link tooltip is missing the target: ${tooltip}`);

  await page.mouse.click(point.x, point.y);
  if ((await openMessages()).length !== before) throw new Error('a plain click on an editor link opened it');

  await page.keyboard.down(modifier);
  await page.mouse.click(point.x, point.y);
  await page.keyboard.up(modifier);
  const opened = (await openMessages()).slice(before);
  if (opened.length !== 1 || opened[0].href !== 'guide.md#intro' || opened[0].workspaceRooted !== true) {
    throw new Error(`modifier click did not open the editor link once: ${JSON.stringify(opened)}`);
  }

  // 修飾キー付きのダブルクリックでも、リンクは1回だけ開く（外部URLや別タブを二重に開かない）。
  await page.keyboard.down(modifier);
  await page.mouse.dblclick(point.x, point.y);
  await page.keyboard.up(modifier);
  if ((await openMessages()).length !== before + 2) {
    throw new Error(`modifier double click opened the link more than once: ${JSON.stringify((await openMessages()).slice(before))}`);
  }

  /**
   * 指定行の中で、指定文字列の中央の画面座標を求める。
   * @param lineText - 行を特定する文字列。
   * @param word - 座標を求める文字列（その行で最初に現れるもの）。
   * @returns 画面座標。
   */
  const pointOf = (lineText, word) => page.locator('.split-editor .cm-line', { hasText: lineText }).first().evaluate(
  /**
   * 行のテキストノードから文字列を探し、中央の座標を返す。
   * @param line - 対象の行要素。
   * @param target - 探す文字列。
   * @returns 画面座標。見つからなければnull。
   */
  (line, target) => {
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const index = node.textContent.indexOf(target);
      if (index < 0) continue;
      const range = document.createRange();
      range.setStart(node, index);
      range.setEnd(node, index + target.length);
      const rect = range.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }
    return null;
  }, word);

  /**
   * ブラウザーのキャレット（このエディターは複数カーソルを使わず標準の選択を使う）がある行の本文を返す。
   * @returns キャレットのある行の本文。エディター外ならnull。
   */
  const caretLine = () => page.evaluate(
  /**
   * 現在の選択の起点を含むCodeMirrorの行を読み取る。
   * @returns 行の本文。
   */
  () => {
    const anchor = document.getSelection()?.anchorNode;
    const element = anchor instanceof Element ? anchor : anchor?.parentElement;
    return element?.closest('.split-editor .cm-line')?.textContent ?? null;
  });

  // リンクの外での修飾キー付きクリックは、CodeMirror既定のクリック（キャレットの移動）のまま何も開かない。
  const plainWord = await pointOf('plain words', 'words');
  await page.keyboard.down(modifier);
  await page.mouse.click(plainWord.x, plainWord.y);
  await page.keyboard.up(modifier);
  const outsideLine = await caretLine();
  if (!outsideLine?.startsWith('jump')) throw new Error(`modifier click outside links did not move the caret: ${outsideLine}`);
  if ((await openMessages()).length !== before + 2) throw new Error('modifier click outside links opened something');

  // `#見出し` へのリンクは、同じ文書の見出しの行へキャレットを移す。
  const down = await pointOf('jump', 'down');
  await page.keyboard.down(modifier);
  await page.mouse.click(down.x, down.y);
  await page.keyboard.up(modifier);
  await page.waitForFunction(
  /**
   * キャレットが「## Target」の行へ移るまで待つ。
   * @returns キャレットのある行が見出し行ならtrue。
   */
  () => {
    const anchor = document.getSelection()?.anchorNode;
    const element = anchor instanceof Element ? anchor : anchor?.parentElement;
    return element?.closest('.split-editor .cm-line')?.textContent === '## Target';
  });
  if ((await openMessages()).length !== before + 2) throw new Error('a heading link was sent to the host instead of moving within the document');
}

/**
 * PDF用に導入したChromiumの実行ファイル。未導入なら検証を始める前に終了する。
 */
const executablePath = await findFile(path.resolve('.chromium'), 'chrome-headless-shell.exe');
if (!executablePath) throw new Error('Chromium がありません。npm run pdf:install-browser を実行してください。');
/**
 * 主要UIとReactの製品バンドル混入を調べるWebview JavaScript本文。
 */
const webviewBundle = await readFile(path.resolve('dist/webview.js'), 'utf8');
/**
 * スモーク検証でWorkerの配信と読み込みを確認するMarkdown Worker本文。
 */
const markdownWorkerBundle = await readFile(path.resolve('dist/markdown-worker.js'), 'utf8');
/**
 * リッチ描画Workerの配信と読み込みを確認するJavaScript本文。
 */
const markdownRichWorkerBundle = await readFile(path.resolve('dist/markdown-rich-worker.js'), 'utf8');
if (/react\.development\.js|@milkdown|MILKDOWN_LISTENER/.test(webviewBundle)) {
  throw new Error('製品Webviewバンドルに開発用ReactまたはMilkdownが残っています。');
}
/**
 * 高速スモーク確認を実行するChromiumインスタンスです。
 */
const browser = await chromium.launch({ executablePath, headless: true });
const webviewServer = await startWebviewAssetServer();
/**
 * スモーク検証・高速で扱う一覧または対応表。
 */
const errors = [];
/** 表編集UI貼り付けだけを実行した後、共通のブラウザー終了処理へ進むための完了標識。 */
const TABLE_EDITOR_PASTE_ONLY_COMPLETE = Symbol('TABLE_EDITOR_PASTE_ONLY_COMPLETE');
try {
  const context = await browser.newContext();
  await context.addInitScript(

  () => {
    window.__mveMessages = [];
    window.__mveHostVersion = 1;
    window.__mveHostText = '';
    window.__mvePhysicalText = '';
    window.__mveAckDelay = 0;
    window.__mveHoldLocalOperations = false;
    window.__mveHeldOperations = [];
    window.__mveAppliedOperations = new Set();
    window.__mveAcks = [];
    window.__mveUndoStack = [];
    window.__mveRedoStack = [];
    window.__mveGlobalSettings = undefined;
    window.acquireVsCodeApi =
    /**
     * WebviewからVS Codeのメッセージ送信・状態保存APIを取得する。
     * @returns VS Codeのメッセージ送信・状態保存API。
     */
    () => ({

      
      postMessage: /**
       * VS Code APIの代わりに送信を記録し、編集要求はテスト用Host状態へ適用してackを返す。
       * @param message - WebviewからテストHostへ送られた要求。
       */ (message) => {
        window.__mveMessages.push(message);
        if (message.type === 'localChanges') {
          if (window.__mveHoldLocalOperations) {
            window.__mveHeldOperations.push(message);
            return;
          }
          window.__mveUndoStack.push(window.__mveHostText);
          window.__mveRedoStack = [];
          const baseVersion = window.__mveHostVersion;
          for (const change of [...message.changes].sort(
          /**
           * 2つの値を比較して並び順を決める。
           * @param left - 比較対象の左側の値。
           * @param right - 比較対象の右側の値。
           * @returns 2つの要素の順序を示す数値。
           */
          (left, right) => right.rangeOffset - left.rangeOffset)) {
            window.__mveHostText = window.__mveHostText.slice(0, change.rangeOffset)
              + change.text
              + window.__mveHostText.slice(change.rangeOffset + change.rangeLength);
          }
          window.__mvePhysicalText = window.__mveHostText.replace(/\n/g, '\r\n');
          window.__mveHostVersion += 1;
          window.__mveAppliedOperations.add(`${message.clientId}\0${message.opId}`);
          setTimeout(
          /**
           * 指定時間の経過後に後続処理を実行する。
           */
          () => {
            const ack = {
              type: 'editAck',
              clientId: message.clientId,
              opId: message.opId,
              baseVersion,
              version: window.__mveHostVersion,
              changes: message.changes
            };
            window.__mveAcks.push(ack);
            window.dispatchEvent(new MessageEvent('message', { data: ack }));
          }, window.__mveAckDelay);
        }
        if (message.type === 'historyCommand') {
          const sourceStack = message.command === 'undo' ? window.__mveUndoStack : window.__mveRedoStack;
          const targetStack = message.command === 'undo' ? window.__mveRedoStack : window.__mveUndoStack;
          const nextText = sourceStack.pop();
          if (nextText === undefined) return;
          const previousText = window.__mveHostText;
          targetStack.push(previousText);
          const baseVersion = window.__mveHostVersion;
          window.__mveHostText = nextText;
          window.__mvePhysicalText = nextText.replace(/\n/g, '\r\n');
          window.__mveHostVersion += 1;
          setTimeout(
          /**
           * 指定時間の経過後に後続処理を実行する。
           */
          () => window.dispatchEvent(new MessageEvent('message', {
            data: {
              type: 'externalChanges',
              baseVersion,
              version: window.__mveHostVersion,
              changes: [{ rangeOffset: 0, rangeLength: previousText.length, text: nextText }]
            }
          })), 0);
        }
        if (message.type === 'requestResync') setTimeout(
        /**
         * 指定時間の経過後に後続処理を実行する。
         */
        () => window.dispatchEvent(new MessageEvent('message', {
          data: {
            type: 'resyncRequired',
            clientId: message.clientId,
            opId: message.opId,
            operationApplied: message.opId
              ? window.__mveAppliedOperations.has(`${message.clientId}\0${message.opId}`)
              : undefined,
            text: window.__mveHostText,
            version: window.__mveHostVersion,
            reason: message.reason
          }
        })), 0);
        if (message.type === 'setScrollSyncEnabled') {
          window.__mveGlobalSettings = {
            ...window.__mveGlobalSettings,
            scrollSyncEnabled: message.enabled
          };
          setTimeout(
          /**
           * 指定時間の経過後に後続処理を実行する。
           */
          () => window.dispatchEvent(new MessageEvent('message', {
            data: { type: 'settingsChanged', settings: window.__mveGlobalSettings }
          })), 0);
        }
        if (message.type === 'setOutlineVisible') {
          window.__mveGlobalSettings = {
            ...window.__mveGlobalSettings,
            outlineVisible: message.visible
          };
          setTimeout(
          /**
           * 指定時間の経過後に後続処理を実行する。
           */
          () => window.dispatchEvent(new MessageEvent('message', {
            data: { type: 'settingsChanged', settings: window.__mveGlobalSettings }
          })), 0);
        }
        if (message.type === 'setImageDirectory') {
          window.__mveGlobalSettings = {
            ...window.__mveGlobalSettings,
            imageDirectory: message.directory
          };
          setTimeout(
          /**
           * 指定時間の経過後に後続処理を実行する。
           */
          () => window.dispatchEvent(new MessageEvent('message', {
            data: { type: 'settingsChanged', settings: window.__mveGlobalSettings }
          })), 300);
        }
        if (message.type === 'setFontFamilies') {
          window.__mveGlobalSettings = {
            ...window.__mveGlobalSettings,
            editorFontFamily: message.editorFontFamily,
            previewFontFamily: message.previewFontFamily
          };
          setTimeout(
          /**
           * 指定時間の経過後に後続処理を実行する。
           */
          () => window.dispatchEvent(new MessageEvent('message', {
            data: { type: 'settingsChanged', settings: window.__mveGlobalSettings }
          })), 0);
        }
      },

      
      getState: /**
       * @returns 条件に一致する値。未検出時はundefinedまたはnull。
       */ () => undefined,

      
      setState: /**
       * スモーク検証・高速の状態または本文へ変更を適用し、必要なら以前の状態へ戻す。
       */ () => undefined
    });
  });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  page.setDefaultTimeout(5_000);
  page.on('pageerror',
  /**
   * pageerrorイベントで一覧追加を実行する。
   * @param error - ユーザー操作またはDOMから通知されたイベント。
   */
  (error) => errors.push(error.message));
  page.on('console',
  /**
   * consoleイベントでifを実行する。
   * @param message - ユーザー操作またはDOMから通知されたイベント。
   */
  (message) => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(webviewServer.origin);
  await page.setContent('<!doctype html><html lang="ja"><head><meta charset="utf-8"></head><body><div id="root"></div></body></html>');
  await page.evaluate(
  ({ workerSource, richWorkerSource }) => {
    document.body.dataset.mveMarkdownWorkerUri = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
    document.body.dataset.mveMarkdownRichWorkerUri = URL.createObjectURL(new Blob([richWorkerSource], { type: 'text/javascript' }));
  }, { workerSource: markdownWorkerBundle, richWorkerSource: markdownRichWorkerBundle });
  await page.addStyleTag({ url: `${webviewServer.origin}/dist/styles.css` });
  await page.addStyleTag({ url: `${webviewServer.origin}/dist/webview.css` });
  await page.addScriptTag({ url: `${webviewServer.origin}/dist/webview.js` });
  await page.waitForFunction(
  /**
   * HostとWebviewのメッセージ状態が完了条件を満たすまで待機する。
   */
  () => window.__mveMessages.some(
  /**

   * @param message - HostとWebviewの間で受け渡すメッセージ。
   */
  (message) => message.type === 'ready'));
  const settings = { language: 'ja', imageDirectory: 'assets/${documentBasename}', maxPasteSizeMb: 20, remoteImagesEnabled: false, mermaidTheme: 'default', outlineVisible: true, workspaceTrusted: true, editorFontFamily: '', previewFontFamily: '' };
  await page.evaluate(
  (initSettings) => {
    window.__mveGlobalSettings = { ...initSettings, scrollSyncEnabled: true };
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'init', text: '', version: 1, uri: 'file:///C:/empty-crlf.md', settings: window.__mveGlobalSettings }
    }));
  }, settings);
  await page.locator('.split-editor .cm-content').waitFor();
  if (process.argv.includes('--table-editor-paste-only')) {
    await runTableEditorPasteSmoke(page);
    if (errors.length) throw new Error(errors.join('\n'));
    throw TABLE_EDITOR_PASTE_ONLY_COMPLETE;
  }
  await page.setViewportSize({ width: 475, height: 720 });
  const messageCountBeforeSettings = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveMessages.length);
  await page.getByRole('tab', { name: '設定', exact: true }).click();
  await page.waitForTimeout(200);
  const messageCountAfterSettings = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveMessages.length);
  if (messageCountAfterSettings !== messageCountBeforeSettings) throw new Error('opening settings sent an unexpected host message');
  const editorFontInput = page.locator('input[aria-label="エディタ フォント"]');
  const previewFontInput = page.locator('input[aria-label="プレビュー フォント"]');
  await editorFontInput.scrollIntoViewIfNeeded();
  await editorFontInput.waitFor();
  await editorFontInput.fill('Arial');
  await editorFontInput.blur();
  await page.waitForFunction(
  /**
   * Webviewの共有設定が完了条件を満たすまで待機する。
   */
  () => window.__mveGlobalSettings.editorFontFamily === 'Arial');
  await editorFontInput.click();
  await editorFontInput.fill('Enter Font');
  await editorFontInput.press('Enter');
  await page.waitForFunction(
  /**
   * Webviewの共有設定が完了条件を満たすまで待機する。
   */
  () => window.__mveGlobalSettings.editorFontFamily === 'Enter Font');
  await editorFontInput.fill('Unsaved Font');
  await editorFontInput.press('Escape');
  if (await editorFontInput.inputValue() !== 'Enter Font') {
    throw new Error('Escape did not restore the confirmed font family');
  }
  const editorFontMessageStart = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveMessages.length);
  await editorFontInput.fill('Editor Test Font');
  const editorMessagesWhileTyping = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のslice結果を読み取り、検証用の値へ変換する。
   * @param start - 操作前のHostメッセージ配列長。後続メッセージの走査開始位置に使う。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (start) => window.__mveMessages.slice(start).filter(
  /**
   * 種別「setFontFamilies」のメッセージだけを残す。
   * @param message - メッセージのtypeを参照する走査対象。

   */
  (message) => message.type === 'setFontFamilies').length, editorFontMessageStart);
  if (editorMessagesWhileTyping !== 0) throw new Error('editor font input sent host messages while typing');
  await editorFontInput.blur();
  await page.waitForFunction(
  /**
   * Webviewの共有設定が完了条件を満たすまで待機する。
   */
  () => window.__mveGlobalSettings.editorFontFamily === 'Editor Test Font');
  const previewFontMessageStart = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveMessages.length);
  await previewFontInput.fill('Preview Test Font');
  const previewMessagesWhileTyping = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のslice結果を読み取り、検証用の値へ変換する。
   * @param start - 操作前のHostメッセージ配列長。後続メッセージの走査開始位置に使う。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (start) => window.__mveMessages.slice(start).filter(
  /**
   * 種別「setFontFamilies」のメッセージだけを残す。
   * @param message - メッセージのtypeを参照する走査対象。

   */
  (message) => message.type === 'setFontFamilies').length, previewFontMessageStart);
  if (previewMessagesWhileTyping !== 0) throw new Error('preview font input sent host messages while typing');
  await previewFontInput.blur();
  await page.waitForFunction(
  /**
   * Webviewの共有設定が完了条件を満たすまで待機する。
   */
  () => window.__mveGlobalSettings.editorFontFamily === 'Editor Test Font'
    && window.__mveGlobalSettings.previewFontFamily === 'Preview Test Font');
  const appliedFontStyles = await page.evaluate(
  /**
   * ブラウザー内の「.cm-content」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => ({
    editor: getComputedStyle(document.documentElement).getPropertyValue('--mve-editor-font-family').trim(),
    preview: getComputedStyle(document.documentElement).getPropertyValue('--mve-preview-font-family').trim(),
    editorContent: getComputedStyle(document.querySelector('.cm-content')).fontFamily,
    previewContent: getComputedStyle(document.querySelector('.rendered-markdown')).fontFamily
  }));
  if (!appliedFontStyles.editor.includes('Editor Test Font')
    || !appliedFontStyles.preview.includes('Preview Test Font')
    || !appliedFontStyles.editorContent.includes('Editor Test Font')
    || !appliedFontStyles.previewContent.includes('Preview Test Font')) {
    throw new Error(`editor and preview font CSS variables were not applied independently: ${JSON.stringify(appliedFontStyles)}`);
  }
  await editorFontInput.fill('Test; color: red');
  if (await editorFontInput.inputValue() !== '') {
    throw new Error('invalid font input was not normalized during editing');
  }
  await editorFontInput.blur();
  await page.waitForFunction(
  /**
   * Webviewの共有設定が完了条件を満たすまで待機する。
   */
  () => window.__mveGlobalSettings.editorFontFamily === '');
  const invalidFontFallback = await page.evaluate(
  () => getComputedStyle(document.documentElement).getPropertyValue('--mve-editor-font-family').trim());
  await editorFontInput.fill('');
  await previewFontInput.fill('');
  await previewFontInput.blur();
  await page.waitForFunction(
  /**
   * Webviewの共有設定が完了条件を満たすまで待機する。
   */
  () => window.__mveGlobalSettings.editorFontFamily === ''
    && window.__mveGlobalSettings.previewFontFamily === '');
  const emptyFontFallback = await page.evaluate(
  () => ({
    editor: getComputedStyle(document.documentElement).getPropertyValue('--mve-editor-font-family').trim(),
    preview: getComputedStyle(document.documentElement).getPropertyValue('--mve-preview-font-family').trim()
  }));
  if (invalidFontFallback !== emptyFontFallback.editor
    || emptyFontFallback.editor !== '"Noto Sans JP", "Yu Gothic UI", sans-serif'
    || emptyFontFallback.preview !== emptyFontFallback.editor) {
    throw new Error(`empty and invalid font values did not use the same fallback: ${JSON.stringify({ invalidFontFallback, emptyFontFallback })}`);
  }
  const imageDirectoryInput = page.getByRole('textbox', { name: '画像保存先のパスルール', exact: true });
  await imageDirectoryInput.fill('images/${documentBasename}');
  const settingBounds = await page.evaluate(
  /**
   * ブラウザー内の「.ribbon-settings-group」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    const group = document.querySelector('.ribbon-settings-group')?.getBoundingClientRect();
    const input = document.querySelector('.ribbon-setting-form input')?.getBoundingClientRect();
    return group && input
      ? { groupWidth: group.width, groupRight: group.right, inputWidth: input.width, inputRight: input.right }
      : undefined;
  });
  if (!settingBounds
    || settingBounds.groupWidth > 350
    || settingBounds.inputWidth < 279
    || settingBounds.inputWidth > 281
    || settingBounds.inputRight > settingBounds.groupRight + 1) {
    throw new Error(`image setting controls overflowed their group: ${JSON.stringify(settingBounds)}`);
  }
  if (await page.locator('.ribbon-setting-form button').count()) {
    throw new Error('image setting form still contains an apply button');
  }
  await imageDirectoryInput.press('Enter');
  await page.getByRole('tab', { name: '挿入', exact: true }).click();
  await page.locator('button[title^="画像"]').click();
  const requestedImageDirectory = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のreverse結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => [...window.__mveMessages]
    .reverse().find(
    /**
     * typeが条件に一致する最初のメッセージを取得する。
     * @param message - メッセージのtypeを参照する走査対象。
     * @returns 条件に一致した最初の要素。未検出時はundefined。
     */
    (message) => message.type === 'pickImage')?.imageDirectory);
  if (requestedImageDirectory !== 'images/${documentBasename}') {
    throw new Error(`image setting was not applied to the next save request: ${requestedImageDirectory}`);
  }
  await page.waitForFunction(
  /**
   * Webviewの共有設定が完了条件を満たすまで待機する。
   */
  () => window.__mveGlobalSettings.imageDirectory === 'images/${documentBasename}');
  await page.getByRole('tab', { name: 'ホーム', exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(500);
  const emptyCrLfStart = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のfilter結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => ({
    local: window.__mveMessages.filter(
    /**
     * 種別「localChanges」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'localChanges').length,
    resync: window.__mveMessages.filter(
    /**
     * 種別「requestResync」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'requestResync').length
  }));
  await page.locator('.split-editor .cm-content').press('Enter');
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   */
  () => window.__mveHostText === '\n' && window.__mvePhysicalText === '\r\n');
  await page.waitForTimeout(300);
  const emptyCrLfResult = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のfilter結果を読み取り、検証用の値へ変換する。
   * @param start - 操作前のlocalChanges件数とrequestResync件数のスナップショット。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (start) => ({
    text: window.__mveHostText,
    physicalText: window.__mvePhysicalText,
    local: window.__mveMessages.filter(
    /**
     * 種別「localChanges」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'localChanges').length - start.local,
    resync: window.__mveMessages.filter(
    /**
     * 種別「requestResync」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'requestResync').length - start.resync
  }), emptyCrLfStart);
  if (emptyCrLfResult.text !== '\n' || emptyCrLfResult.physicalText !== '\r\n'
    || emptyCrLfResult.local !== 1 || emptyCrLfResult.resync !== 0) {
    throw new Error(`first empty CRLF line did not converge once: ${JSON.stringify(emptyCrLfResult)}`);
  }
  const zoomImageSource = 'data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
  const source = ('# Smoke\n\nfirst\\\nsecond\n\nReference [link][target] and note[^note].\n\n<!-- ordinary comment -->\n\n<div>raw-one</div>\n<div>raw-two</div>\n\n[target]: https://example.com\n\n[^note]: footnote body\n\n```ts\nconst value = 1;\n```\n'
    + Array.from({ length: 220 },

    (_, index) => `\n## Long section ${index}\n\n${'content '.repeat(16)}${index}\n`).join('')
    + '\n| H1 | H2 |\n| --- | --- |\n| old | old2 |\n');
  const sourceVersion = await page.evaluate(
  /**
   * Host側の本文状態のreplace結果を読み取り、検証用の値へ変換する。
   * @param text - Host側の仮想本文と物理改行本文へ設定するMarkdown本文。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (text) => {
    window.__mveHostText = text;
    window.__mvePhysicalText = text.replace(/\n/g, '\r\n');
    window.__mveHostVersion += 1;
    window.__mveUndoStack = [];
    window.__mveRedoStack = [];
    return window.__mveHostVersion;
  }, source);
  await page.evaluate(
  ({ text, version }) => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'init', text, version, uri: 'file:///C:/smoke.md', settings: window.__mveGlobalSettings }
  })), { text: source, version: sourceVersion });
  try {
    await page.locator('.split-editor').waitFor();
    await page.waitForFunction(
    /**
     * ブラウザー内に「.split-preview .rendered-markdown」が現れるまで待機する。
     * @param expectedLength - プレビューのdata-document-lengthと照合する期待本文長。
     */
    (expectedLength) => (
      Number(document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-document-length')) === expectedLength
    ), source.length);
  } catch (error) {
    throw new Error(`${error instanceof Error ? error.message : String(error)}\nBrowser errors:\n${errors.join('\n')}`);
  }
  if (!(await page.locator('.split-preview br').count())) throw new Error('hardbreak rendering failed');
  const anchorMarkup = await page.evaluate(
  /**
   * ブラウザー内の「.split-preview .markdown-source-block」を読み取り、検証用の値へ変換する。
   * @param text - 参照リンクと脚注アンカーの期待位置を計算するMarkdown本文。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (text) => {
    const reference = [...document.querySelectorAll('.split-preview .markdown-source-block')]
      .find(
      (element) => element.textContent?.includes('Reference'));
    const rawOne = [...document.querySelectorAll('.split-preview div')].find(
    (element) => element.textContent === 'raw-one');
    const rawTwo = [...document.querySelectorAll('.split-preview div')].find(
    (element) => element.textContent === 'raw-two');
    const footnotes = document.querySelector('.split-preview .footnotes');
    return {
      referenceFrom: reference?.getAttribute('data-source-from'),
      expectedReferenceFrom: String(text.indexOf('Reference')),
      rawSharedAnchor: rawOne?.closest('[data-source-from]') === rawTwo?.closest('[data-source-from]'),
      footnoteFrom: footnotes?.getAttribute('data-source-from'),
      expectedFootnoteFrom: String(text.indexOf('[^note]:')),
      linked: document.querySelector('.split-preview a[href="https://example.com"]') !== null,
      noted: document.querySelector('.split-preview #fn-note') !== null
    };
  }, source);
  if (anchorMarkup.referenceFrom !== anchorMarkup.expectedReferenceFrom) throw new Error(`paragraph source anchor mismatch: ${JSON.stringify(anchorMarkup)}`);
  if (!anchorMarkup.rawSharedAnchor) throw new Error('one raw HTML token did not retain one source anchor');
  if (anchorMarkup.footnoteFrom !== anchorMarkup.expectedFootnoteFrom || !anchorMarkup.linked || !anchorMarkup.noted) {
    throw new Error(`reference/footnote source anchors are invalid: ${JSON.stringify(anchorMarkup)}`);
  }

  
  const runImageZoomSmoke = /**
   * プレビュー画像の基準幅、ズーム倍率、保存済み幅をUI操作後に検証する。
   */ async () => {
    const zoomImage = page.locator('.split-preview img[data-mve-image-kind="html"]').first();
    await zoomImage.waitFor();
    await zoomImage.scrollIntoViewIfNeeded();
    await page.waitForFunction(
    /**
     * ブラウザー内に「.split-preview img[data-mve-image-kind=」が現れるまで待機する。
     */
    () => {
      const image = document.querySelector('.split-preview img[data-mve-image-kind="html"]');
      return Boolean(image instanceof HTMLImageElement && image.complete && image.naturalWidth > 0
        && image.closest('.mve-image-frame'));
    });
    const imageZoomBefore = await page.evaluate(
    /**
     * ブラウザー内の「.split-preview img[data-mve-image-kind=」を読み取り、検証用の値へ変換する。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    () => {
      const image = document.querySelector('.split-preview img[data-mve-image-kind="html"]');
      const frame = image?.closest('.mve-image-frame');
      return {
        frameWidth: frame?.getBoundingClientRect().width ?? 0,
        logicalWidth: Number.parseFloat((frame instanceof HTMLElement ? frame.style.width : '') || '0'),
        sourceWidth: image?.getAttribute('width'),
        zoom: document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-mve-image-zoom'),
        sourceText: window.__mveHostText
      };
    });
    if (Math.abs(imageZoomBefore.frameWidth - 160) > 2
      || imageZoomBefore.logicalWidth !== 160
      || imageZoomBefore.sourceWidth !== '160'
      || imageZoomBefore.zoom !== '1') {
      throw new Error(`image zoom baseline was invalid: ${JSON.stringify(imageZoomBefore)}`);
    }
    const imageZoomStatusBefore = await page.locator('.status-bar').textContent();
    await page.locator('.editor-area').dispatchEvent('wheel', { deltaY: -100, ctrlKey: true });
    await page.waitForFunction(
    /**
     * ブラウザー内に「.status-bar」が現れるまで待機する。
     * @param value - 画像ズーム操作前のステータス表示文字列。
     */
    (value) => document.querySelector('.status-bar')?.textContent !== value, imageZoomStatusBefore);
    await page.waitForFunction(
    /**
     * ブラウザー内に「.split-preview .rendered-markdown」が現れるまで待機する。
     */
    () => document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-mve-image-zoom') === '1.1');
    const imageZoomAfter = await page.evaluate(
    /**
     * ブラウザー内の「.split-preview img[data-mve-image-kind=」を読み取り、検証用の値へ変換する。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    () => {
      const image = document.querySelector('.split-preview img[data-mve-image-kind="html"]');
      const frame = image?.closest('.mve-image-frame');
      return {
        frameWidth: frame?.getBoundingClientRect().width ?? 0,
        logicalWidth: Number.parseFloat((frame instanceof HTMLElement ? frame.style.width : '') || '0'),
        sourceWidth: image?.getAttribute('width'),
        sourceText: window.__mveHostText
      };
    });
    if (Math.abs(imageZoomAfter.frameWidth - 176) > 2
      || imageZoomAfter.logicalWidth !== 160
      || imageZoomAfter.sourceWidth !== '160'
      || imageZoomAfter.sourceText !== imageZoomBefore.sourceText) {
      throw new Error(`image did not follow preview zoom without changing Markdown: ${JSON.stringify(imageZoomBefore)} -> ${JSON.stringify(imageZoomAfter)}`);
    }
    const imageResizeSourceBefore = await page.evaluate(
    /**
     * Host側の本文状態を読み取り、検証用の値へ変換する。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    () => window.__mveHostText);
    const imageResizeHandle = page.locator('.split-preview .mve-image-handle').first();
    await imageResizeHandle.hover();
    const imageResizeHandleBounds = await imageResizeHandle.boundingBox();
    if (!imageResizeHandleBounds) throw new Error('image resize handle is not visible during zoom smoke');
    await page.mouse.move(imageResizeHandleBounds.x + imageResizeHandleBounds.width / 2, imageResizeHandleBounds.y + imageResizeHandleBounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(imageResizeHandleBounds.x + imageResizeHandleBounds.width / 2 + 22, imageResizeHandleBounds.y + imageResizeHandleBounds.height / 2);
    await page.mouse.up();
    await page.waitForFunction(
    /**
     * Host側の本文状態が完了条件を満たすまで待機する。
     * @param text - 画像リサイズ前のHost本文。変更検出の基準にする。
     */
    (text) => window.__mveHostText !== text, imageResizeSourceBefore);
    if (!(await page.evaluate(
    /**
     * Host側の本文状態のincludes結果を読み取り、検証用の値へ変換する。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    () => window.__mveHostText.includes('width="180"')))) {
      throw new Error(`image resize while zoomed did not save a logical width: ${await page.evaluate(
      /**
       * Host側の本文状態を読み取り、検証用の値へ変換する。
       * @returns ブラウザー内で読み取った値または変換結果。
       */
      () => window.__mveHostText)}`);
    }
    await page.waitForFunction(
    /**
     * ブラウザー内に「.split-preview img[data-mve-image-kind=」が現れるまで待機する。
     */
    () => {
      const image = document.querySelector('.split-preview img[data-mve-image-kind="html"]');
      const frame = image?.closest('.mve-image-frame');
      return Boolean(image?.getAttribute('width') === '180'
        && frame instanceof HTMLElement
        && frame.style.width === '180px'
        && Math.abs(frame.getBoundingClientRect().width - 198) <= 2);
    });
    const imageZoomStatusBeforeShrink = await page.locator('.status-bar').textContent();
    await page.locator('.editor-area').dispatchEvent('wheel', { deltaY: 100, ctrlKey: true });
    await page.waitForFunction(
    /**
     * ブラウザー内に「.status-bar」が現れるまで待機する。
     * @param value - 画像ズーム操作前のステータス表示文字列。
     */
    (value) => document.querySelector('.status-bar')?.textContent !== value, imageZoomStatusBeforeShrink);
    await page.waitForFunction(
    /**
     * ブラウザー内に「.split-preview .rendered-markdown」が現れるまで待機する。
     */
    () => document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-mve-image-zoom') === '1');
    const imageZoomAfterShrink = await page.evaluate(
    /**
     * ブラウザー内の「.split-preview img[data-mve-image-kind=」を読み取り、検証用の値へ変換する。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    () => {
      const image = document.querySelector('.split-preview img[data-mve-image-kind="html"]');
      const frame = image?.closest('.mve-image-frame');
      return {
        frameWidth: frame?.getBoundingClientRect().width ?? 0,
        logicalWidth: Number.parseFloat((frame instanceof HTMLElement ? frame.style.width : '') || '0'),
        sourceWidth: image?.getAttribute('width')
      };
    });
    if (Math.abs(imageZoomAfterShrink.frameWidth - 180) > 2
      || imageZoomAfterShrink.logicalWidth !== 180
      || imageZoomAfterShrink.sourceWidth !== '180') {
      throw new Error(`image did not return to its logical display width after zoom out: ${JSON.stringify(imageZoomAfterShrink)}`);
    }
    const imageZoomStatusBeforeRegrow = await page.locator('.status-bar').textContent();
    await page.locator('.editor-area').dispatchEvent('wheel', { deltaY: -100, ctrlKey: true });
    await page.waitForFunction(
    /**
     * ブラウザー内に「.status-bar」が現れるまで待機する。
     * @param value - 画像ズーム操作前のステータス表示文字列。
     */
    (value) => document.querySelector('.status-bar')?.textContent !== value, imageZoomStatusBeforeRegrow);
    await page.waitForFunction(
    /**
     * ブラウザー内に「.split-preview .rendered-markdown」が現れるまで待機する。
     */
    () => document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-mve-image-zoom') === '1.1');
    const imageZoomAfterRegrow = await page.evaluate(
    /**
     * ブラウザー内の「.split-preview img[data-mve-image-kind=」を読み取り、検証用の値へ変換する。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    () => {
      const image = document.querySelector('.split-preview img[data-mve-image-kind="html"]');
      const frame = image?.closest('.mve-image-frame');
      return {
        frameWidth: frame?.getBoundingClientRect().width ?? 0,
        logicalWidth: Number.parseFloat((frame instanceof HTMLElement ? frame.style.width : '') || '0'),
        sourceWidth: image?.getAttribute('width')
      };
    });
    if (Math.abs(imageZoomAfterRegrow.frameWidth - 198) > 2
      || imageZoomAfterRegrow.logicalWidth !== 180
      || imageZoomAfterRegrow.sourceWidth !== '180') {
      throw new Error(`image was double-scaled after preview redraw and zoom cycle: ${JSON.stringify(imageZoomAfterRegrow)}`);
    }
    const imageZoomStatusAfterRegrow = await page.locator('.status-bar').textContent();
    await page.locator('.editor-area').dispatchEvent('wheel', { deltaY: 100, ctrlKey: true });
    await page.waitForFunction(
    /**
     * ブラウザー内に「.status-bar」が現れるまで待機する。
     * @param value - 画像ズーム操作前のステータス表示文字列。
     */
    (value) => document.querySelector('.status-bar')?.textContent !== value, imageZoomStatusAfterRegrow);
    await page.waitForFunction(
    /**
     * ブラウザー内に「.split-preview .rendered-markdown」が現れるまで待機する。
     */
    () => document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-mve-image-zoom') === '1');
    const imageZoomRestored = await page.evaluate(
    /**
     * ブラウザー内の「.split-preview img[data-mve-image-kind=」を読み取り、検証用の値へ変換する。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    () => {
      const image = document.querySelector('.split-preview img[data-mve-image-kind="html"]');
      const frame = image?.closest('.mve-image-frame');
      return {
        frameWidth: frame?.getBoundingClientRect().width ?? 0,
        logicalWidth: Number.parseFloat((frame instanceof HTMLElement ? frame.style.width : '') || '0'),
        sourceWidth: image?.getAttribute('width')
      };
    });
    if (Math.abs(imageZoomRestored.frameWidth - 180) > 2
      || imageZoomRestored.logicalWidth !== 180
      || imageZoomRestored.sourceWidth !== '180') {
      throw new Error(`image state was not restored to 100% after zoom smoke: ${JSON.stringify(imageZoomRestored)}`);
    }
    await page.locator('.split-preview').evaluate(
    /**
     * ブラウザー内の状態を読み取り、検証用の値へ変換する。
     * @param element - スクロール位置を初期化するプレビュー要素。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    (element) => { element.scrollTop = 0; });
  };
  // 表エディターの実UIと、変更なしで閉じたときの同期抑止を確認する。
  const sourceEditor = page.locator('.split-editor .cm-content');
  const cutLine = page.locator('.split-editor .cm-line').filter({ hasText: 'Reference [link]' }).first();
  await cutLine.click();
  await sourceEditor.press('Home');
  await sourceEditor.press('Shift+End');
  const beforeCutText = await page.evaluate(
  /**
   * Host側の本文状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveHostText);
  await sourceEditor.press('Control+X');
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   * @param text - 切り取り操作前のHost本文。変更検出の基準にする。
   */
  (text) => window.__mveHostText !== text, beforeCutText);
  if (await page.evaluate(
  /**
   * Host側の本文状態のincludes結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveHostText.includes('Reference [link]'))) throw new Error('Ctrl+X did not delete the selected line');
  await sourceEditor.press('Control+Z');
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   * @param text - 切り取り取消後にHostへ戻ることを期待する本文。
   */
  (text) => window.__mveHostText === text, beforeCutText);
  await page.locator('.split-editor .cm-line').filter({ hasText: 'Reference [link]' }).first().waitFor();
  await sourceEditor.click();
  await sourceEditor.press('Control+End');
  const tableSourceLine = page.locator('.split-editor .cm-line').filter({ hasText: '| old | old2 |' }).first();
  await tableSourceLine.click();
  await page.getByRole('tab', { name: '表', exact: true }).click();
  // リボンの「セル内改行」を押した直後もソースにフォーカスが残り、続けて打った文字が<br>の直後に入ること。
  // 以前はフォーカスがボタンへ移ってカーソルが消え、入力が本文へ入らなかった。
  const hostBeforeRibbonBreak = await page.evaluate(
  /**
   * @returns リボン操作前のHost本文。
   */
  () => window.__mveHostText);
  await page.locator('.ribbon-content').getByRole('button', { name: /^セル内改行/ }).click();
  await page.keyboard.type('Q');
  await page.waitForFunction(
  /**
   * @returns 入力した文字が挿入した<br>の直後へ入ったか。
   */
  () => /<br>Q/.test(window.__mveHostText));
  if (!(await page.evaluate(
  /**
   * @returns ソースエディターにフォーカスがあるか。
   */
  () => document.activeElement?.closest('.source-editor') !== null))) {
    throw new Error('ribbon cell break did not return focus to the source editor');
  }
  // <br>の挿入と入力は別々の編集なので、2回のUndoで操作前へ戻す。
  await sourceEditor.press('Control+Z');
  await sourceEditor.press('Control+Z');
  await page.waitForFunction(
  /**
   * @param text - リボン操作前のHost本文。
   * @returns 操作前の本文へ戻ったか。
   */
  (text) => window.__mveHostText === text, hostBeforeRibbonBreak);
  await tableSourceLine.click();
  await page.getByRole('button', { name: '表を編集', exact: true }).click();
  await page.locator('.mve-table-editor').waitFor();
  if (await page.locator('.mve-table-editor-grid tbody tr').count() !== 2) throw new Error('table editor did not read the table');
  const tableEditorGuide = await page.locator('.mve-table-editor-status').textContent();
  if (!tableEditorGuide?.includes('Alt+Enter') || !tableEditorGuide.includes('<br>')) {
    throw new Error(`table editor Alt+Enter guide is missing: ${JSON.stringify(tableEditorGuide)}`);
  }
  const cellBreakButton = page.getByRole('group', { name: 'Excel連携', exact: true })
    .getByRole('button', { name: 'セル内改行', exact: true });
  if (!(await cellBreakButton.getAttribute('title'))?.includes('Alt+Enter')) {
    throw new Error('table editor cell break button does not describe the Alt+Enter shortcut');
  }
  const tableEditorSize = await page.locator('.mve-table-editor').evaluate(
  /**
   * @param element - 寸法を測定する表編集オーバーレイ要素。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => {
    const bounds = element.getBoundingClientRect();
    return { width: bounds.width, height: bounds.height };
  });
  if (tableEditorSize.width < 900 || tableEditorSize.height < 620) {
    throw new Error(`table editor default size was not expanded: ${JSON.stringify(tableEditorSize)}`);
  }
  for (const label of ['列コピー', '行コピー']) {
    if (await page.getByRole('button', { name: label, exact: true }).count() !== 1) {
      throw new Error(`table editor copy button is missing: ${label}`);
    }
  }
  if (await page.getByRole('group', { name: '行', exact: true }).getByRole('button', { name: '行コピー', exact: true }).count() !== 1) {
    throw new Error('table editor row copy is not in the row operations group');
  }
  if (await page.getByRole('group', { name: '列', exact: true }).getByRole('button', { name: '列コピー', exact: true }).count() !== 1) {
    throw new Error('table editor column copy is not in the column operations group');
  }
  if (await page.getByRole('group', { name: 'Excel連携', exact: true }).getByRole('button', { name: '行コピー', exact: true }).count() !== 0
    || await page.getByRole('group', { name: 'Excel連携', exact: true }).getByRole('button', { name: '列コピー', exact: true }).count() !== 0) {
    throw new Error('table editor row/column copy remains in the Excel integration group');
  }
  const altEnterCell = page.locator('[data-table-cell="1:0"]');
  await altEnterCell.click();
  await altEnterCell.press('End');
  const hostBeforeAltEnter = await page.evaluate(
  /**
   * Host側の本文状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveHostText);
  const rowHeightBeforeAltEnter = Number(await page.locator('.mve-table-editor-row-resizer').nth(1).getAttribute('aria-valuenow'));
  await altEnterCell.press('Alt+Enter');
  await page.waitForFunction(
  /**
   * ブラウザー内に「[data-table-cell=」が現れるまで待機する。
   */
  () => {
    const value = document.querySelector('[data-table-cell="1:0"]')?.value ?? '';
    return value.includes('<br>') && value.includes('\n');
  });
  await page.waitForFunction(
  /**
   * ブラウザー内に「.mve-table-editor-row-resizer」が現れるまで待機する。
   * @param before - Alt+Enter前に表示されている対象行の高さ（aria-valuenow）。
   */
  (before) => Number(document.querySelectorAll('.mve-table-editor-row-resizer')[1]?.getAttribute('aria-valuenow')) > before, rowHeightBeforeAltEnter);
  const altEnterCellMetrics = await altEnterCell.evaluate(
  /**
   * ブラウザー内の「.mve-table-editor-row-resizer」を読み取り、検証用の値へ変換する。
   * @param element - Alt+Enter後の入力値と表示寸法を読むセル入力要素。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => ({
    value: element.value,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
    rowHeight: element.closest('tr')?.querySelector('.mve-table-editor-row-resizer')?.getAttribute('aria-valuenow'),
  }));
  if (altEnterCellMetrics.scrollHeight > altEnterCellMetrics.clientHeight) {
    throw new Error(`table editor Alt+Enter cell is clipped: ${JSON.stringify(altEnterCellMetrics)}`);
  }
  if (await page.evaluate(
  /**
   * Host側の本文状態を読み取り、検証用の値へ変換する。
   * @param text - 閉じる前のHost本文。未反映状態を確認する基準にする。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (text) => window.__mveHostText !== text, hostBeforeAltEnter)) throw new Error('table editor Alt+Enter changed the source document before closing');
  const rowHeightAfterAltEnter = Number(await page.locator('.mve-table-editor-row-resizer').nth(1).getAttribute('aria-valuenow'));
  if (rowHeightAfterAltEnter <= rowHeightBeforeAltEnter) throw new Error(`Alt+Enter did not expand the table row: ${rowHeightBeforeAltEnter}->${rowHeightAfterAltEnter}`);
  // セル内改行の削除・挿入の直後に打った文字が、改行を消した位置・入れた位置に入ることを検証する。
  // 次の描画フレームより先に次のキーが届く状況（負荷時）を、rAFを遅らせて決定的に再現する。
  // 以前はcaretの復元を次フレームで行っていたため、その間に打った文字がセル末尾へ入っていた。
  await page.evaluate(() => {
    window.__mveOriginalRequestAnimationFrame = window.requestAnimationFrame;
    window.requestAnimationFrame = (callback) => setTimeout(() => callback(performance.now()), 300);
  });
  try {
    // "old<br>\n|" で Backspace（<br>を1単位で削除）→ 直後に Y。
    await altEnterCell.press('Backspace');
    await altEnterCell.press('Y');
    // "oldY|" で Alt+Enter → 直後に Z。
    await altEnterCell.press('Alt+Enter');
    await altEnterCell.press('Z');
    // "oldY|<br>\nZ" で Delete（ブラウザーは '<' だけを消し、正規化で<br>ごと消える）→ 直後に W。
    await altEnterCell.evaluate((element) => element.setSelectionRange(4, 4));
    await altEnterCell.press('Delete');
    await altEnterCell.press('W');
    const caretEdit = await altEnterCell.evaluate((element) => ({ value: element.value, caret: element.selectionStart }));
    if (caretEdit.value !== 'oldYWZ' || caretEdit.caret !== 5) {
      throw new Error(`table editor line-break edit moved the caret: ${JSON.stringify(caretEdit)}`);
    }
  } finally {
    await page.evaluate(() => { window.requestAnimationFrame = window.__mveOriginalRequestAnimationFrame; });
  }
  // 後続の反映結果の検証のため、Alt+Enter直後の値へ戻す。
  await altEnterCell.fill('old<br>\n');
  // 適用ボタンはなく、×で閉じると確認なしで反映される。
  await page.locator('.mve-table-editor-close').click();
  await page.locator('.mve-table-editor').waitFor({ state: 'detached' });
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   */
  () => window.__mveHostText.includes('| old<br> | old2 |'));
  await sourceEditor.press('Control+Z');
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   * @param text - 反映をUndoした後に戻ることを期待するHost本文。
   */
  (text) => window.__mveHostText === text, hostBeforeAltEnter);
  await page.getByRole('button', { name: '表を編集', exact: true }).click();
  await page.locator('.mve-table-editor').waitFor();
  await page.getByRole('button', { name: '行コピー', exact: true }).click();
  if (await page.locator('.mve-table-editor-grid tbody tr').count() !== 3) throw new Error('table editor row copy did not duplicate the selected row');
  const copiedRowState = await page.locator('.mve-table-editor-grid tbody tr').evaluateAll(
  /**
   * @param tableRows - スモーク検証・高速で走査または更新する要素。
   */
  (tableRows) =>
    tableRows.map(
    (row) => [...row.querySelectorAll('textarea')].map(
    /**
     * 各セルから値を取り出して一覧化する。
     * @param cell - セルの値を参照する走査対象。
     * @returns 値を取り出した変換結果の一覧。
     */
    (cell) => cell.value))
  );
  if (!copiedRowState.some(
  /**
   * @param row - スモーク検証・高速で走査または更新する要素。
   * @param index - 走査中の配列における0始まりの要素位置。

   */
  (row, index) => index > 0 && JSON.stringify(row) === JSON.stringify(copiedRowState[index - 1]))) {
    throw new Error(`table editor row copy did not preserve row values: ${JSON.stringify(copiedRowState)}`);
  }
  await page.getByRole('button', { name: '列コピー', exact: true }).click();
  const copiedColumnCount = await page.locator('.mve-table-editor-grid col').count();
  if (copiedColumnCount !== 5) throw new Error(`table editor column copy did not duplicate the selected column range: ${copiedColumnCount}`);
  const copiedColumnState = await page.locator('.mve-table-editor-grid tbody tr').first().locator('textarea').evaluateAll(
  /**
   * @param cells - スモーク検証・高速で走査または更新する要素。
   */
  (cells) => cells.map(
  /**
   * 各セルから値を取り出して一覧化する。
   * @param cell - セルの値を参照する走査対象。
   * @returns 値を取り出した変換結果の一覧。
   */
  (cell) => cell.value));
  if (copiedColumnState.length !== 4 || JSON.stringify(copiedColumnState.slice(0, 2)) !== JSON.stringify(copiedColumnState.slice(2))) {
    throw new Error(`table editor column copy did not preserve column values: ${JSON.stringify(copiedColumnState)}`);
  }
  // 適用・キャンセルボタンと破棄確認はなく、変更があっても閉じる操作で確認なしに反映される。
  // ネイティブダイアログ（VS Code Webview ではブロックされる）が出た時点で失敗とする。
  /** 表編集を閉じる操作中に開いたネイティブダイアログの文言。 */
  const nativeDialogMessages = [];
  /**
   * 表編集を閉じる操作でネイティブダイアログが開いたことを記録し、テストを継続できるよう閉じる。
   * @param dialog - 表編集を閉じる操作中に開いたネイティブダイアログ。
   */
  const recordNativeDialog = (dialog) => {
    nativeDialogMessages.push(dialog.message());
    void dialog.dismiss();
  };
  page.on('dialog', recordNativeDialog);
  for (const label of ['適用', 'キャンセル']) {
    if (await page.locator('.mve-table-editor-footer').getByRole('button', { name: label, exact: true }).count() !== 0) {
      throw new Error(`table editor footer still has the ${label} button`);
    }
  }
  const hostBeforeEscapeClose = await page.evaluate(() => window.__mveHostText);
  // Escape（フォーカスはグリッド内）でも確認なしに閉じて、行コピー・列コピーを反映する。
  await page.locator('[data-table-cell="1:0"]').click();
  await page.keyboard.press('Escape');
  await page.locator('.mve-table-editor').waitFor({ state: 'detached' });
  await page.waitForFunction((before) => window.__mveHostText !== before, hostBeforeEscapeClose);
  const appliedByEscape = await page.evaluate(() => window.__mveHostText.split('\n').filter((line) => line.startsWith('| old')));
  if (appliedByEscape.length !== 2 || !appliedByEscape.every((line) => line.split('|').length === 6)) {
    throw new Error(`table editor Escape did not apply the copied row and column: ${JSON.stringify(appliedByEscape)}`);
  }
  // 反映はソースエディターのUndoで取り消せる。
  await sourceEditor.press('Control+Z');
  await page.waitForFunction((text) => window.__mveHostText === text, hostBeforeEscapeClose);

  // 編集中に本文が外部で変更されると反映できない。開いたまま理由を示し、「破棄して閉じる」で抜けられること。
  await page.getByRole('button', { name: '表を編集', exact: true }).click();
  await page.locator('.mve-table-editor').waitFor();
  if (await page.getByRole('button', { name: '破棄して閉じる', exact: true }).count() !== 0) {
    throw new Error('table editor shows the discard button before an apply failure');
  }
  // 開いた直後（セルをクリックせず）にツールバーの「セル内改行」を押すと、セル末尾へ入ること。
  // 以前は開いた時のフォーカスでcaretが先頭に置かれ、<br>がセル先頭へ入っていた。
  await page.waitForFunction(() => document.activeElement?.hasAttribute('data-table-cell'));
  const openedCell = await page.evaluate(() => ({ key: document.activeElement.dataset.tableCell, value: document.activeElement.value }));
  await page.getByRole('group', { name: 'Excel連携', exact: true })
    .getByRole('button', { name: 'セル内改行', exact: true })
    .click();
  await page.waitForFunction((key) => document.activeElement?.dataset?.tableCell === key, openedCell.key);
  const afterOpenedBreak = await page.evaluate(() => ({ value: document.activeElement.value, caret: document.activeElement.selectionStart }));
  if (afterOpenedBreak.value !== `${openedCell.value}<br>\n` || afterOpenedBreak.caret !== afterOpenedBreak.value.length) {
    throw new Error(`table editor cell break right after opening was not appended at the end: ${JSON.stringify({ openedCell, afterOpenedBreak })}`);
  }
  // 続けてボタンを押しても、直前の<br>の後ろ（caret位置）へ順に入ること。以前はボタンでセルから
  // フォーカスが外れ、戻すときに先頭のcaretが記録されて、2回目以降はセル先頭へ入っていた。
  for (let press = 0; press < 2; press += 1) {
    await page.getByRole('group', { name: 'Excel連携', exact: true })
      .getByRole('button', { name: 'セル内改行', exact: true })
      .click();
  }
  await page.keyboard.type('Z');
  const afterRepeatedBreaks = await page.evaluate(
  /**
   * @returns 連続で押した後のセル値とcaret。
   */
  () => ({ value: document.activeElement.value, caret: document.activeElement.selectionStart }));
  const expectedRepeated = `${openedCell.value}<br>\n<br>\n<br>\nZ`;
  if (afterRepeatedBreaks.value !== expectedRepeated || afterRepeatedBreaks.caret !== expectedRepeated.length) {
    throw new Error(`table editor repeated cell breaks moved the caret: ${JSON.stringify({ expectedRepeated, afterRepeatedBreaks })}`);
  }
  // 入力で折り返しそうになると列幅が広がり（縮めはしない）、「自動調整」で内容に合わせて縮むこと。
  /** 列ごとの列幅（列リサイズハンドルのaria-valuenow）を読む。 */
  const readColumnWidths = () => page.locator('.mve-table-editor-column-resizer').evaluateAll(
  /**
   * @param resizers - 列リサイズハンドル。
   * @returns 列幅の一覧。
   */
  (resizers) => resizers.map((resizer) => Number(resizer.getAttribute('aria-valuenow'))));
  const widthsBeforeTyping = await readColumnWidths();
  const typingCell = page.locator('[data-table-cell="1:1"]');
  await typingCell.click();
  await typingCell.press('End');
  await page.keyboard.type(' widen while typing so the text does not wrap');
  await page.waitForFunction(
  /**
   * 行の高さは同じ行の他のセル（複数行）で決まるため、高さではなく「折り返さずに並べた文字列の幅が
   * セルの文字領域に収まるか」で折り返していないことを判定する。
   * @param before - 入力前の2列目の幅。
   * @returns 2列目が広がり、入力したセルが折り返していないか。
   */
  (before) => {
    const width = Number(document.querySelectorAll('.mve-table-editor-column-resizer')[1]?.getAttribute('aria-valuenow'));
    const cell = document.querySelector('[data-table-cell="1:1"]');
    const style = getComputedStyle(cell);
    const probe = document.createElement('span');
    probe.style.font = style.font;
    probe.style.whiteSpace = 'pre';
    probe.style.position = 'fixed';
    probe.style.visibility = 'hidden';
    probe.textContent = cell.value;
    document.body.appendChild(probe);
    const textWidth = probe.getBoundingClientRect().width;
    probe.remove();
    const contentWidth = cell.clientWidth - Number.parseFloat(style.paddingLeft) - Number.parseFloat(style.paddingRight);
    return width > before && textWidth <= contentWidth;
  }, widthsBeforeTyping[1]);
  const widthsAfterTyping = await readColumnWidths();
  await typingCell.fill('x');
  if ((await readColumnWidths())[1] !== widthsAfterTyping[1]) {
    throw new Error('table editor shrank a column while typing');
  }
  await page.getByRole('group', { name: 'サイズ', exact: true })
    .getByRole('button', { name: '自動調整', exact: true })
    .click();
  await page.waitForFunction(
  /**
   * @param widened - 入力で広がった2列目の幅。
   * @returns 自動調整で2列目が内容に合わせて縮んだか。
   */
  (widened) => Number(document.querySelectorAll('.mve-table-editor-column-resizer')[1]?.getAttribute('aria-valuenow')) < widened,
  widthsAfterTyping[1]);
  if (!(await page.evaluate(
  /**
   * @returns 自動調整を押した後もセルにフォーカスがあるか。
   */
  () => document.activeElement?.getAttribute('data-table-cell') === '1:1'))) {
    throw new Error('table editor auto-fit button took focus from the cell');
  }
  await page.locator('[data-table-cell="1:0"]').fill('stale-check');
  const externalPrefix = 'external-edit\n';
  /**
   * 表の直前へ1行挿入する外部変更をHostから送る。表は表示中なので、隣の挿入行も描画され反映を待てる。
   * @returns 挿入した位置（取り消しに使う）。
   */
  const insertExternalLine = async () => {
    const offset = await page.evaluate(
    /**
     * @param prefix - 挿入する行。
     * @returns 挿入した位置。
     */
    (prefix) => {
      const at = window.__mveHostText.indexOf('| old');
      const baseVersion = window.__mveHostVersion;
      window.__mveHostText = window.__mveHostText.slice(0, at) + prefix + window.__mveHostText.slice(at);
      window.__mvePhysicalText = window.__mveHostText.replace(/\n/g, '\r\n');
      window.__mveHostVersion += 1;
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'externalChanges', baseVersion, version: window.__mveHostVersion, changes: [{ rangeOffset: at, rangeLength: 0, text: prefix }] }
      }));
      return at;
    }, externalPrefix);
    await page.locator('.split-editor .cm-line').filter({ hasText: 'external-edit' }).first().waitFor();
    return offset;
  };
  /**
   * {@link insertExternalLine}で挿入した行を、外部変更として取り消す。
   * @param offset - 挿入した位置。
   */
  const removeExternalLine = async (offset) => {
    await page.evaluate(
    /**
     * @param args - 挿入した行と位置。
     */
    ({ prefix, at }) => {
      const baseVersion = window.__mveHostVersion;
      window.__mveHostText = window.__mveHostText.slice(0, at) + window.__mveHostText.slice(at + prefix.length);
      window.__mvePhysicalText = window.__mveHostText.replace(/\n/g, '\r\n');
      window.__mveHostVersion += 1;
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'externalChanges', baseVersion, version: window.__mveHostVersion, changes: [{ rangeOffset: at, rangeLength: prefix.length, text: '' }] }
      }));
    }, { prefix: externalPrefix, at: offset });
    await page.waitForFunction(
    /**
     * @param text - 外部変更前のHost本文。
     * @returns 外部変更前へ戻ったか。
     */
    (text) => window.__mveHostText === text, hostBeforeEscapeClose);
  };
  const externalOffset = await insertExternalLine();
  await page.locator('.mve-table-editor-close').click();
  await page.getByRole('button', { name: '破棄して閉じる', exact: true }).waitFor();
  const staleState = await page.evaluate(
  /**
   * @returns 反映失敗時の表示・読み上げ・フォーカスの状態。
   */
  () => ({
    open: Boolean(document.querySelector('.mve-table-editor')),
    alert: document.querySelector('.mve-table-editor-footer [role="alert"]')?.textContent ?? '',
    focused: document.activeElement?.textContent ?? '',
  }));
  if (!staleState.open || !staleState.alert.includes('反映できません') || staleState.focused !== '破棄して閉じる') {
    throw new Error(`table editor did not stay open with the reason and focus the discard button after a stale apply: ${JSON.stringify(staleState)}`);
  }
  await page.getByRole('button', { name: '破棄して閉じる', exact: true }).click();
  await page.locator('.mve-table-editor').waitFor({ state: 'detached' });
  if (await page.evaluate(
  /**
   * @returns 反映できない変更が本文へ入ってしまったか。
   */
  () => window.__mveHostText.includes('stale-check'))) throw new Error('table editor applied over an external change');
  await removeExternalLine(externalOffset);

  // 何も変更していなければ、本文が外部で変わっていても×で確認なしにすぐ閉じられること。
  await page.getByRole('button', { name: '表を編集', exact: true }).click();
  await page.locator('.mve-table-editor').waitFor();
  const unchangedOffset = await insertExternalLine();
  await page.locator('.mve-table-editor-close').click();
  await page.locator('.mve-table-editor').waitFor({ state: 'detached' });
  await removeExternalLine(unchangedOffset);

  // 行を追加した後も、行高が元の行に付いて移ること（位置のまま引き継ぐと別の行の高さになる）。
  await page.getByRole('button', { name: '表を編集', exact: true }).click();
  await page.locator('.mve-table-editor').waitFor();
  const tallCell = page.locator('[data-table-cell="1:0"]');
  await tallCell.click();
  await tallCell.press('End');
  await tallCell.press('Alt+Enter');
  await tallCell.press('Alt+Enter');
  /** 行ごとの行高（行リサイズハンドルのaria-valuenow）を読む。 */
  const readRowHeights = () => page.locator('.mve-table-editor-row-resizer').evaluateAll(
  /**
   * @param resizers - 行リサイズハンドル。
   * @returns 行高の一覧。
   */
  (resizers) => resizers.map((resizer) => Number(resizer.getAttribute('aria-valuenow'))));
  await page.waitForFunction(
  /**
   * Alt+Enterごとの行高調整は次フレームで行われるため、2回目の調整まで終わり、3行のセルが
   * 切れずに収まる高さになるまで待つ。
   * @returns 3行になったセルの行が内容に合う高さになったか。
   */
  () => {
    const heights = [...document.querySelectorAll('.mve-table-editor-row-resizer')].map((r) => Number(r.getAttribute('aria-valuenow')));
    const cell = document.querySelector('[data-table-cell="1:0"]');
    return heights[1] > heights[0] && cell.value.split('\n').length === 3 && cell.scrollHeight <= cell.clientHeight + 1;
  });
  const heightsBeforeInsert = await readRowHeights();
  await page.locator('[data-table-cell="0:0"]').click();
  await page.getByRole('button', { name: '＋行', exact: true }).click();
  await page.waitForFunction(
  /**
   * @returns 行が追加されたか。
   */
  () => document.querySelectorAll('.mve-table-editor-grid tbody tr').length === 3);
  const heightsAfterInsert = await readRowHeights();
  if (heightsAfterInsert[2] !== heightsBeforeInsert[1] || heightsAfterInsert[1] >= heightsBeforeInsert[1]) {
    throw new Error(`table editor row insert did not keep row heights with their rows: before=${JSON.stringify(heightsBeforeInsert)}, after=${JSON.stringify(heightsAfterInsert)}`);
  }
  const hostBeforeInsertClose = await page.evaluate(
  /**
   * @returns 閉じる前のHost本文。
   */
  () => window.__mveHostText);
  await page.locator('.mve-table-editor-close').click();
  await page.locator('.mve-table-editor').waitFor({ state: 'detached' });
  await page.waitForFunction(
  /**
   * @param before - 閉じる前のHost本文。
   * @returns 反映されたか。
   */
  (before) => window.__mveHostText !== before, hostBeforeInsertClose);
  await sourceEditor.press('Control+Z');
  await page.waitForFunction(
  /**
   * @param text - 表編集で変更する前のHost本文。
   * @returns 元の本文へ戻ったか。
   */
  (text) => window.__mveHostText === text, hostBeforeEscapeClose);
  page.off('dialog', recordNativeDialog);
  if (nativeDialogMessages.length > 0) throw new Error(`table editor close opened a native dialog: ${JSON.stringify(nativeDialogMessages)}`);
  await page.getByRole('button', { name: '表を編集', exact: true }).click();
  await page.locator('.mve-table-editor').waitFor();
  if (await page.locator('.mve-table-editor-grid tbody tr').count() !== 2) throw new Error('table editor copy smoke setup was not reset');
  await page.locator('th.mve-table-editor-row-selector').first().click();
  if (!(await page.getByRole('button', { name: '行コピー', exact: true }).isDisabled())) throw new Error('table editor header row copy should be disabled');
  await page.locator('[data-table-cell="1:0"]').click();
  const sortButtons = page.locator('.mve-table-editor-sort-button');
  if (await sortButtons.count() !== 2 || !(await sortButtons.nth(0).isDisabled()) || !(await sortButtons.nth(1).isDisabled())) {
    throw new Error('table editor sort buttons should be disabled with one data row');
  }
  await page.getByRole('button', { name: '＋行', exact: true }).click();
  if (await page.locator('.mve-table-editor-grid tbody tr').count() !== 3) throw new Error('table editor row draft action did not apply once');
  // 行追加後のフォーカス移動は次フレームで行われる。完了前にfillすると、focusとinsertTextの間で
  // フォーカスが追加行へ移り、入力が別セルへ入るため、追加行へのフォーカス確定を待ってから入力する。
  await page.waitForFunction(() => document.activeElement?.getAttribute('data-table-cell') === '2:0');
  const sortHeaderA = page.locator('th.mve-table-editor-column-selector').nth(0);
  const sortHeaderB = page.locator('th.mve-table-editor-column-selector').nth(1);
  /** 現在のテーブル行を、ソート結果照合用のセル文字列配列として取得する。 */
  const readSortRows = async () => page.locator('.mve-table-editor-grid tbody tr').evaluateAll((tableRows) =>
    tableRows.map((row) => Array.from(row.querySelectorAll('textarea'), (cell) => cell.value)));
  await page.locator('[data-table-cell="1:0"]').fill('item10');
  await page.locator('[data-table-cell="1:1"]').fill('2');
  await page.locator('[data-table-cell="2:0"]').fill('item2');
  await page.locator('[data-table-cell="2:1"]').fill('10');
  const columnLayoutBeforeSort = await page.locator('.mve-table-editor-grid col').evaluateAll((columns) =>
    columns.map((column) => column.getAttribute('style')));
  const firstDataRowResizer = page.locator('.mve-table-editor-row-resizer').nth(1);
  const firstDataRowHeight = Number(await firstDataRowResizer.getAttribute('aria-valuenow'));
  await firstDataRowResizer.press('ArrowDown');
  await page.waitForFunction((height) =>
    Number(document.querySelectorAll('.mve-table-editor-row-resizer')[1]?.getAttribute('aria-valuenow')) > height,
  firstDataRowHeight);
  // 開いた時点の行は内容へ自動フィット済み、後から追加した行は未設定の既定高のため、両者は一致しない。
  // ソートで行高が行と一緒に移動することを、ソート直前の各行の高さと比べて検証する。
  const rowHeightsBeforeSort = await page.locator('.mve-table-editor-row-resizer').evaluateAll((resizers) =>
    resizers.map((resizer) => Number(resizer.getAttribute('aria-valuenow'))));
  const initialSortRows = await readSortRows();
  await sortHeaderA.locator('span').first().click();
  if (await sortHeaderA.getAttribute('data-selected') !== 'true'
    || await sortHeaderA.getAttribute('aria-sort') !== null
    || JSON.stringify(await readSortRows()) !== JSON.stringify(initialSortRows)) {
    throw new Error('table editor column header label should select without sorting');
  }
  await sortButtons.nth(0).click();
  const ascendingRows = await readSortRows();
  if (JSON.stringify(ascendingRows) !== JSON.stringify([['H1', 'H2'], ['item2', '10'], ['item10', '2']])
    || await sortHeaderA.getAttribute('aria-sort') !== 'ascending'
    || await sortHeaderA.getAttribute('aria-selected') !== 'true') {
    throw new Error(`table editor ascending natural sort did not preserve whole rows: ${JSON.stringify(ascendingRows)}`);
  }
  const columnLayoutAfterSort = await page.locator('.mve-table-editor-grid col').evaluateAll((columns) =>
    columns.map((column) => column.getAttribute('style')));
  if (JSON.stringify(columnLayoutAfterSort) !== JSON.stringify(columnLayoutBeforeSort)) {
    throw new Error(`table editor sort changed column layout: ${JSON.stringify(columnLayoutAfterSort)}`);
  }
  const sortedRowHeights = await page.locator('.mve-table-editor-row-resizer').evaluateAll((resizers) =>
    resizers.map((resizer) => Number(resizer.getAttribute('aria-valuenow'))));
  if (sortedRowHeights[0] !== rowHeightsBeforeSort[0]
    || sortedRowHeights[1] !== rowHeightsBeforeSort[2]
    || sortedRowHeights[2] !== rowHeightsBeforeSort[1]
    || rowHeightsBeforeSort[1] <= firstDataRowHeight) {
    throw new Error(`table editor sort did not preserve row heights: ${JSON.stringify(sortedRowHeights)}`);
  }
  await sortButtons.nth(0).click();
  const descendingRows = await readSortRows();
  if (JSON.stringify(descendingRows) !== JSON.stringify([['H1', 'H2'], ['item10', '2'], ['item2', '10']])
    || await sortHeaderA.getAttribute('aria-sort') !== 'descending') {
    throw new Error(`table editor repeated column sort did not toggle descending: ${JSON.stringify(descendingRows)}`);
  }
  await sortButtons.nth(1).click();
  const secondColumnAscendingRows = await readSortRows();
  if (JSON.stringify(secondColumnAscendingRows) !== JSON.stringify([['H1', 'H2'], ['item10', '2'], ['item2', '10']])
    || await sortHeaderB.getAttribute('aria-sort') !== 'ascending'
    || await sortHeaderA.getAttribute('aria-sort') !== null) {
    throw new Error(`table editor new column did not start ascending: ${JSON.stringify(secondColumnAscendingRows)}`);
  }
  await sortButtons.nth(1).press('Enter');
  const keyboardDescendingRows = await readSortRows();
  if (JSON.stringify(keyboardDescendingRows) !== JSON.stringify([['H1', 'H2'], ['item2', '10'], ['item10', '2']])
    || await sortHeaderB.getAttribute('aria-sort') !== 'descending') {
    throw new Error(`table editor sort button Enter did not sort descending: ${JSON.stringify(keyboardDescendingRows)}`);
  }
  await sortButtons.nth(1).press('Space');
  const keyboardAscendingRows = await readSortRows();
  if (JSON.stringify(keyboardAscendingRows) !== JSON.stringify([['H1', 'H2'], ['item10', '2'], ['item2', '10']])
    || await sortHeaderB.getAttribute('aria-sort') !== 'ascending') {
    throw new Error(`table editor sort button Space did not sort ascending: ${JSON.stringify(keyboardAscendingRows)}`);
  }
  await page.getByRole('group', { name: '履歴', exact: true }).getByRole('button', { name: '元に戻す', exact: true }).click();
  const undoneSortRows = await readSortRows();
  if (JSON.stringify(undoneSortRows) !== JSON.stringify(keyboardDescendingRows)
    || await sortHeaderB.getAttribute('aria-sort') !== 'descending') {
    throw new Error(`table editor sort undo did not restore row order and direction: ${JSON.stringify(undoneSortRows)}`);
  }
  await page.getByRole('group', { name: '履歴', exact: true }).getByRole('button', { name: 'やり直す', exact: true }).click();
  const redoneSortRows = await readSortRows();
  if (JSON.stringify(redoneSortRows) !== JSON.stringify(keyboardAscendingRows)
    || await sortHeaderB.getAttribute('aria-sort') !== 'ascending') {
    throw new Error(`table editor sort redo did not restore row order and direction: ${JSON.stringify(redoneSortRows)}`);
  }
  await page.locator('[data-table-cell="1:1"]').fill('20');
  await page.locator('[data-table-cell="2:1"]').fill('10');
  const manuallyEditedSortRows = await readSortRows();
  if (JSON.stringify(manuallyEditedSortRows) !== JSON.stringify([['H1', 'H2'], ['item10', '20'], ['item2', '10']])
    || await sortHeaderB.getAttribute('aria-sort') !== 'ascending') {
    throw new Error(`table editor manual edit automatically changed sorted rows or direction: ${JSON.stringify(manuallyEditedSortRows)}`);
  }
  await sortButtons.nth(1).click();
  if (JSON.stringify(await readSortRows()) !== JSON.stringify(manuallyEditedSortRows)
    || await sortHeaderB.getAttribute('aria-sort') !== 'descending') {
    throw new Error('table editor unchanged row order did not record the new sort direction');
  }
  await page.getByRole('group', { name: '履歴', exact: true }).getByRole('button', { name: '元に戻す', exact: true }).click();
  if (JSON.stringify(await readSortRows()) !== JSON.stringify(manuallyEditedSortRows)
    || await sortHeaderB.getAttribute('aria-sort') !== 'ascending') {
    throw new Error('table editor undo did not restore direction when a sort kept the same row order');
  }
  await page.getByRole('group', { name: '履歴', exact: true }).getByRole('button', { name: 'やり直す', exact: true }).click();
  if (JSON.stringify(await readSortRows()) !== JSON.stringify(manuallyEditedSortRows)
    || await sortHeaderB.getAttribute('aria-sort') !== 'descending') {
    throw new Error('table editor redo did not restore direction when a sort kept the same row order');
  }
  await page.locator('[data-table-cell="1:0"]').click();
  for (let index = 0; index < 4; index += 1) {
    await page.getByRole('button', { name: '＋列', exact: true }).click();
  }
  const tableColumnBefore = await page.locator('.mve-table-editor-grid col').nth(1).evaluate(
  /**
   * @param element - 列リサイズ前の描画幅を測定するcol要素。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => element.getBoundingClientRect().width);
  const columnResizer = page.locator('.mve-table-editor-column-resizer').first();
  const tableColumnStateBefore = Number(await columnResizer.getAttribute('aria-valuenow'));
  for (let step = 1; step <= 4; step += 1) {
    await columnResizer.press('ArrowRight');
    await page.waitForFunction(
    /**
     * ブラウザー内に「.mve-table-editor-column-resizer」が現れるまで待機する。
     * @param expected - キー操作後に期待する列幅（px）。
     */
    (expected) => Number(document.querySelector('.mve-table-editor-column-resizer')?.getAttribute('aria-valuenow')) === expected, tableColumnStateBefore + step * 12);
  }
  const tableColumnAfter = await page.locator('.mve-table-editor-grid col').nth(1).evaluate(
  /**
   * @param element - 列リサイズ後の描画幅を測定するcol要素。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => element.getBoundingClientRect().width);
  const tableColumnStateAfter = Number(await columnResizer.getAttribute('aria-valuenow'));
  if (tableColumnStateAfter !== tableColumnStateBefore + 48 || tableColumnAfter <= tableColumnBefore) {
    throw new Error(`table editor column did not resize: state=${tableColumnStateBefore}->${tableColumnStateAfter}, rendered=${tableColumnBefore}->${tableColumnAfter}`);
  }
  await page.locator('[data-table-cell="1:0"]').fill('short');
  await page.locator('[data-table-cell="1:1"]').fill('wide content '.repeat(12));
  await page.locator('.mve-table-editor-corner').click();
  const allColumnWidthsBeforeAutoFit = await page.locator('.mve-table-editor-column-resizer').evaluateAll(
    (resizers) => resizers.map((resizer) => Number(resizer.getAttribute('aria-valuenow'))),
  );
  const allColumnResizeBounds = await columnResizer.boundingBox();
  if (!allColumnResizeBounds) throw new Error('table editor column resizer has no bounds after selecting all cells');
  const allColumnResizeX = allColumnResizeBounds.x + allColumnResizeBounds.width / 2;
  const allColumnResizeY = allColumnResizeBounds.y + allColumnResizeBounds.height / 2;
  await page.mouse.move(allColumnResizeX, allColumnResizeY);
  await page.mouse.down();
  await page.mouse.move(allColumnResizeX + 24, allColumnResizeY, { steps: 4 });
  await page.mouse.up();
  await page.waitForFunction((width) =>
    Number(document.querySelector('.mve-table-editor-column-resizer')?.getAttribute('aria-valuenow')) > width,
  allColumnWidthsBeforeAutoFit[0]);
  const allColumnWidthsAfterDrag = await page.locator('.mve-table-editor-column-resizer').evaluateAll(
    (resizers) => resizers.map((resizer) => Number(resizer.getAttribute('aria-valuenow'))),
  );
  if (allColumnWidthsAfterDrag[0] <= allColumnWidthsBeforeAutoFit[0]
    || allColumnWidthsAfterDrag[1] !== allColumnWidthsBeforeAutoFit[1]) {
    throw new Error(`table editor drag with select-all changed columns together: before=${JSON.stringify(allColumnWidthsBeforeAutoFit)}, after=${JSON.stringify(allColumnWidthsAfterDrag)}`);
  }
  await columnResizer.dblclick();
  // 長い文字の列（2列目）は入力した時点で内容の幅まで広がっているため、自動調整では変わらない。
  // ドラッグで広げた1列目（short）だけが内容に合わせて縮む。
  await page.waitForFunction(
  /**
   * @param before - ダブルクリック前の列幅一覧。
   * @returns 1列目が縮み、2列目が内容の幅のまま保たれたか。
   */
  (before) => {
    const widths = Array.from(document.querySelectorAll('.mve-table-editor-column-resizer'),
      (resizer) => Number(resizer.getAttribute('aria-valuenow')));
    return widths.length === before.length
      && widths[0] < before[0]
      && widths[1] >= before[1];
  }, allColumnWidthsAfterDrag);
  const allColumnWidthsAfterAutoFit = await page.locator('.mve-table-editor-column-resizer').evaluateAll(
    (resizers) => resizers.map((resizer) => Number(resizer.getAttribute('aria-valuenow'))),
  );
  if (allColumnWidthsAfterAutoFit.length !== allColumnWidthsAfterDrag.length
    || allColumnWidthsAfterAutoFit[0] >= allColumnWidthsAfterDrag[0]
    || allColumnWidthsAfterAutoFit[1] < allColumnWidthsAfterDrag[1]
    || allColumnWidthsAfterAutoFit[0] === allColumnWidthsAfterAutoFit[1]) {
    throw new Error(`table editor select-all double-click did not auto-fit columns individually: before=${JSON.stringify(allColumnWidthsAfterDrag)}, after=${JSON.stringify(allColumnWidthsAfterAutoFit)}`);
  }
  const autoFitCell = page.locator('[data-table-cell="1:0"]');
  const autoFitColumnBefore = Number(await columnResizer.getAttribute('aria-valuenow'));
  // 入力で折り返しそうになると、その時点で列幅が内容に合わせて広がる。
  await autoFitCell.fill('auto fit content '.repeat(10));
  await page.waitForFunction(
  /**
   * @param before - 入力前の1列目の幅（aria-valuenow）。
   * @returns 入力で1列目が広がったか。
   */
  (before) => Number(document.querySelector('.mve-table-editor-column-resizer')?.getAttribute('aria-valuenow')) > before, autoFitColumnBefore);
  const widenedByTyping = Number(await columnResizer.getAttribute('aria-valuenow'));
  // 境界のダブルクリックでも内容に合った幅のまま（狭まらない）。
  await columnResizer.dblclick();
  await page.waitForTimeout(100);
  const autoFitColumnAfter = Number(await columnResizer.getAttribute('aria-valuenow'));
  if (autoFitColumnAfter < widenedByTyping) {
    throw new Error(`table editor column auto-fit shrank a column that fits its contents: ${widenedByTyping}->${autoFitColumnAfter}`);
  }
  const columnPointerStylesAfterAutoFit = await page.evaluate(() => ({
    cursor: document.body.style.cursor,
    userSelect: document.body.style.userSelect,
  }));
  if (columnPointerStylesAfterAutoFit.cursor !== '' || columnPointerStylesAfterAutoFit.userSelect !== '') {
    throw new Error(`table editor pointer styles were not reset after column auto-fit: ${JSON.stringify(columnPointerStylesAfterAutoFit)}`);
  }
  const autoFitColumnBounds = await columnResizer.boundingBox();
  if (!autoFitColumnBounds) throw new Error('table editor column resizer has no bounds after auto-fit');
  await page.mouse.move(
    autoFitColumnBounds.x + autoFitColumnBounds.width / 2 + 20,
    autoFitColumnBounds.y + autoFitColumnBounds.height / 2,
  );
  await page.waitForTimeout(50);
  const autoFitColumnAfterIdlePointerMove = Number(await columnResizer.getAttribute('aria-valuenow'));
  if (autoFitColumnAfterIdlePointerMove !== autoFitColumnAfter) {
    throw new Error(`table editor column width changed after auto-fit without a pressed pointer: ${autoFitColumnAfter}->${autoFitColumnAfterIdlePointerMove}`);
  }
  const rowResizer = page.locator('.mve-table-editor-row-resizer').nth(1);
  await autoFitCell.fill('line one\nline two\nline three');
  const rowHeightBeforeAutoFit = Number(await rowResizer.getAttribute('aria-valuenow'));
  for (let step = 0; step < 8; step += 1) {
    await rowResizer.press('ArrowDown');
  }
  const expandedRowHeight = Number(await rowResizer.getAttribute('aria-valuenow'));
  if (expandedRowHeight <= rowHeightBeforeAutoFit) {
    throw new Error(`table editor row keyboard resize did not expand before auto-fit: ${rowHeightBeforeAutoFit}->${expandedRowHeight}`);
  }
  await rowResizer.dblclick();
  await page.waitForFunction((height) =>
    Number(document.querySelectorAll('.mve-table-editor-row-resizer')[1]?.getAttribute('aria-valuenow')) < height,
  expandedRowHeight);
  const rowHeightAfter = Number(await rowResizer.getAttribute('aria-valuenow'));
  if (rowHeightAfter >= expandedRowHeight) {
    throw new Error(`table editor row double-click did not auto-fit: state=${expandedRowHeight}->${rowHeightAfter}`);
  }
  const pointerStylesAfterAutoFit = await page.evaluate(() => ({
    cursor: document.body.style.cursor,
    userSelect: document.body.style.userSelect,
  }));
  if (pointerStylesAfterAutoFit.cursor !== '' || pointerStylesAfterAutoFit.userSelect !== '') {
    throw new Error(`table editor pointer styles were not reset after row auto-fit: ${JSON.stringify(pointerStylesAfterAutoFit)}`);
  }
  const autoFitResizerBounds = await rowResizer.boundingBox();
  if (!autoFitResizerBounds) throw new Error('table editor row resizer has no bounds after auto-fit');
  await page.mouse.move(
    autoFitResizerBounds.x + autoFitResizerBounds.width / 2,
    autoFitResizerBounds.y + autoFitResizerBounds.height / 2 + 16,
  );
  await page.waitForTimeout(50);
  const rowHeightAfterIdlePointerMove = Number(await rowResizer.getAttribute('aria-valuenow'));
  if (rowHeightAfterIdlePointerMove !== rowHeightAfter) {
    throw new Error(`table editor row height changed after auto-fit without a pressed pointer: ${rowHeightAfter}->${rowHeightAfterIdlePointerMove}`);
  }
  const autoFitRowMetrics = await autoFitCell.evaluate(
  /**
   * ブラウザー内の状態を読み取り、検証用の値へ変換する。
   * @param element - Auto-fit後の値、スクロール高、表示高を読むセル入力要素。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => ({
    value: element.value,
    scrollHeight: element.scrollHeight,
    clientHeight: element.clientHeight,
  }));
  if (autoFitRowMetrics.scrollHeight > autoFitRowMetrics.clientHeight) {
    throw new Error(`table editor auto-fit row is clipped: ${JSON.stringify(autoFitRowMetrics)}`);
  }

  const allRowResizers = page.locator('.mve-table-editor-row-resizer');
  for (let rowIndex = 0; rowIndex < await allRowResizers.count(); rowIndex += 1) {
    for (let step = 0; step < 6; step += 1) {
      await allRowResizers.nth(rowIndex).press('ArrowDown');
    }
  }
  const allRowHeightsBeforeAutoFit = await allRowResizers.evaluateAll(
    (resizers) => resizers.map((resizer) => Number(resizer.getAttribute('aria-valuenow'))),
  );
  await page.locator('.mve-table-editor-corner').click();
  await rowResizer.dblclick();
  await page.waitForFunction((before) => {
    const heights = Array.from(document.querySelectorAll('.mve-table-editor-row-resizer'),
      (resizer) => Number(resizer.getAttribute('aria-valuenow')));
    return heights.length === before.length
      && heights.some((height, index) => height < before[index]);
  }, allRowHeightsBeforeAutoFit).catch(async () => {
    const currentHeights = await allRowResizers.evaluateAll(
      (resizers) => resizers.map((resizer) => Number(resizer.getAttribute('aria-valuenow'))),
    );
    throw new Error(`table editor select-all double-click did not trigger row auto-fit: before=${JSON.stringify(allRowHeightsBeforeAutoFit)}, after=${JSON.stringify(currentHeights)}`);
  });
  const allRowHeightsAfterAutoFit = await allRowResizers.evaluateAll(
    (resizers) => resizers.map((resizer) => Number(resizer.getAttribute('aria-valuenow'))),
  );
  if (allRowHeightsAfterAutoFit.length !== allRowHeightsBeforeAutoFit.length
    || allRowHeightsAfterAutoFit.some((height, index) => height >= allRowHeightsBeforeAutoFit[index])
    || allRowHeightsAfterAutoFit[1] <= allRowHeightsAfterAutoFit[0]) {
    throw new Error(`table editor select-all double-click did not auto-fit rows individually: before=${JSON.stringify(allRowHeightsBeforeAutoFit)}, after=${JSON.stringify(allRowHeightsAfterAutoFit)}`);
  }
  const allAutoFitRowMetrics = await page.locator('.mve-table-editor-grid tbody tr').evaluateAll(
    (tableRows) => tableRows.flatMap((tableRow) => Array.from(tableRow.querySelectorAll('textarea'),
      (cell) => ({ value: cell.value, scrollHeight: cell.scrollHeight, clientHeight: cell.clientHeight }))),
  );
  if (allAutoFitRowMetrics.some((metrics) => metrics.scrollHeight > metrics.clientHeight)) {
    throw new Error(`table editor select-all auto-fit left a clipped row: ${JSON.stringify(allAutoFitRowMetrics)}`);
  }

  const rowHeightsBeforeDrag = await allRowResizers.evaluateAll(
    (resizers) => resizers.map((resizer) => Number(resizer.getAttribute('aria-valuenow'))),
  );
  const rowResizerBounds = await rowResizer.boundingBox();
  if (!rowResizerBounds) throw new Error('table editor row resizer has no visible bounds');
  const resizerCenterX = rowResizerBounds.x + rowResizerBounds.width / 2;
  const resizerCenterY = rowResizerBounds.y + rowResizerBounds.height / 2;
  const dragStartHeight = Number(await rowResizer.getAttribute('aria-valuenow'));
  const dragX = rowResizerBounds.x + rowResizerBounds.width / 2;
  const dragY = rowResizerBounds.y + rowResizerBounds.height / 2;
  await page.mouse.move(dragX, dragY);
  await page.mouse.down();
  await page.mouse.move(dragX, dragY + 24);
  await page.mouse.up();
  await page.waitForFunction((height) =>
    Number(document.querySelectorAll('.mve-table-editor-row-resizer')[1]?.getAttribute('aria-valuenow')) >= height + 20,
  dragStartHeight);
  const rowHeightsAfterDrag = await allRowResizers.evaluateAll(
    (resizers) => resizers.map((resizer) => Number(resizer.getAttribute('aria-valuenow'))),
  );
  if (rowHeightsAfterDrag.length !== rowHeightsBeforeDrag.length
    || rowHeightsAfterDrag.some((height, index) => index !== 1 && height !== rowHeightsBeforeDrag[index])) {
    throw new Error(`table editor row drag changed other rows: before=${JSON.stringify(rowHeightsBeforeDrag)}, after=${JSON.stringify(rowHeightsAfterDrag)}`);
  }
  // 閉じると確認なしで反映されるため、後続の検証の前提に戻すよう、反映された場合はソースのUndoで取り消す。
  const hostBeforeRowDragClose = await page.evaluate(
  /**
   * @returns 閉じる前のHost本文。
   */
  () => window.__mveHostText);
  await page.locator('.mve-table-editor-close').click();
  await page.locator('.mve-table-editor').waitFor({ state: 'detached' });
  // 反映が非同期でHostへ届くため、本文の変化を少し待ってから、変わっていればUndoで戻す。
  const rowDragApplied = await page.waitForFunction(
  /**
   * @param before - 閉じる前のHost本文。
   * @returns 反映されたか。
   */
  (before) => window.__mveHostText !== before, hostBeforeRowDragClose, { timeout: 1000 })
    .then(() => true, () => false);
  if (rowDragApplied) {
    await sourceEditor.press('Control+Z');
    await page.waitForFunction(
    /**
     * @param text - 閉じる前のHost本文。
     * @returns 元の本文へ戻ったか。
     */
    (text) => window.__mveHostText === text, hostBeforeRowDragClose);
  }
  const noOpMessageStart = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveMessages.length);
  await page.getByRole('button', { name: '表を編集', exact: true }).click();
  await page.locator('.mve-table-editor-close').click();
  await page.waitForTimeout(300);
  const noOpLocalChanges = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のslice結果を読み取り、検証用の値へ変換する。
   * @param start - 閉じる前のHostメッセージ配列長。変更なしで閉じたときに通信が増えないことを比較する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (start) => window.__mveMessages
    .slice(start).filter(
    /**
     * 種別「localChanges」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'localChanges'), noOpMessageStart);
  if (noOpLocalChanges.length !== 0) throw new Error(`untouched table apply emitted synchronization: ${JSON.stringify(noOpLocalChanges)}`);
  const editMessageStart = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveMessages.length);
  await page.getByRole('button', { name: '表を編集', exact: true }).click();
  await page.locator('[data-table-cell="1:0"]').click();
  const editableCell = page.locator('[data-table-cell="1:0"]');
  await editableCell.fill('alpha<br>beta');
  await editableCell.evaluate(
  (element) => {
    const start = element.value.indexOf('<br>');
    element.focus();
    element.setSelectionRange(start + '<br>'.length, start + '<br>'.length);
  });
  await editableCell.press('Backspace');
  const naturalDeleteValue = await editableCell.inputValue();
  if (naturalDeleteValue !== 'alphabeta') {
    throw new Error(`backspace at the visible <br> boundary produced: ${JSON.stringify(naturalDeleteValue)}`);
  }
  await editableCell.fill('alpha<br>beta');
  await editableCell.evaluate(
  (element) => {
    const start = element.value.indexOf('<br>');
    element.focus();
    element.setSelectionRange(start + '<br>'.length + 1, start + '<br>'.length + 1);
  });
  await editableCell.press('Backspace');
  await page.waitForFunction(
  /**
   * ブラウザー内に「[data-table-cell=」が現れるまで待機する。
   */
  () => document.querySelector('[data-table-cell="1:0"]')?.value === 'alphabeta');
  await editableCell.fill('alpha<br>beta');
  await editableCell.evaluate(
  (element) => {
    const start = element.value.indexOf('<br>');
    element.focus();
    element.setSelectionRange(start, start + '<br>'.length);
  });
  await editableCell.press('Backspace');
  await page.waitForFunction(
  /**
   * ブラウザー内に「[data-table-cell=」が現れるまで待機する。
   */
  () => document.querySelector('[data-table-cell="1:0"]')?.value === 'alphabeta');
  if ((await editableCell.inputValue()).includes('<br><br>')) {
    throw new Error(`deleting a visible <br> duplicated it: ${await editableCell.inputValue()}`);
  }
  await editableCell.fill('beforeafter');
  await page.getByRole('group', { name: 'Excel連携', exact: true })
    .getByRole('button', { name: 'セル内改行', exact: true })
    .click();
  const toolbarCellBreakValue = await page.locator('[data-table-cell="1:0"]').inputValue();
  if (!toolbarCellBreakValue.includes('<br>') || !toolbarCellBreakValue.includes('\n')) {
    throw new Error(`table editor cell break did not render a newline: ${JSON.stringify(toolbarCellBreakValue)}`);
  }
  await page.locator('.mve-table-editor-close').click();
  try {
    await page.waitForFunction(
    /**
     * Host側の本文状態が完了条件を満たすまで待機する。
     */
    () => window.__mveHostText.includes('| beforeafter<br> | old2 |'));
  } catch (error) {
    const state = await page.evaluate(
    /**
     * HostとWebviewのメッセージ状態のslice結果を読み取り、検証用の値へ変換する。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    () => ({
      hostTail: window.__mveHostText.slice(-300),
      messages: window.__mveMessages.slice(-5)
    }));
    throw new Error(`${error instanceof Error ? error.message : String(error)}\nTable edit state: ${JSON.stringify(state)}`);
  }
  const tableEditMessages = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のslice結果を読み取り、検証用の値へ変換する。
   * @param start - 表編集操作前のHostメッセージ配列長。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (start) => window.__mveMessages
    .slice(start).filter(
    /**
     * 種別「localChanges」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'localChanges'), editMessageStart);
  if (tableEditMessages.length !== 1) throw new Error(`table apply emitted ${tableEditMessages.length} synchronization operations`);
  const lineBreakMessageStart = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveMessages.length);
  await page.getByRole('button', { name: '表を編集', exact: true }).click();
  await page.locator('[data-table-cell="1:0"]').fill('new');
  await page.locator('.mve-table-editor-close').click();
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   */
  () => window.__mveHostText.includes('| new | old2 |'));
  const lineBreakMessages = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のslice結果を読み取り、検証用の値へ変換する。
   * @param start - 表編集操作前のHostメッセージ配列長。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (start) => window.__mveMessages
    .slice(start).filter(
    /**
     * 種別「localChanges」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'localChanges'), lineBreakMessageStart);
  if (lineBreakMessages.length !== 1) throw new Error(`follow-up table apply emitted ${lineBreakMessages.length} synchronization operations`);
  await page.getByRole('tab', { name: 'ホーム', exact: true }).click();
  const editorNode = await page.locator('.split-editor .cm-editor').elementHandle();
  const sourceEditMessageStart = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のfilter結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveMessages.filter(
  /**
   * 種別「localChanges」のメッセージだけを残す。
   * @param message - メッセージのtypeを参照する走査対象。

   */
  (message) => message.type === 'localChanges').length);
  await sourceEditor.click();
  await sourceEditor.press('Control+Home');
  await sourceEditor.press('ArrowDown');
  await sourceEditor.press('ArrowDown');
  await sourceEditor.press('ArrowDown');
  await sourceEditor.press('End');
  await sourceEditor.type('  \nX');
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   */
  () => window.__mveHostText.includes('second  \n'));
  if ((await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のfilter結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveMessages.filter(
  /**
   * 種別「localChanges」のメッセージだけを残す。
   * @param message - メッセージのtypeを参照する走査対象。

   */
  (message) => message.type === 'localChanges').length)) <= sourceEditMessageStart) {
    throw new Error('source edit did not emit a synchronization operation');
  }
  const beforeRibbonUndo = await page.evaluate(
  /**
   * Host側の本文状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveHostText);
  await sourceEditor.press('Z');
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   * @param text - undo/redo後のHost本文長を比較する基準本文。
   */
  (text) => window.__mveHostText.length === text.length + 1, beforeRibbonUndo);
  await page.locator('button[title^="元に戻す"]').click();
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   * @param text - undo後にHostで復元されることを期待する本文。
   */
  (text) => window.__mveHostText === text, beforeRibbonUndo);
  await page.locator('button[title^="やり直す"]').click();
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   * @param text - undo/redo後のHost本文長を比較する基準本文。
   */
  (text) => window.__mveHostText.length === text.length + 1, beforeRibbonUndo);
  const beforeKeyboardUndo = await page.evaluate(
  /**
   * Host側の本文状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveHostText);
  await sourceEditor.click();
  await sourceEditor.press('Q');
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   * @param text - undo/redo後のHost本文長を比較する基準本文。
   */
  (text) => window.__mveHostText.length === text.length + 1, beforeKeyboardUndo);
  await sourceEditor.press('Control+Z');
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   * @param text - undo後にHostで復元されることを期待する本文。
   */
  (text) => window.__mveHostText === text, beforeKeyboardUndo);
  await sourceEditor.press('Control+Shift+Z');
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   * @param text - undo/redo後のHost本文長を比較する基準本文。
   */
  (text) => window.__mveHostText.length === text.length + 1, beforeKeyboardUndo);
  await sourceEditor.press('Control+Z');
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   * @param text - undo後に本文長を比較する基準Host本文。
   */
  (text) => window.__mveHostText.length === text.length, beforeKeyboardUndo);
  await sourceEditor.press('Control+Z');
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   * @param text - undo後にHostで復元されることを期待する本文。
   */
  (text) => window.__mveHostText === text, beforeRibbonUndo);
  await page.evaluate(
  /**
   * Webviewの実行状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    window.__mveDebugEnabled = true;
    window.__mveDebugLog = [];
  });
  await sourceEditor.press('Control+Home');
  await sourceEditor.press('ArrowDown');
  await sourceEditor.press('ArrowDown');
  await sourceEditor.press('ArrowDown');
  await sourceEditor.press('ArrowDown');
  await sourceEditor.press('End');
  await page.waitForTimeout(50);
  if (!(await page.evaluate(
  /**
   * ブラウザー内の「.split-editor .cm-editor」を読み取り、検証用の値へ変換する。
   * @param node - 編集前後で同一インスタンスかを確認するCodeMirrorルート要素。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (node) => node === document.querySelector('.split-editor .cm-editor'), editorNode))) throw new Error('blank-line edit remounted the source editor');
  // 直前のundo結果をプレビューが描画し終える前に位置を記録すると、旧本文の位置で描かれたブロックを
  // 基準にしてしまい、同期後の新しい描画と比較して数文字分ずれる。プレビューが現在の本文へ追いつくまで待つ。
  await page.waitForFunction(() =>
    Number(document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-document-length'))
      === window.__mveHostText.length);
  // 利用者と同じく、各ペインでwheel直後にスクロールさせる。wheelをまとめて先に送ると、
  // ソースからの同期スクロールが利用者操作の印を消費し、プレビューの位置変更がプログラム由来と扱われて
  // 描画直後の保留復元で元の位置へ戻される。
  await page.locator('.cm-scroller').dispatchEvent('wheel', { deltaY: 1 });
  await page.locator('.cm-scroller').evaluate(
  /**
   * ブラウザー内の状態を読み取り、検証用の値へ変換する。
   * @param element - スクロール位置を変更するソースエディターのスクローラー。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => { element.scrollTop = (element.scrollHeight - element.clientHeight) * 0.7; });
  await page.locator('.split-preview').dispatchEvent('wheel', { deltaY: 1 });
  await page.locator('.split-preview').evaluate(
  /**
   * ブラウザー内の状態を読み取り、検証用の値へ変換する。
   * @param element - スクロール位置を変更するプレビュー領域。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => { element.scrollTop = (element.scrollHeight - element.clientHeight) * 0.7; });
  await page.waitForTimeout(200);
  const beforeExternal = await page.evaluate(
  /**
   * ブラウザー内の「.split-preview」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    const preview = document.querySelector('.split-preview');
    const bounds = preview?.getBoundingClientRect();
    const hit = bounds
      ? document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + 1)
      : undefined;
    const block = hit?.closest('[data-source-from]')
      ?? [...(preview?.querySelectorAll('[data-source-from]') ?? [])]
        .find(
        /**
         * @returns 条件に一致した最初の要素。未検出時はundefined。
         */
        (element) => element.getBoundingClientRect().bottom > (bounds?.top ?? 0) + 1);
    const blockBounds = block?.getBoundingClientRect();
    return {
      source: document.querySelector('.cm-scroller')?.scrollTop ?? 0,
      preview: preview?.scrollTop ?? 0,
      previewOffset: Number(block?.getAttribute('data-source-from')),
      previewTopOffset: (blockBounds?.top ?? 0) - (bounds?.top ?? 0)
    };
  });
  const externalLength = await page.evaluate(
  () => {
    const baseVersion = window.__mveHostVersion;
    const change = { rangeOffset: window.__mveHostText.length, rangeLength: 0, text: '\nexternal-host-change' };
    window.__mveHostText += change.text;
    window.__mveHostVersion += 1;
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'externalChanges', baseVersion, version: window.__mveHostVersion, changes: [change] }
    }));
    return window.__mveHostText.length;
  });
  await page.waitForFunction(
  /**
   * ブラウザー内に「.split-preview .rendered-markdown」が現れるまで待機する。
   * @param length - プレビューのdata-document-lengthと照合する期待本文長。
   */
  (length) => (
    Number(document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-document-length')) === length
  ), externalLength);
  await page.waitForTimeout(100);
  const afterExternal = await page.evaluate(
  /**
   * ブラウザー内の「.split-preview」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    const preview = document.querySelector('.split-preview');
    const bounds = preview?.getBoundingClientRect();
    const hit = bounds
      ? document.elementFromPoint(bounds.left + bounds.width / 2, bounds.top + 1)
      : undefined;
    const block = hit?.closest('[data-source-from]')
      ?? [...(preview?.querySelectorAll('[data-source-from]') ?? [])]
        .find(
        /**
         * @returns 条件に一致した最初の要素。未検出時はundefined。
         */
        (element) => element.getBoundingClientRect().bottom > (bounds?.top ?? 0) + 1);
    const blockBounds = block?.getBoundingClientRect();
    return {
      source: document.querySelector('.cm-scroller')?.scrollTop ?? 0,
      preview: preview?.scrollTop ?? 0,
      previewOffset: Number(block?.getAttribute('data-source-from')),
      previewTopOffset: (blockBounds?.top ?? 0) - (bounds?.top ?? 0),
      debug: (window.__mveDebugLog ?? []).slice(-80)
    };
  });
  if (Math.abs(afterExternal.source - beforeExternal.source) > 1) throw new Error(`host synchronization moved source scroll: ${beforeExternal.source} -> ${afterExternal.source}`);
  if (afterExternal.previewOffset !== beforeExternal.previewOffset
    || Math.abs(afterExternal.previewTopOffset - beforeExternal.previewTopOffset) > 1) {
    throw new Error(`host synchronization moved preview viewport: ${JSON.stringify(beforeExternal)} -> ${JSON.stringify(afterExternal)}`);
  }
  const beforeTopInsertion = await page.evaluate(
  /**
   * ブラウザー内の「.split-preview」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    const preview = document.querySelector('.split-preview');
    const previewBounds = preview?.getBoundingClientRect();
    const hit = previewBounds
      ? document.elementFromPoint(previewBounds.left + previewBounds.width / 2, previewBounds.top + 1)
      : undefined;
    const previewBlock = hit?.closest('[data-source-from]')
      ?? [...(preview?.querySelectorAll('[data-source-from]') ?? [])]
        .find(
        /**
         * @returns 条件に一致した最初の要素。未検出時はundefined。
         */
        (element) => element.getBoundingClientRect().bottom > (previewBounds?.top ?? 0) + 1);
    const blockBounds = previewBlock?.getBoundingClientRect();
    const from = Number(previewBlock?.getAttribute('data-source-from'));
    const to = Math.max(from + 1, Number(previewBlock?.getAttribute('data-source-to')));
    const progress = previewBounds && blockBounds && blockBounds.top < previewBounds.top
      ? Math.min(1, Math.max(0, (previewBounds.top - blockBounds.top) / Math.max(1, blockBounds.height)))
      : 0;
    return {
      sourceOffset: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-offset')),
      sourceEndOffset: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-end-offset')),
      sourceTopOffset: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-top-offset')),
      previewOffset: Math.round(from + progress * (Math.max(from, to - 1) - from)),
      previewTopOffset: progress > 0 ? 0 : (blockBounds?.top ?? 0) - (previewBounds?.top ?? 0)
    };
  });
  const { insertedLength: topInsertionLength, documentLength: expectedTopInsertionDocumentLength } = await page.evaluate(
  /**
   * Host側の本文状態のfrom結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    const baseVersion = window.__mveHostVersion;
    const prefix = Array.from({ length: 40 },

    (_, index) => `# inserted-${index}\n\nbody\n\n`).join('');
    const change = { rangeOffset: 0, rangeLength: 0, text: prefix };
    window.__mveHostText = prefix + window.__mveHostText;
    window.__mveHostVersion += 1;
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'externalChanges', baseVersion, version: window.__mveHostVersion, changes: [change] }
    }));
    return { insertedLength: prefix.length, documentLength: window.__mveHostText.length };
  });
  try {
    await page.waitForFunction(
    /**
     * ブラウザー内に「.split-preview .rendered-markdown」が現れるまで待機する。
     * @param expectedLength - プレビューのdata-document-lengthと照合する期待本文長。
     */
    (expectedLength) => (
      Number(document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-document-length')) === expectedLength
    ), expectedTopInsertionDocumentLength);
  } catch (error) {
    const state = await page.evaluate(
    /**
     * ブラウザー内の「.source-editor」を読み取り、検証用の値へ変換する。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    () => ({
      sourceLength: document.querySelector('.source-editor')?.getAttribute('data-document-length'),
      previewLength: document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-document-length'),
      workerMeasures: performance.getEntriesByName('mve-preview-markdown-worker').map(
      /**
       * 各エントリからdurationを取り出して一覧化する。
       * @param entry - エントリのdurationを参照する走査対象。
       * @returns durationを取り出した変換結果の一覧。
       */
      (entry) => entry.duration)
    }));
    throw new Error(`external preview did not settle: ${JSON.stringify(state)}\nBrowser errors:\n${errors.join('\n')}`, { cause: error });
  }
  try {
    await page.waitForFunction(
    /**
     * ブラウザー内に「.source-editor」が現れるまで待機する。
     */
    ({ sourceOffset, previewOffset, insertedLength }) => {
      const currentSource = Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-offset'));
      const currentSourceEnd = Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-end-offset'));
      const preview = document.querySelector('.split-preview');
      const previewBounds = preview?.getBoundingClientRect();
      const hit = previewBounds
        ? document.elementFromPoint(previewBounds.left + previewBounds.width / 2, previewBounds.top + 1)
        : undefined;
      const previewBlock = hit?.closest('[data-source-from]')
        ?? [...(preview?.querySelectorAll('[data-source-from]') ?? [])]
          .find(
          /**
           * @returns 条件に一致した最初の要素。未検出時はundefined。
           */
          (element) => element.getBoundingClientRect().bottom > (previewBounds?.top ?? 0) + 1);
      const blockBounds = previewBlock?.getBoundingClientRect();
      const from = Number(previewBlock?.getAttribute('data-source-from'));
      const to = Math.max(from + 1, Number(previewBlock?.getAttribute('data-source-to')));
      const progress = previewBounds && blockBounds && blockBounds.top < previewBounds.top
        ? Math.min(1, Math.max(0, (previewBounds.top - blockBounds.top) / Math.max(1, blockBounds.height)))
        : 0;
      const currentPreview = Math.round(from + progress * (Math.max(from, to - 1) - from));
      const expectedSource = sourceOffset + insertedLength;
      const expectedPreview = previewOffset + insertedLength;
      return currentSource <= expectedSource
        && expectedSource <= currentSourceEnd
        && (Math.abs(currentPreview - expectedPreview) <= 32
          || (from <= expectedPreview && expectedPreview < to));
    }, { sourceOffset: beforeTopInsertion.sourceOffset, previewOffset: beforeTopInsertion.previewOffset, insertedLength: topInsertionLength });
  } catch (error) {
    const anchorState = await page.evaluate(
    /**
     * ブラウザー内の「.split-preview」を読み取り、検証用の値へ変換する。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    () => {
      const preview = document.querySelector('.split-preview');
      const previewBounds = preview?.getBoundingClientRect();
      const hit = previewBounds
        ? document.elementFromPoint(previewBounds.left + previewBounds.width / 2, previewBounds.top + 1)
        : undefined;
      const previewBlock = hit?.closest('[data-source-from]')
        ?? [...(preview?.querySelectorAll('[data-source-from]') ?? [])]
          .find(
          /**
           * @returns 条件に一致した最初の要素。未検出時はundefined。
           */
          (element) => element.getBoundingClientRect().bottom > (previewBounds?.top ?? 0) + 1);
      const blockBounds = previewBlock?.getBoundingClientRect();
      const from = Number(previewBlock?.getAttribute('data-source-from'));
      const to = Math.max(from + 1, Number(previewBlock?.getAttribute('data-source-to')));
      const progress = previewBounds && blockBounds && blockBounds.top < previewBounds.top
        ? Math.min(1, Math.max(0, (previewBounds.top - blockBounds.top) / Math.max(1, blockBounds.height)))
        : 0;
      return {
        sourceOffset: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-offset')),
        sourceEndOffset: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-end-offset')),
        previewOffset: Math.round(from + progress * (Math.max(from, to - 1) - from)),
        previewBlockFrom: from,
        previewBlockTo: to,
        previewProgress: progress,
        previewScrollTop: preview?.scrollTop,
        debug: (window.__mveDebugLog ?? []).slice(-100)
      };
    });
    throw new Error(`external viewport did not restore: before=${JSON.stringify(beforeTopInsertion)}, after=${JSON.stringify(anchorState)}, inserted=${topInsertionLength}`, { cause: error });
  }
  const afterTopInsertion = await page.evaluate(
  /**
   * ブラウザー内の「.split-preview」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    const preview = document.querySelector('.split-preview');
    const previewBounds = preview?.getBoundingClientRect();
    const hit = previewBounds
      ? document.elementFromPoint(previewBounds.left + previewBounds.width / 2, previewBounds.top + 1)
      : undefined;
    const previewBlock = hit?.closest('[data-source-from]')
      ?? [...(preview?.querySelectorAll('[data-source-from]') ?? [])]
        .find(
        /**
         * @returns 条件に一致した最初の要素。未検出時はundefined。
         */
        (element) => element.getBoundingClientRect().bottom > (previewBounds?.top ?? 0) + 1);
    const blockBounds = previewBlock?.getBoundingClientRect();
    const from = Number(previewBlock?.getAttribute('data-source-from'));
    const to = Math.max(from + 1, Number(previewBlock?.getAttribute('data-source-to')));
    const progress = previewBounds && blockBounds && blockBounds.top < previewBounds.top
      ? Math.min(1, Math.max(0, (previewBounds.top - blockBounds.top) / Math.max(1, blockBounds.height)))
      : 0;
    return {
      sourceOffset: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-offset')),
      sourceEndOffset: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-end-offset')),
      sourceTopOffset: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-top-offset')),
      previewOffset: Math.round(from + progress * (Math.max(from, to - 1) - from)),
      previewBlockFrom: from,
      previewBlockTo: to,
      previewTopOffset: progress > 0 ? 0 : (blockBounds?.top ?? 0) - (previewBounds?.top ?? 0)
    };
  });
  const mappedTopSourceOffset = beforeTopInsertion.sourceOffset + topInsertionLength;
  const mappedTopPreviewOffset = beforeTopInsertion.previewOffset + topInsertionLength;
  if (afterTopInsertion.sourceOffset > mappedTopSourceOffset
    || afterTopInsertion.sourceEndOffset < mappedTopSourceOffset
    || Math.abs(afterTopInsertion.sourceTopOffset - beforeTopInsertion.sourceTopOffset) > 1) {
    throw new Error(`top insertion moved source viewport: ${JSON.stringify(beforeTopInsertion)} -> ${JSON.stringify(afterTopInsertion)}`);
  }
  if (Math.abs(afterTopInsertion.previewOffset - mappedTopPreviewOffset) > 32
    && !(afterTopInsertion.previewBlockFrom <= mappedTopPreviewOffset
      && mappedTopPreviewOffset < afterTopInsertion.previewBlockTo)) {
    throw new Error(`top insertion moved preview viewport: ${JSON.stringify(beforeTopInsertion)} -> ${JSON.stringify(afterTopInsertion)}`);
  }
  if (!(await page.locator('.split-editor .cm-editor.cm-focused').count())) throw new Error('focused editor did not retain its natural focus');
  await sourceEditor.type('Y');
  await page.waitForTimeout(350);
  if (!(await page.evaluate(
  /**
   * Host側の本文状態のincludes結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveHostText.includes('second  \nXY')))) throw new Error('blank-line edit moved the caret');
  if (await page.evaluate(
  /**
   * Host側の本文状態のincludes結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveHostText.includes('\r'))) throw new Error('host protocol text is not LF-normalized');
  const queuedMessageStart = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    window.__mveAckDelay = 500;
    return window.__mveMessages.length;
  });
  await sourceEditor.press('A');
  await sourceEditor.press('B');
  await sourceEditor.press('C');
  await page.waitForTimeout(1_200);
  const queuedOperations = await page.evaluate(
  /**
   * ブラウザー内の「.cm-content」を読み取り、検証用の値へ変換する。
   * @param start - queued operationを実行する前のHostメッセージ配列長。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (start) => {
    window.__mveAckDelay = 0;
    return {
      operations: window.__mveMessages.slice(start).filter(
      /**
       * 種別「localChanges」のメッセージだけを残す。
       * @param message - メッセージのtypeを参照する走査対象。

       */
      (message) => message.type === 'localChanges'),
      hostText: window.__mveHostText,
      editorText: document.querySelector('.cm-content')?.textContent ?? ''
    };
  }, queuedMessageStart);
  if (queuedOperations.operations.length !== 2
    || !queuedOperations.hostText.includes('second  \nXYABC')
    || !queuedOperations.editorText.includes('XYABC')) {
    throw new Error(`rapid input was not collapsed to one in-flight and one follow-up operation: ${JSON.stringify(queuedOperations)}`);
  }
  await page.getByRole('tab', { name: 'ホーム', exact: true }).click();
  await page.locator('button[title^="元に戻す"]').click();
  await page.waitForTimeout(50);
  if (!(await page.evaluate(
  () => window.__mveHostText.startsWith('# inserted-0\n')))) {
    throw new Error('undo incorrectly reverted an external host change');
  }
  await page.locator('button[title^="やり直す"]').click();
  await page.waitForTimeout(50);

  const focusTarget = page.getByRole('button', { name: '検索', exact: true });
  await focusTarget.click();
  await page.waitForFunction(
  /**
   * ブラウザーのDOM状態が完了条件を満たすまで待機する。
   */
  () => document.activeElement?.getAttribute('aria-label') === '検索文字列');
  const activeBeforeBlurSync = await page.evaluate(
  () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent);
  await page.evaluate(
  () => {
    const baseVersion = window.__mveHostVersion;
    const change = { rangeOffset: window.__mveHostText.length, rangeLength: 0, text: '\nblurred-host-change' };
    window.__mveHostText += change.text;
    window.__mveHostVersion += 1;
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'externalChanges', baseVersion, version: window.__mveHostVersion, changes: [change] }
    }));
  });
  await page.waitForTimeout(50);
  const activeAfterBlurSync = await page.evaluate(
  () => document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent);
  if (activeAfterBlurSync !== activeBeforeBlurSync) {
    throw new Error(`blurred host synchronization stole focus: before=${JSON.stringify(activeBeforeBlurSync)}, after=${JSON.stringify(activeAfterBlurSync)}`);
  }
  await page.getByRole('tab', { name: '表示', exact: true }).click();
  const openSourceMessageStart = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveMessages.length);
  await page.getByRole('button', { name: 'テキストを右側に開く', exact: true }).click();
  await page.waitForFunction(
  /**
   * HostとWebviewのメッセージ状態が完了条件を満たすまで待機する。
   * @param start - ソースを開く操作前のHostメッセージ配列長。
   */
  (start) => window.__mveMessages.slice(start).some(
  /**

   * @param message - HostとWebviewの間で受け渡すメッセージ。
   */
  (message) => message.type === 'openSource'), openSourceMessageStart);
  const outline = page.locator('[title="アウトラインの表示/非表示"]');
  await outline.click();
  await page.locator('.outline-panel').waitFor({ state: 'hidden' });
  await page.waitForTimeout(300);
  await outline.click();
  await page.locator('.outline-panel').waitFor();
  await page.getByRole('button', { name: 'アウトラインを非表示', exact: true }).click();
  await page.locator('.outline-panel').waitFor({ state: 'hidden' });
  await page.waitForFunction(
  /**
   * Webviewの共有設定が完了条件を満たすまで待機する。
   */
  () => window.__mveGlobalSettings.outlineVisible === false);
  await page.waitForTimeout(300);
  await outline.click();
  await page.locator('.outline-panel').waitFor();
  await page.waitForFunction(
  /**
   * Webviewの共有設定が完了条件を満たすまで待機する。
   */
  () => window.__mveGlobalSettings.outlineVisible === true);
  await page.getByRole('button', { name: '検索', exact: true }).click();
  await page.getByRole('textbox', { name: '検索文字列' }).fill('Long section 150');
  await page.getByRole('button', { name: '次へ', exact: true }).click();
  await page.locator('.search-panel').getByRole('button', { name: '閉じる', exact: true }).click();
  const formatMessageStart = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveMessages.length);
  await page.getByRole('tab', { name: 'ホーム', exact: true }).click();
  await page.locator('button[title^="太字"]').click();
  await page.waitForTimeout(100);
  const formatOperation = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のslice結果を読み取り、検証用の値へ変換する。
   * @param start - 設定切替操作前のHostメッセージ配列長。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (start) => window.__mveMessages
    .slice(start)
    .find(
    /**
     * typeが条件に一致する最初のメッセージを取得する。
     * @param message - メッセージのtypeを参照する走査対象。
     * @returns 条件に一致した最初の要素。未検出時はundefined。
     */
    (message) => message.type === 'localChanges'), formatMessageStart);
  const expectedFormatOffset = await page.evaluate(
  () => window.__mveHostText.indexOf('**Long section 150**'));
  if (!formatOperation || formatOperation.changes.length !== 1
    || Math.abs(formatOperation.changes[0].rangeOffset - expectedFormatOffset) > 2
    || formatOperation.changes[0].rangeLength > 40) {
    throw new Error(`CRLF formatting produced a non-local change: ${JSON.stringify(formatOperation)}`);
  }
  await page.getByRole('button', { name: '検索', exact: true }).click();
  await page.getByRole('textbox', { name: '検索文字列' }).fill('first');
  await page.getByText('1/1', { exact: true }).waitFor();
  await page.getByRole('textbox', { name: '置換文字列' }).fill('replaced');
  await page.locator('.search-panel button').nth(2).click();
  await page.locator('.search-panel button').nth(4).click();

  await page.getByRole('tab', { name: '表示', exact: true }).click();
  await page.getByRole('button', { name: '左右分割', exact: true }).click();
  await page.locator('.split-editor').waitFor();
  const scrollSync = page.getByRole('button', { name: 'スクロール同期', exact: true });
  if (await scrollSync.getAttribute('aria-pressed') !== 'true') throw new Error('scroll sync is not enabled by default');
  await scrollSync.click();
  await page.waitForFunction(
  /**
   * ブラウザー内に「button[title=」が現れるまで待機する。
   */
  () => document.querySelector('button[title="テキストとプレビューのスクロール位置を同期します"]')?.getAttribute('aria-pressed') === 'false');
  const scrollSyncDisabledMessage = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のreverse結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => [...window.__mveMessages]
    .reverse()
    .find(
    /**
     * typeが条件に一致する最初のメッセージを取得する。
     * @param message - メッセージのtypeを参照する走査対象。
     * @returns 条件に一致した最初の要素。未検出時はundefined。
     */
    (message) => message.type === 'setScrollSyncEnabled'));
  if (scrollSyncDisabledMessage?.enabled !== false) throw new Error(`scroll sync OFF was not sent to host: ${JSON.stringify(scrollSyncDisabledMessage)}`);
  await page.waitForTimeout(300);
  const previewBeforeDisabledSourceScroll = await page.locator('.split-preview').evaluate(
  /**
   * ブラウザー内の状態を読み取り、検証用の値へ変換する。
   * @param element - スクロール同期前のプレビュー領域。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => element.scrollTop);
  await page.locator('.cm-scroller').dispatchEvent('wheel', { deltaY: 1 });
  await page.locator('.cm-scroller').evaluate(
  /**
   * ブラウザー内の状態を読み取り、検証用の値へ変換する。
   * @param element - スクロール同期確認のため位置を変えるソーススクローラー。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => {
    const maximum = element.scrollHeight - element.clientHeight;
    element.scrollTop = element.scrollTop < maximum / 2 ? maximum : 0;
  });
  await page.waitForTimeout(150);
  const disabledScrollPositions = await page.evaluate(
  /**
   * ブラウザー内の「.cm-scroller」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => ({
    source: document.querySelector('.cm-scroller')?.scrollTop ?? 0,
    preview: document.querySelector('.split-preview')?.scrollTop ?? 0
  }));
  if (Math.abs(disabledScrollPositions.preview - previewBeforeDisabledSourceScroll) > 1) {
    throw new Error(`scroll sync OFF still moved the other pane: ${JSON.stringify(disabledScrollPositions)}`);
  }
  await page.evaluate(
  ({ text, version }) => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'init', text, version, uri: 'file:///C:/another-document.md', settings: window.__mveGlobalSettings }
  })), { text: await page.evaluate(
  /**
   * Host側の本文状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveHostText), version: await page.evaluate(
  /**
   * Webviewの実行状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveHostVersion) });
  await outline.click();
  await page.locator('.outline-panel').waitFor({ state: 'hidden' });
  await page.waitForFunction(
  /**
   * Webviewの共有設定が完了条件を満たすまで待機する。
   */
  () => window.__mveGlobalSettings.outlineVisible === false);
  await page.evaluate(
  ({ text, version }) => window.dispatchEvent(new MessageEvent('message', {
    data: { type: 'init', text, version, uri: 'file:///C:/third-document.md', settings: window.__mveGlobalSettings }
  })), { text: await page.evaluate(
  /**
   * Host側の本文状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveHostText), version: await page.evaluate(
  /**
   * Webviewの実行状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveHostVersion) });
  await page.locator('.outline-panel').waitFor({ state: 'hidden' });
  await page.waitForTimeout(300);
  await outline.click();
  await page.locator('.outline-panel').waitFor();
  if (await scrollSync.getAttribute('aria-pressed') !== 'false') throw new Error('scroll sync setting did not persist across documents');
  await scrollSync.click();
  await page.waitForFunction(
  /**
   * ブラウザー内に「button[title=」が現れるまで待機する。
   */
  () => document.querySelector('button[title="テキストとプレビューのスクロール位置を同期します"]')?.getAttribute('aria-pressed') === 'true');
  await page.evaluate(
  /**
   * Webviewの実行状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    window.__mveDebugEnabled = true;
    window.__mveDebugLog = [];
  });
  await page.locator('.cm-scroller').dispatchEvent('wheel', { deltaY: -10_000 });
  await page.locator('.cm-scroller').evaluate(
  /**
   * ブラウザー内の状態を読み取り、検証用の値へ変換する。
   * @param element - 先頭位置へ移動するソーススクローラー。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => { element.scrollTop = 0; });
  await page.waitForTimeout(150);
  const topScrollState = await page.evaluate(
  /**
   * ブラウザー内の「.cm-scroller」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => ({
    source: document.querySelector('.cm-scroller')?.scrollTop ?? Number.POSITIVE_INFINITY,
    preview: document.querySelector('.split-preview')?.scrollTop ?? Number.POSITIVE_INFINITY
  }));
  if (topScrollState.source > 1 || topScrollState.preview > 1) {
    throw new Error(`source top scroll did not synchronize to preview top: ${JSON.stringify(topScrollState)}`);
  }
  await page.evaluate(
  /**
   * ブラウザー内の「.split-preview」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    window.__mveBottomScrollSamples = [];
    window.__mveBottomScrollSampler = window.setInterval(

    () => {
      const preview = document.querySelector('.split-preview');
      if (!preview) return;
      window.__mveBottomScrollSamples.push({
        at: performance.now(),
        gap: preview.scrollHeight - preview.clientHeight - preview.scrollTop
      });
    }, 16);
  });
  await page.locator('.cm-scroller').dispatchEvent('wheel', { deltaY: 10_000 });
  await page.locator('.cm-scroller').evaluate(
  /**
   * ブラウザー内の状態を読み取り、検証用の値へ変換する。
   * @param element - 末尾位置へ移動するソーススクローラー。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => { element.scrollTop = element.scrollHeight; });
  await page.waitForTimeout(800);
  const bottomScrollState = await page.evaluate(
  /**
   * ブラウザー内の「.cm-scroller」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    window.clearInterval(window.__mveBottomScrollSampler);
    const source = document.querySelector('.cm-scroller');
    const preview = document.querySelector('.split-preview');
    const samples = window.__mveBottomScrollSamples ?? [];
    return {
      sourceGap: source ? source.scrollHeight - source.clientHeight - source.scrollTop : Number.POSITIVE_INFINITY,
      previewGap: preview ? preview.scrollHeight - preview.clientHeight - preview.scrollTop : Number.POSITIVE_INFINITY,
      minimumPreviewGap: samples.length ? Math.min(...samples.map(
      /**
       * 各sampleからgapを取り出して一覧化する。
       * @param sample - sampleのgapを参照する走査対象。
       * @returns gapを取り出した変換結果の一覧。
       */
      (sample) => sample.gap)) : Number.POSITIVE_INFINITY,
      samples: samples.slice(-12),
      debug: (window.__mveDebugLog ?? []).slice(-30)
    };
  });
  if (bottomScrollState.sourceGap > 1 || bottomScrollState.previewGap > 1) {
    throw new Error(`source bottom scroll did not remain synchronized at preview bottom: ${JSON.stringify(bottomScrollState)}`);
  }
  await page.locator('.split-preview').dispatchEvent('wheel', { deltaY: -10_000 });
  await page.locator('.split-preview').evaluate(
  /**
   * ブラウザー内の状態を読み取り、検証用の値へ変換する。
   * @param element - 先頭位置へ移動するプレビュー領域。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => { element.scrollTop = 0; });
  await page.waitForTimeout(150);
  const reverseTopScrollState = await page.evaluate(
  /**
   * ブラウザー内の「.cm-scroller」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => ({
    source: document.querySelector('.cm-scroller')?.scrollTop ?? Number.POSITIVE_INFINITY,
    preview: document.querySelector('.split-preview')?.scrollTop ?? Number.POSITIVE_INFINITY
  }));
  if (reverseTopScrollState.source > 1 || reverseTopScrollState.preview > 1) {
    throw new Error(`preview top scroll did not synchronize to source top: ${JSON.stringify(reverseTopScrollState)}`);
  }
  await page.locator('.split-preview').dispatchEvent('wheel', { deltaY: 10_000 });
  await page.locator('.split-preview').evaluate(
  /**
   * ブラウザー内の状態を読み取り、検証用の値へ変換する。
   * @param element - 末尾位置へ移動するプレビュー領域。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => { element.scrollTop = element.scrollHeight; });
  await page.waitForTimeout(300);
  const reverseBottomScrollState = await page.evaluate(
  /**
   * ブラウザー内の「.cm-scroller」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    const source = document.querySelector('.cm-scroller');
    const preview = document.querySelector('.split-preview');
    return {
      sourceGap: source ? source.scrollHeight - source.clientHeight - source.scrollTop : Number.POSITIVE_INFINITY,
      previewGap: preview ? preview.scrollHeight - preview.clientHeight - preview.scrollTop : Number.POSITIVE_INFINITY,
      debug: (window.__mveDebugLog ?? []).slice(-40)
    };
  });
  if (reverseBottomScrollState.sourceGap > 1 || reverseBottomScrollState.previewGap > 1) {
    throw new Error(`preview bottom scroll did not synchronize to source bottom: ${JSON.stringify(reverseBottomScrollState)}`);
  }
  const divider = page.locator('.split-divider');
  const before = await page.locator('.split-editor').evaluate(
  (element) => getComputedStyle(element).gridTemplateColumns);
  const bounds = await divider.boundingBox();
  if (!bounds) throw new Error('split divider is not visible');
  await page.mouse.move(bounds.x + 4, bounds.y + 10);
  await page.mouse.down();
  await page.mouse.move(bounds.x + 60, bounds.y + 10);
  await page.mouse.up();
  const after = await page.locator('.split-editor').evaluate(
  (element) => getComputedStyle(element).gridTemplateColumns);
  if (before === after) throw new Error('split divider did not resize');
  const zoomBefore = await page.locator('.status-bar').textContent();
  await page.locator('.editor-area').dispatchEvent('wheel', { deltaY: -100, ctrlKey: true });
  await page.waitForFunction(
  /**
   * ブラウザー内に「.status-bar」が現れるまで待機する。
   * @param value - ズーム操作前のステータス表示文字列。
   */
  (value) => document.querySelector('.status-bar')?.textContent !== value, zoomBefore);
  await page.waitForTimeout(300);
  const resizedBottomScrollState = await page.evaluate(
  /**
   * ブラウザー内の「.cm-scroller」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    window.__mveDebugEnabled = false;
    const source = document.querySelector('.cm-scroller');
    const preview = document.querySelector('.split-preview');
    return {
      sourceGap: source ? source.scrollHeight - source.clientHeight - source.scrollTop : Number.POSITIVE_INFINITY,
      previewGap: preview ? preview.scrollHeight - preview.clientHeight - preview.scrollTop : Number.POSITIVE_INFINITY
    };
  });
  if (resizedBottomScrollState.sourceGap > 1 || resizedBottomScrollState.previewGap > 1) {
    throw new Error(`pane resize or zoom did not preserve synchronized bottom: ${JSON.stringify(resizedBottomScrollState)}`);
  }
  // 幅 850px 以下で上下に並ぶときは、境界線を縦方向へドラッグして行の分割比が変わること(横方向のままに戻る回帰の検出)。
  const wideViewport = page.viewportSize();
  await page.setViewportSize({ width: 800, height: 900 });
  await page.waitForFunction(
  /** 境界線の向きが上下の並びに切り替わるまで待機する。 */
  () => document.querySelector('.split-divider')?.getAttribute('aria-orientation') === 'horizontal');
  const stackedBefore = await page.locator('.split-editor').evaluate(
  (element) => getComputedStyle(element).gridTemplateRows);
  const stackedBounds = await divider.boundingBox();
  if (!stackedBounds) throw new Error('stacked split divider is not visible');
  await page.mouse.move(stackedBounds.x + 40, stackedBounds.y + stackedBounds.height / 2);
  await page.mouse.down();
  await page.mouse.move(stackedBounds.x + 40, stackedBounds.y + stackedBounds.height / 2 + 80);
  await page.mouse.up();
  const stackedAfter = await page.locator('.split-editor').evaluate(
  (element) => getComputedStyle(element).gridTemplateRows);
  if (stackedBefore === stackedAfter) throw new Error(`stacked split divider did not resize vertically: ${stackedBefore}`);
  if (wideViewport) await page.setViewportSize(wideViewport);

  await page.locator('.cm-scroller').dispatchEvent('wheel', { deltaY: 1 });
  await page.locator('.cm-scroller').evaluate(
  /**
   * ブラウザー内の状態を読み取り、検証用の値へ変換する。
   * @param element - スクロール比率を設定するソーススクローラー。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (element) => { element.scrollTop = (element.scrollHeight - element.clientHeight) * 0.55; });
  await page.waitForTimeout(150);
  const anchorsBeforeModeChange = await page.evaluate(
  /**
   * ブラウザー内の「.split-preview」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    const preview = document.querySelector('.split-preview');
    const previewBounds = preview?.getBoundingClientRect();
    const hit = previewBounds
      ? document.elementFromPoint(previewBounds.left + previewBounds.width / 2, previewBounds.top + 1)
      : undefined;
    const previewBlock = hit?.closest('[data-source-from]')
      ?? [...(preview?.querySelectorAll('[data-source-from]') ?? [])]
        .find(
        /**
         * @returns 条件に一致した最初の要素。未検出時はundefined。
         */
        (element) => element.getBoundingClientRect().bottom > (previewBounds?.top ?? 0) + 1);
    const blockBounds = previewBlock?.getBoundingClientRect();
    const from = Number(previewBlock?.getAttribute('data-source-from'));
    const to = Math.max(from + 1, Number(previewBlock?.getAttribute('data-source-to')));
    const progress = previewBounds && blockBounds && blockBounds.top < previewBounds.top
      ? Math.min(1, Math.max(0, (previewBounds.top - blockBounds.top) / Math.max(1, blockBounds.height)))
      : 0;
    return {
      source: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-offset')),
      sourceEnd: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-end-offset')),
      sourceTopOffset: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-top-offset')),
      preview: Math.round(from + progress * (Math.max(from, to - 1) - from)),
      previewBlockFrom: from,
      previewBlockTo: to,
      previewTopOffset: progress > 0 ? 0 : (blockBounds?.top ?? 0) - (previewBounds?.top ?? 0)
    };
  });
  await page.setViewportSize({ width: 1050, height: 720 });
  await page.waitForTimeout(150);
  await page.waitForTimeout(500);
  const anchorsAfterWindowResize = await page.evaluate(
  /**
   * ブラウザー内の「.split-preview」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    const preview = document.querySelector('.split-preview');
    const previewBounds = preview?.getBoundingClientRect();
    const hit = previewBounds
      ? document.elementFromPoint(previewBounds.left + previewBounds.width / 2, previewBounds.top + 1)
      : undefined;
    const previewBlock = hit?.closest('[data-source-from]')
      ?? [...(preview?.querySelectorAll('[data-source-from]') ?? [])]
        .find(
        /**
         * @returns 条件に一致した最初の要素。未検出時はundefined。
         */
        (element) => element.getBoundingClientRect().bottom > (previewBounds?.top ?? 0) + 1);
    const blockBounds = previewBlock?.getBoundingClientRect();
    const from = Number(previewBlock?.getAttribute('data-source-from'));
    const to = Math.max(from + 1, Number(previewBlock?.getAttribute('data-source-to')));
    const progress = previewBounds && blockBounds && blockBounds.top < previewBounds.top
      ? Math.min(1, Math.max(0, (previewBounds.top - blockBounds.top) / Math.max(1, blockBounds.height)))
      : 0;
    return {
      source: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-offset')),
      sourceEnd: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-end-offset')),
      sourceTopOffset: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-top-offset')),
      preview: Math.round(from + progress * (Math.max(from, to - 1) - from)),
      previewBlockFrom: from,
      previewBlockTo: to,
      previewTopOffset: progress > 0 ? 0 : (blockBounds?.top ?? 0) - (previewBounds?.top ?? 0)
    };
  });
  if (anchorsAfterWindowResize.source > anchorsBeforeModeChange.source
    || anchorsAfterWindowResize.sourceEnd < anchorsBeforeModeChange.source
    || (Math.abs(anchorsAfterWindowResize.preview - anchorsBeforeModeChange.preview) > 1
      && !(anchorsAfterWindowResize.previewBlockFrom <= anchorsBeforeModeChange.preview
        && anchorsBeforeModeChange.preview < anchorsAfterWindowResize.previewBlockTo))
    || Math.abs(anchorsAfterWindowResize.sourceTopOffset - anchorsBeforeModeChange.sourceTopOffset) > 20
    || Math.abs(anchorsAfterWindowResize.previewTopOffset - anchorsBeforeModeChange.previewTopOffset) > 20) {
    throw new Error(`window resize did not preserve pane anchors: ${JSON.stringify(anchorsBeforeModeChange)} -> ${JSON.stringify(anchorsAfterWindowResize)}`);
  }

  await page.getByRole('button', { name: 'テキストのみ', exact: true }).click();
  await page.locator('.split-source-pane').waitFor();
  await page.locator('.split-preview').waitFor({ state: 'hidden' });
  await page.waitForFunction(
  /**
   * ブラウザー内に「.source-editor」が現れるまで待機する。
   * @param target - ソースビューポートに含まれるか確認する見出しの本文オフセット。
   */
  (target) => {
    const editor = document.querySelector('.source-editor');
    const from = Number(editor?.getAttribute('data-viewport-offset'));
    const to = Number(editor?.getAttribute('data-viewport-end-offset'));
    return from <= target && target <= to;
  }, anchorsBeforeModeChange.source, { timeout: 2_000 });
  if (!(await page.locator('.cm-visible-space').count())) throw new Error('source whitespace markers are missing');
  if (!(await page.locator('.cm-content span[class*="ͼ"], .cm-content .tok-keyword, .cm-content .tok-string').count())) {
    throw new Error('source syntax highlighting is missing');
  }
  // 折り返し幅の変化後、data-viewport-*は再計測の途中で一瞬だけ旧値を公開することがある。
  // scrollTopは動いていないため、単発の読み取りではなく、アンカーが可視範囲に戻るまで待ってから判定する。
  await page.waitForFunction(
  /**
   * 切替前のソースアンカーが、現在公開されている可視範囲に含まれるまで待つ。
   * @param target - 切替前に記録したソース本文のオフセット。
   */
  (target) => {
    const editor = document.querySelector('.source-editor');
    const from = Number(editor?.getAttribute('data-viewport-offset'));
    const to = Number(editor?.getAttribute('data-viewport-end-offset'));
    return from <= target && target <= to;
  }, anchorsBeforeModeChange.source, { timeout: 2_000 }).catch(() => undefined);
  const sourceAfterModeChange = await page.evaluate(
  /**
   * ブラウザー内の「.source-editor」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    return {
      source: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-offset')),
      sourceEnd: Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-end-offset'))
    };
  });
  if (sourceAfterModeChange.source > anchorsBeforeModeChange.source
    || sourceAfterModeChange.sourceEnd < anchorsBeforeModeChange.source) {
    throw new Error(`text-only mode did not preserve the source anchor: ${JSON.stringify(anchorsBeforeModeChange.source)} -> ${JSON.stringify(sourceAfterModeChange)}`);
  }
  await page.getByRole('button', { name: 'プレビューのみ', exact: true }).click();
  await page.locator('.split-preview').waitFor();
  await page.locator('.split-source-pane').waitFor({ state: 'hidden' });
  await page.waitForTimeout(50);
  const previewAfterModeChange = await page.evaluate(
  /**
   * ブラウザー内の「.split-preview」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    const preview = document.querySelector('.split-preview');
    const previewBounds = preview?.getBoundingClientRect();
    const hit = previewBounds
      ? document.elementFromPoint(previewBounds.left + previewBounds.width / 2, previewBounds.top + 1)
      : undefined;
    const previewBlock = hit?.closest('[data-source-from]')
      ?? [...(preview?.querySelectorAll('[data-source-from]') ?? [])]
        .find(
        /**
         * @returns 条件に一致した最初の要素。未検出時はundefined。
         */
        (element) => element.getBoundingClientRect().bottom > (previewBounds?.top ?? 0) + 1);
    const blockBounds = previewBlock?.getBoundingClientRect();
    const from = Number(previewBlock?.getAttribute('data-source-from'));
    const to = Math.max(from + 1, Number(previewBlock?.getAttribute('data-source-to')));
    const progress = previewBounds && blockBounds && blockBounds.top < previewBounds.top
      ? Math.min(1, Math.max(0, (previewBounds.top - blockBounds.top) / Math.max(1, blockBounds.height)))
      : 0;
    return {
      offset: Math.round(from + progress * (Math.max(from, to - 1) - from)),
      from,
      to
    };
  });
  if (Math.abs(previewAfterModeChange.offset - anchorsBeforeModeChange.preview) > 1
    && !(previewAfterModeChange.from <= anchorsBeforeModeChange.preview
      && anchorsBeforeModeChange.preview < previewAfterModeChange.to)) {
    throw new Error('preview-only mode did not preserve the preview anchor');
  }

  const previewOnlyOutlineOffset = await page.evaluate(
  () => window.__mveHostText.indexOf('## Long section 120'));
  await page.getByRole('button', { name: 'Long section 120', exact: true }).click();
  await page.locator('.split-source-pane').waitFor({ state: 'hidden' });
  if (await page.getByRole('button', { name: 'プレビューのみ', exact: true }).getAttribute('aria-pressed') !== 'true') {
    throw new Error('outline navigation changed preview-only mode');
  }
  await page.waitForFunction(
  /**
   * ブラウザー内に「.split-preview」が現れるまで待機する。
   * @param target - プレビュービューポート内に表示されるか確認する見出しの本文オフセット。
   */
  (target) => {
    const preview = document.querySelector('.split-preview');
    const previewBounds = preview?.getBoundingClientRect();
    const targetBlock = [...(preview?.querySelectorAll('[data-source-from]') ?? [])].find(
    (element) => {
      const from = Number(element.getAttribute('data-source-from'));
      const to = Math.max(from + 1, Number(element.getAttribute('data-source-to')));
      return from <= target && target < to;
    });
    const targetBounds = targetBlock?.getBoundingClientRect();
    return Boolean(previewBounds && targetBounds
      && targetBounds.bottom > previewBounds.top
      && targetBounds.top < previewBounds.bottom);
  }, previewOnlyOutlineOffset);

  await page.getByRole('button', { name: '左右分割', exact: true }).click();
  await page.locator('.split-source-pane').waitFor();
  await page.getByRole('button', { name: 'Long section 120', exact: true }).click();
  const caretBeforePreview = await page.evaluate(
  () => window.__mveHostText.indexOf('## Long section 120'));
  await page.waitForFunction(
  /**
   * ブラウザー内に「.source-editor」が現れるまで待機する。
   * @param target - ソースビューポートに含まれるか確認する見出しの本文オフセット。
   */
  (target) => {
    const from = Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-offset'));
    const to = Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-end-offset'));
    return from <= target && target <= to;
  }, caretBeforePreview);
  await page.waitForFunction(
  /**
   * ブラウザー内に「.split-preview」が現れるまで待機する。
   * @param target - プレビュービューポート内に表示されるか確認するキャレットの本文オフセット。
   */
  (target) => {
    const preview = document.querySelector('.split-preview');
    const previewBounds = preview?.getBoundingClientRect();
    const targetBlock = [...(preview?.querySelectorAll('.markdown-source-block') ?? [])].find(
    (element) => {
      const from = Number(element.getAttribute('data-source-from'));
      const to = Math.max(from + 1, Number(element.getAttribute('data-source-to')));
      return from <= target && target < to;
    });
    const targetBounds = targetBlock?.getBoundingClientRect();
    return Boolean(previewBounds && targetBounds
      && targetBounds.bottom > previewBounds.top
      && targetBounds.top < previewBounds.bottom);
  }, caretBeforePreview);
  await page.waitForTimeout(400);
  const outlineSplitState = await page.evaluate(
  /**
   * ブラウザー内の「.split-preview」を読み取り、検証用の値へ変換する。
   * @param target - プレビュービューポート内に表示されるか確認する見出しの本文オフセット。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (target) => {
    const preview = document.querySelector('.split-preview');
    const previewBounds = preview?.getBoundingClientRect();
    const targetBlock = [...(preview?.querySelectorAll('.markdown-source-block') ?? [])].find(
    (element) => {
      const from = Number(element.getAttribute('data-source-from'));
      const to = Math.max(from + 1, Number(element.getAttribute('data-source-to')));
      return from <= target && target < to;
    });
    const targetBounds = targetBlock?.getBoundingClientRect();
    const sourceFrom = Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-offset'));
    const sourceTo = Number(document.querySelector('.source-editor')?.getAttribute('data-viewport-end-offset'));
    return {
      sourceContainsTarget: sourceFrom <= target && target <= sourceTo,
      previewContainsTarget: Boolean(previewBounds && targetBounds
        && targetBounds.bottom > previewBounds.top
        && targetBounds.top < previewBounds.bottom),
      previewTop: previewBounds && targetBounds ? targetBounds.top - previewBounds.top : Number.NaN
    };
  }, caretBeforePreview);
  if (!outlineSplitState.sourceContainsTarget
    || !outlineSplitState.previewContainsTarget
    || !Number.isFinite(outlineSplitState.previewTop)) {
    throw new Error(`outline split panes lost synchronization: ${JSON.stringify(outlineSplitState)}`);
  }

  await page.getByRole('tab', { name: '出力', exact: true }).click();
  await page.getByRole('button', { name: '印刷プレビュー', exact: true }).click();
  await page.locator('.pdf-preview-shell').waitFor();
  if (await page.locator('.pdf-settings-panel').count() !== 0) {
    throw new Error('Print preview opened the print settings panel unexpectedly.');
  }
  await page.waitForTimeout(50);
  const printPreviewAnchor = await page.evaluate(
  /**
   * ブラウザー内の「.editor-area」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    const container = document.querySelector('.editor-area');
    const top = container?.getBoundingClientRect().top ?? 0;
    return [...document.querySelectorAll('.pdf-preview-content [data-source-from]')].find(
    /**
     * @returns 条件に一致した最初の要素。未検出時はundefined。
     */
    (element) => element.getBoundingClientRect().bottom > top + 1)?.getAttribute('data-source-from');
  });
  if (printPreviewAnchor !== String(caretBeforePreview)) throw new Error(`print preview mode did not preserve the preview anchor: expected=${caretBeforePreview}, actual=${printPreviewAnchor}`);
  const previewPrefixLength = await page.evaluate(
  () => {
    const baseVersion = window.__mveHostVersion;
    const prefix = '# preview-external\n\n';
    const change = { rangeOffset: 0, rangeLength: 0, text: prefix };
    window.__mveHostText = prefix + window.__mveHostText;
    window.__mveHostVersion += 1;
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'externalChanges', baseVersion, version: window.__mveHostVersion, changes: [change] }
    }));
    return prefix.length;
  });
  await page.waitForTimeout(50);
  await page.getByRole('button', { name: '印刷プレビュー', exact: true }).click();
  await page.getByRole('button', { name: '印刷設定', exact: true }).click();
  await page.locator('.pdf-settings-panel').waitFor();
  await page.locator('.pdf-settings-panel').getByRole('button', { name: '閉じる', exact: true }).click();
  await page.locator('.split-source-pane').waitFor();
  await page.locator('.cm-content').press('!');
  await page.waitForTimeout(100);
  const selectionRestored = await page.evaluate(
  /**
   * Host側の本文状態のslice結果を読み取り、検証用の値へ変換する。
  * @returns ブラウザー内で読み取った値または変換結果。
   */
  ({ offset, prefixLength }) =>
    window.__mveHostText.slice(offset + prefixLength, offset + prefixLength + 1) === '!',
  { offset: caretBeforePreview, prefixLength: previewPrefixLength });
  if (!selectionRestored) throw new Error('preview-only external insertion did not map the unmounted source selection');
  await page.evaluate(
  /**
   * ブラウザーのDOM状態のfor結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    window.__mveImeEvents = [];
    for (const type of ['compositionstart', 'compositionupdate', 'compositionend', 'beforeinput', 'input']) {
      document.addEventListener(type,
      /**
       * イベントで一覧追加を実行する。
       * @param event - IME compositionと入力の詳細を記録するDOM event。
       */
      (event) => window.__mveImeEvents.push({ type, data: event.data, inputType: event.inputType }), true);
    }
  });
  const imeStart = await page.evaluate(
  /**
   * ブラウザー内の「.source-editor」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => Number(document.querySelector('.source-editor')?.getAttribute('data-selection-from')));
  await cdp.send('Input.imeSetComposition', { text: '変', selectionStart: 1, selectionEnd: 1 });
  await page.waitForTimeout(10);
  const imeAfterFirst = await page.evaluate(
  /**
   * ブラウザー内の「.cm-content」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => ({
    hostTail: window.__mveHostText.slice(-50),
    editorTail: document.querySelector('.cm-content')?.textContent?.slice(-50),
    localCount: window.__mveMessages.filter(
    /**
     * 種別「localChanges」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'localChanges').length,
    events: window.__mveImeEvents
  }));
  await page.waitForTimeout(10);
  await page.evaluate(
  () => {
    const baseVersion = window.__mveHostVersion;
    const change = { rangeOffset: window.__mveHostText.length, rangeLength: 0, text: '\nime-external' };
    window.__mveHostText += change.text;
    window.__mveHostVersion += 1;
    window.dispatchEvent(new MessageEvent('message', {
      data: { type: 'externalChanges', baseVersion, version: window.__mveHostVersion, changes: [change] }
    }));
  });
  // Windows日本語IMEが予測候補の確定時までpreedit選択を入力開始位置へ置く経路を再現する。
  await cdp.send('Input.imeSetComposition', { text: '変換', selectionStart: 0, selectionEnd: 0 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
  await cdp.send('Input.insertText', { text: '変換' });
  await page.waitForTimeout(250);
  const imeResult = await page.evaluate(
  /**
   * ブラウザー内の「.cm-content」を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => ({
    hasInput: window.__mveHostText.includes('変'),
    hasExternal: window.__mveHostText.endsWith('ime-external'),
    tail: window.__mveHostText.slice(-80),
    resyncs: window.__mveMessages.filter(
    /**
     * 種別「requestResync」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'requestResync').length,
    editorTail: document.querySelector('.cm-content')?.textContent?.slice(-80),
    selectionFrom: Number(document.querySelector('.source-editor')?.getAttribute('data-selection-from')),
    selectionTo: Number(document.querySelector('.source-editor')?.getAttribute('data-selection-to')),
    events: window.__mveImeEvents
  }));
  if (!imeResult.hasInput || !imeResult.hasExternal) {
    throw new Error(`host synchronization during composition lost IME input or external text: ${JSON.stringify(imeResult)}`);
  }
  const expectedImeSelection = imeStart + '変換'.length;
  if (imeResult.selectionFrom !== expectedImeSelection || imeResult.selectionTo !== expectedImeSelection) {
    throw new Error(`quick IME confirmation left the caret at the composition start: expected=${expectedImeSelection}, actual=${JSON.stringify(imeResult)}`);
  }

  const unackedResyncStart = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のfilter結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    window.__mveHoldLocalOperations = true;
    return window.__mveMessages.filter(
    /**
     * 種別「requestResync」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'requestResync').length;
  });
  await page.locator('.cm-content').press('u');
  await page.waitForFunction(
  /**
   * Webviewの実行状態が完了条件を満たすまで待機する。
   */
  () => window.__mveHeldOperations.length === 1);
  await page.evaluate(
  /**
   * Host側の本文状態のshift結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    const operation = window.__mveHeldOperations.shift();
    const externalText = 'unacked-external\n';
    const externalBaseVersion = window.__mveHostVersion;
    window.__mveHostText = externalText + window.__mveHostText;
    window.__mveHostVersion += 1;
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'externalChanges',
        baseVersion: externalBaseVersion,
        version: window.__mveHostVersion,
        changes: [{ rangeOffset: 0, rangeLength: 0, text: externalText }],
        clientId: 'other-panel',
        opId: 'other-operation'
      }
    }));
    const mappedChanges = operation.changes.map(
    (change) => ({
      ...change,
      rangeOffset: change.rangeOffset + externalText.length
    }));
    const ackBaseVersion = window.__mveHostVersion;
    for (const change of [...mappedChanges].sort(
    /**
     * 2つの値を比較して並び順を決める。
     * @param left - 比較対象の左側の値。
     * @param right - 比較対象の右側の値。
     * @returns 2つの要素の順序を示す数値。
     */
    (left, right) => right.rangeOffset - left.rangeOffset)) {
      window.__mveHostText = window.__mveHostText.slice(0, change.rangeOffset)
        + change.text
        + window.__mveHostText.slice(change.rangeOffset + change.rangeLength);
    }
    window.__mveHostVersion += 1;
    window.__mveHoldLocalOperations = false;
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'editAck',
        clientId: operation.clientId,
        opId: operation.opId,
        baseVersion: ackBaseVersion,
        version: window.__mveHostVersion,
        changes: mappedChanges
      }
    }));
  });
  await page.waitForTimeout(20);
  const unackedResult = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のfilter結果を読み取り、検証用の値へ変換する。
   * @param resyncStart - 操作前のrequestResyncメッセージ数。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (resyncStart) => ({
    resyncs: window.__mveMessages.filter(
    /**
     * 種別「requestResync」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'requestResync').length - resyncStart,
    converged: window.__mveHostText.includes('unacked-external\n') && window.__mveHostText.includes('u'),
    requests: window.__mveMessages.filter(
    /**
     * 種別「requestResync」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'requestResync').slice(resyncStart)
  }), unackedResyncStart);
  if (unackedResult.resyncs !== 0 || !unackedResult.converged) {
    throw new Error(`unacknowledged external edit did not rebase: ${JSON.stringify(unackedResult)}`);
  }

  const mixedStart = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のfilter結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => ({
    localCount: window.__mveMessages.filter(
    /**
     * 種別「localChanges」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'localChanges').length,
    resyncCount: window.__mveMessages.filter(
    /**
     * 種別「requestResync」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'requestResync').length
  }));
  for (let index = 0; index < 50; index += 1) {
    const beforeLocal = await page.evaluate(
    /**
     * HostとWebviewのメッセージ状態のfilter結果を読み取り、検証用の値へ変換する。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    () => window.__mveMessages.filter(
    /**
     * 種別「localChanges」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'localChanges').length);
    await page.locator('.cm-content').press('x');
    await page.waitForFunction(
    /**
     * HostとWebviewのメッセージ状態が完了条件を満たすまで待機する。
     * @param count - 操作前のlocalChangesメッセージ数。
     */
    (count) => window.__mveMessages.filter(
    /**
     * 種別「localChanges」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'localChanges').length > count, beforeLocal);
    const localOperation = await page.evaluate(
    /**
     * HostとWebviewのメッセージ状態のfilter結果を読み取り、検証用の値へ変換する。
     * @param count - localChanges配列から操作を取り出す0始まりの添字。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    (count) => window.__mveMessages
      .filter(
      /**
       * 種別「localChanges」のメッセージだけを残す。
       * @param message - メッセージのtypeを参照する走査対象。

       */
      (message) => message.type === 'localChanges')[count], beforeLocal);
    if (!localOperation) throw new Error(`local operation ${index} was not captured`);
    // 実ホストはローカルWorkspaceEditのACKを先に返し、その後の外部変更を配信する。
    // ACK前に外部通知を注入すると、プロトコル順序自体が壊れたテストになり、
    // 実装の競合処理ではなくテストのタイミングを検証してしまう。
    await page.waitForFunction(
    /**
     * Webviewの実行状態が完了条件を満たすまで待機する。
     * @param opId - ACKメッセージ内で照合するローカル操作ID。
     */
    (opId) => window.__mveAcks.some(
    /**

     * @param message - HostとWebviewの間で受け渡すメッセージ。
     */
    (message) => message.opId === opId), localOperation.opId);
    await page.evaluate(
    (iteration) => {
      const baseVersion = window.__mveHostVersion;
      const text = `mix-${iteration}\n`;
      const change = { rangeOffset: 0, rangeLength: 0, text };
      window.__mveHostText = text + window.__mveHostText;
      window.__mveHostVersion += 1;
      window.dispatchEvent(new MessageEvent('message', {
        data: { type: 'externalChanges', baseVersion, version: window.__mveHostVersion, changes: [change] }
      }));
    }, index);
  }
  await page.waitForTimeout(50);
  const mixedResult = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のfilter結果を読み取り、検証用の値へ変換する。
   * @param start - 操作前のlocalChanges件数とrequestResync件数のスナップショット。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (start) => ({
    localCount: window.__mveMessages.filter(
    /**
     * 種別「localChanges」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'localChanges').length - start.localCount,
    resyncCount: window.__mveMessages.filter(
    /**
     * 種別「requestResync」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'requestResync').length - start.resyncCount,
    hasFirst: window.__mveHostText.includes('mix-0\n'),
    hasLast: window.__mveHostText.startsWith('mix-49\n')
  }), mixedStart);
  if (mixedResult.localCount !== 50 || mixedResult.resyncCount !== 0 || !mixedResult.hasFirst || !mixedResult.hasLast) {
    throw new Error(`100 mixed local/external operations did not converge: ${JSON.stringify(mixedResult)}`);
  }
  await page.evaluate(
  /**
   * Webviewの実行状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => { window.__mveAckDelay = 150; });
  await page.locator('.cm-content').press('Backspace');
  await page.waitForFunction(
  /**
   * HostとWebviewのメッセージ状態が完了条件を満たすまで待機する。
   */
  () => {
    const operation = [...window.__mveMessages].reverse().find(
    /**
     * typeが条件に一致する最初のメッセージを取得する。
     * @param message - メッセージのtypeを参照する走査対象。
     * @returns 条件に一致した最初の要素。未検出時はundefined。
     */
    (message) => message.type === 'localChanges');
    return operation?.changes[0]?.rangeLength === 1;
  });
  const resyncMessageCounts = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のreverse結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => {
    const operation = [...window.__mveMessages].reverse().find(
    /**
     * typeが条件に一致する最初のメッセージを取得する。
     * @param message - メッセージのtypeを参照する走査対象。
     * @returns 条件に一致した最初の要素。未検出時はundefined。
     */
    (message) => message.type === 'localChanges');
    const change = operation.changes[0];
    const withoutLocalDelete = window.__mveHostText.slice(0, change.rangeOffset)
      + '!'
      + window.__mveHostText.slice(change.rangeOffset);
    window.__mveHostText = withoutLocalDelete.slice(0, change.rangeOffset)
      + '?'
      + withoutLocalDelete.slice(change.rangeOffset + 1);
    window.__mveHostVersion += 1;
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'resyncRequired',
        clientId: operation.clientId,
        opId: operation.opId,
        operationApplied: true,
        text: window.__mveHostText,
        version: window.__mveHostVersion,
        reason: 'smoke conflict'
      }
    }));
    return {
      local: window.__mveMessages.filter(
      /**
       * 種別「localChanges」のメッセージだけを残す。
       * @param message - メッセージのtypeを参照する走査対象。

       */
      (message) => message.type === 'localChanges').length,
      resync: window.__mveMessages.filter(
      /**
       * 種別「requestResync」のメッセージだけを残す。
       * @param message - メッセージのtypeを参照する走査対象。

       */
      (message) => message.type === 'requestResync').length
    };
  });
  await page.waitForTimeout(250);
  const resyncResult = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のfilter結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => ({
    local: window.__mveMessages.filter(
    /**
     * 種別「localChanges」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'localChanges').length,
    resync: window.__mveMessages.filter(
    /**
     * 種別「requestResync」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'requestResync').length
  }));
  if (resyncResult.local !== resyncMessageCounts.local
    || resyncResult.resync !== resyncMessageCounts.resync) {
    throw new Error(`settled operation resync did not converge silently: ${JSON.stringify({ resyncMessageCounts, resyncResult })}`);
  }
  const retryLoopStart = await page.evaluate(
  /**
   * HostとWebviewのメッセージ状態のfilter結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => ({
    local: window.__mveMessages.filter(
    /**
     * 種別「localChanges」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'localChanges').length,
    resync: window.__mveMessages.filter(
    /**
     * 種別「requestResync」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'requestResync').length
  }));
  await page.evaluate(
  /**
   * Webviewの実行状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => { window.__mveHoldLocalOperations = true; });
  await sourceEditor.type('retry-loop-input');
  await page.waitForFunction(
  /**
   * Webviewの実行状態が完了条件を満たすまで待機する。
   */
  () => window.__mveHeldOperations.length === 1);
  const firstHeld = await page.evaluate(
  /**
   * Webviewの実行状態のshift結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveHeldOperations.shift());
  await page.evaluate(
  (operation) => {
    const version = window.__mveHostVersion;
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'resyncRequired',
        clientId: operation.clientId,
        opId: operation.opId,
        operationApplied: false,
        text: window.__mveHostText,
        version,
        reason: 'same snapshot retry-loop test'
      }
    }));
  }, firstHeld);
  await page.waitForFunction(
  /**
   * Webviewの実行状態が完了条件を満たすまで待機する。
   */
  () => window.__mveHeldOperations.length === 1);
  const secondHeld = await page.evaluate(
  /**
   * Webviewの実行状態のshift結果を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => window.__mveHeldOperations.shift());
  await page.evaluate(
  (operation) => {
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'resyncRequired',
        clientId: operation.clientId,
        opId: operation.opId,
        operationApplied: false,
        text: window.__mveHostText,
        version: window.__mveHostVersion,
        reason: 'same snapshot retry-loop test repeated'
      }
    }));
  }, secondHeld);
  await page.waitForTimeout(100);
  const retryLoopResult = await page.evaluate(
  /**
   * ブラウザー内の「.cm-content」を読み取り、検証用の値へ変換する。
   * @param start - 操作前のlocalChanges件数とrequestResync件数のスナップショット。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (start) => ({
    local: window.__mveMessages.filter(
    /**
     * 種別「localChanges」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'localChanges').length - start.local,
    resync: window.__mveMessages.filter(
    /**
     * 種別「requestResync」のメッセージだけを残す。
     * @param message - メッセージのtypeを参照する走査対象。

     */
    (message) => message.type === 'requestResync').length - start.resync,
    held: window.__mveHeldOperations.length,
    inputStillVisible: document.querySelector('.cm-content')?.textContent?.includes('retry-loop-input') ?? false
  }), retryLoopStart);
  if (retryLoopResult.local !== 2 || retryLoopResult.resync !== 0 || retryLoopResult.held !== 0 || !retryLoopResult.inputStillVisible) {
    throw new Error(`same-snapshot resync retried indefinitely or lost input: ${JSON.stringify(retryLoopResult)}`);
  }
  await page.evaluate(
  /**
   * Webviewの実行状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => { window.__mveHoldLocalOperations = false; });
  await sourceEditor.type(' recovered');
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   */
  () => window.__mveHostText.includes('retry-loop-input recovered'));
  await page.evaluate(
  /**
   * Webviewの実行状態を読み取り、検証用の値へ変換する。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  () => { window.__mveAckDelay = 0; });
  await page.locator('.split-preview').waitFor();
  for (let index = 0; index < 10; index += 1) {
    const currentZoom = await page.evaluate(
    /**
     * ブラウザー内の「.split-preview .rendered-markdown」を読み取り、検証用の値へ変換する。
     * @returns ブラウザー内で読み取った値または変換結果。
     */
    () => Number.parseFloat(
      document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-mve-image-zoom') ?? '',
    ));
    if (!Number.isFinite(currentZoom)) throw new Error('normal preview zoom state was unavailable for image smoke');
    if (currentZoom === 1) break;
    const previousZoom = String(currentZoom);
    await page.locator('.editor-area').dispatchEvent('wheel', {
      deltaY: currentZoom > 1 ? 100 : -100,
      ctrlKey: true,
    });
    await page.waitForFunction(
    /**
     * ブラウザー内に「.split-preview .rendered-markdown」が現れるまで待機する。
     * @param value - 操作前に設定されている画像ズーム属性値。
     */
    (value) => document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-mve-image-zoom') !== value, previousZoom);
  }
  await page.waitForFunction(
  /**
   * ブラウザー内に「.split-preview .rendered-markdown」が現れるまで待機する。
   */
  () => document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-mve-image-zoom') === '1');
  const imageSmokeSource = `# Image zoom smoke\n\n<img src="${zoomImageSource}" width="160" alt="zoom image">\n`;
  await page.evaluate(
  /**
   * Host側の本文状態のreplace結果を読み取り、検証用の値へ変換する。
   * @param text - HostからWebviewへ通知する置換後Markdown本文。
   * @returns ブラウザー内で読み取った値または変換結果。
   */
  (text) => {
    const previousText = window.__mveHostText;
    const baseVersion = window.__mveHostVersion;
    window.__mveHostText = text;
    window.__mvePhysicalText = text.replace(/\n/g, '\r\n');
    window.__mveHostVersion += 1;
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'externalChanges',
        baseVersion,
        version: window.__mveHostVersion,
        changes: [{ rangeOffset: 0, rangeLength: previousText.length, text }]
      }
    }));
  }, imageSmokeSource);
  await page.waitForFunction(
  /**
   * Host側の本文状態が完了条件を満たすまで待機する。
   * @param text - Hostへ反映されることを期待するMarkdown本文。
   */
  (text) => window.__mveHostText === text, imageSmokeSource);
  await page.waitForFunction(
  /**
   * ブラウザー内に「.split-preview .rendered-markdown」が現れるまで待機する。
   * @param length - プレビューのdata-document-lengthと照合する期待本文長。
   */
  (length) => Number(
    document.querySelector('.split-preview .rendered-markdown')?.getAttribute('data-document-length'),
  ) === length, imageSmokeSource.length);
  await runImageZoomSmoke();
  await runDrawioClickSmoke(page);
  await runMermaidDrawioSmoke(page);
  await runUnsizedImageWidthSmoke(page);
  await runEditorLinkSmoke(page);
  await runRibbonSplitButtonSmoke(page);
  /**
   * Excel形式のHTML表ではセル境界を使い、引用符なしのプレーンテキスト内の改行をセル内へ保持する。
   */
  const multilineClipboard = {
    plainText: 'ID\tNotes\tStatus\r\nA-01\tfirst line\nsecond line\n\nfourth line\topen\r\nA-02\tfirst line\n    indented value\tclosed',
    html: '<table><tbody><tr><td>ID</td><td>Notes</td><td>Status</td></tr><tr><td>A-01</td><td>first line<br>\n    second line<br>\n    <br>\n    fourth line</td><td>open</td></tr><tr><td>A-02</td><td>first line<br>\n    <span style="mso-spacerun:yes">&nbsp;&nbsp;&nbsp; </span>indented value</td><td>closed</td></tr></tbody></table>',
    pngBytes: [137, 80, 78, 71, 13, 10, 26, 10],
    expected: [
      '| A-01 | first line<br>second line<br><br>fourth line | open |',
      '| A-02 | first line<br>    indented value | closed |',
    ],
  };
  const multilineClipboardBase = '# Clipboard paste smoke\n';
  await page.evaluate((text) => {
    const previousText = window.__mveHostText;
    const baseVersion = window.__mveHostVersion;
    window.__mveHostText = text;
    window.__mvePhysicalText = text.replace(/\n/g, '\r\n');
    window.__mveHostVersion += 1;
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'externalChanges',
        baseVersion,
        version: window.__mveHostVersion,
        changes: [{ rangeOffset: 0, rangeLength: previousText.length, text }],
      },
    }));
  }, multilineClipboardBase);
  await page.waitForFunction((text) => window.__mveHostText === text, multilineClipboardBase);
  const pasteTarget = page.locator('.split-editor .cm-content');
  await pasteTarget.click();
  await page.keyboard.press('Control+End');
  const pasteEventState = await page.evaluate((clipboard) => {
    const target = document.querySelector('.split-editor .cm-content');
    if (!target) throw new Error('The source editor was not available for the clipboard smoke.');
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', clipboard.plainText);
    clipboardData.setData('text/html', clipboard.html);
    clipboardData.items.add(new File([Uint8Array.from(clipboard.pngBytes)], 'excel-copy.png', { type: 'image/png' }));
    const imageItems = Array.from(clipboardData.items).filter((item) => item.kind === 'file' && item.type === 'image/png').length;
    const saveImagesBefore = window.__mveMessages.filter((message) => message.type === 'saveImages').length;
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData });
    target.dispatchEvent(event);
    return {
      defaultPrevented: event.defaultPrevented,
      hasQuotes: clipboard.plainText.includes('"'),
      imageItems,
      saveImagesBefore,
    };
  }, multilineClipboard);
  if (!pasteEventState.defaultPrevented || pasteEventState.hasQuotes || pasteEventState.imageItems !== 1) {
    throw new Error('The multiline HTML table paste was not intercepted as unquoted clipboard data: ' + JSON.stringify(pasteEventState));
  }
  await page.waitForFunction(
  /**
   * Host側の本文にセル内の複数改行と実データの先頭空白が表として反映されるまで待つ。
   * @param expected - 貼り付け後に保持する各表行。
   */
  (expected) => expected.every((row) => window.__mveHostText.includes(row)), multilineClipboard.expected);
  const saveImagesAfter = await page.evaluate(() =>
    window.__mveMessages.filter((message) => message.type === 'saveImages').length);
  if (saveImagesAfter !== pasteEventState.saveImagesBefore) {
    throw new Error('The Excel table clipboard was saved as an image.');
  }
  await runTableEditorPasteSmoke(page);
  await context.close();
  if (errors.length) throw new Error(errors.join('\n'));
  console.log('高速スモーク: 空CRLF文書の単一改行同期、LFプロトコル、画像保存先設定、表編集、フォーカス非介入、スクロール同期設定、スクロール保持、分割表示、ズーム、空白可視化、ハイライトを確認しました。');
} catch (error) {
  if (error !== TABLE_EDITOR_PASTE_ONLY_COMPLETE) throw error;
} finally {
  await browser.close();
  await webviewServer.close();
}

/**
 * 表編集UIへExcel形式のHTML表を貼り付け、保存されたセル内改行を確認する。
 * @param page - Webviewを表示しているChromiumページ。
 * @returns 貼り付け後のMarkdown本文が期待したセル行を保持した場合に解決する。
 */
async function runTableEditorPasteSmoke(page) {
  const tableEditorPasteSource = [
    '| Name | Notes | Status |',
    '| --- | --- | --- |',
    '| existing | prior | open |',
    '',
  ].join('\n');
  await page.evaluate(
  /**
   * 確認用のMarkdown表をHostからWebviewへ同期する。
   * @param text - 表編集UIで貼り付ける前のMarkdown本文。
   */
  (text) => {
    const previousText = window.__mveHostText;
    const baseVersion = window.__mveHostVersion;
    window.__mveHostText = text;
    window.__mvePhysicalText = text.replace(/\n/g, '\r\n');
    window.__mveHostVersion += 1;
    window.dispatchEvent(new MessageEvent('message', {
      data: {
        type: 'externalChanges',
        baseVersion,
        version: window.__mveHostVersion,
        changes: [{ rangeOffset: 0, rangeLength: previousText.length, text }],
      },
    }));
  }, tableEditorPasteSource);
  await page.waitForFunction(
  /**
   * 確認用の表がHost本文へ同期されるまで待つ。
   * @param text - 同期を期待するMarkdown本文。
   */
  (text) => window.__mveHostText === text, tableEditorPasteSource);
  await page.locator('.split-editor .cm-line').filter({ hasText: '| existing | prior | open |' }).click();
  await page.getByRole('tab', { name: '表', exact: true }).click();
  await page.getByRole('button', { name: '表を編集', exact: true }).click();
  await page.locator('.mve-table-editor').waitFor();
  const tableEditorPasteTarget = page.locator('[data-table-cell="1:0"]');
  await tableEditorPasteTarget.click();
  const tableEditorPasteEvent = await tableEditorPasteTarget.evaluate(
  /**
   * 表編集セルへExcel形式のHTML表と引用符なしTSVを同時に貼り付ける。
   * @param clipboard - HTML表と改行入りプレーンテキストを持つ確認用クリップボードデータ。
   * @returns 貼り付けがUIに捕捉されたかを示す状態。
   */
  (target, clipboard) => {
    const clipboardData = new DataTransfer();
    clipboardData.setData('text/plain', clipboard.plainText);
    clipboardData.setData('text/html', clipboard.html);
    clipboardData.items.add(new File([Uint8Array.from(clipboard.pngBytes)], 'excel-copy.png', { type: 'image/png' }));
    const event = new ClipboardEvent('paste', { bubbles: true, cancelable: true, clipboardData });
    target.dispatchEvent(event);
    const imageItems = Array.from(clipboardData.items)
      .filter(
      /**
       * @param item - クリップボード内の画像または文字列項目。
       * @returns PNGファイル項目である場合はtrue。
       */
      (item) => item.kind === 'file' && item.type === 'image/png').length;
    return { defaultPrevented: event.defaultPrevented, imageItems };
  }, {
    pngBytes: [137, 80, 78, 71, 13, 10, 26, 10],
    plainText: 'A-01\tfirst line\nsecond line\n\nfourth line\topen\nA-02\tfirst line\n    indented value\tclosed\nR-01\ttop\topen\n\tbottom\tclosed\nC-01\t\tspanned\nR-02\tcontinued cell line\nnext line\ttop-0\topen\n\tbottom-0\tclosed\nG-02\tnew group\topen',
    html: '<table><tbody><tr><td>A-01</td><td>first line<br>\n    second line<br>\n    <br>\n    fourth line</td><td>open</td></tr><tr><td>A-02</td><td>first line<br>\n    <span style="mso-spacerun:yes">&nbsp;&nbsp;&nbsp; </span>indented value</td><td>closed</td></tr><tr><td rowspan="2">R-01</td><td>top</td><td>open</td></tr><tr><td>bottom</td><td>closed</td></tr><tr><td colspan="2">C-01</td><td>spanned</td></tr><tr><td rowspan="0">R-02<br>continued cell line</td><td>top-0</td><td>open</td></tr><tr><td>bottom-0</td><td>closed</td></tr></tbody><tbody><tr><td>G-02</td><td>new group</td><td>open</td></tr></tbody></table>',
  });
  if (!tableEditorPasteEvent.defaultPrevented || tableEditorPasteEvent.imageItems !== 1) {
    throw new Error('The table editor did not intercept the Excel HTML table paste.');
  }
  await page.getByRole('button', { name: '閉じて反映', exact: true }).click();
  await page.locator('.mve-table-editor').waitFor({ state: 'detached' });
  const tableEditorPasteExpected = [
    '| A-01 | first line<br>second line<br><br>fourth line | open |',
    '| A-02 | first line<br>    indented value | closed |',
    '| R-01 | top | open |',
    '|  | bottom | closed |',
    '| C-01 |  | spanned |',
    '| R-02<br>continued cell line | top-0 | open |',
    '|  | bottom-0 | closed |',
    '| G-02 | new group | open |',
  ];
  await page.waitForFunction(() => window.__mveHostText.includes('| A-01 |'));
  const tableEditorPasteResult = await page.evaluate(() => window.__mveHostText);
  console.log(`表編集UIのExcel貼り付け結果:\n${tableEditorPasteResult}`);
  if (!tableEditorPasteExpected.every((row) => tableEditorPasteResult.includes(row))) {
    throw new Error(`表編集UIでセル内改行が保持されませんでした。\n${tableEditorPasteResult}`);
  }
}
