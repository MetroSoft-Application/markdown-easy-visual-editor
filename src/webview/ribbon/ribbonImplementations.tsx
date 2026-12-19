/**
 * @fileoverview リボン項目の実装を定義し、ボタン・入力コントロール・状態表示をReact要素へ接続する。
 */
import React, { useEffect, useRef, useState } from "react";
import type { EditorTheme } from "../../shared/protocol";
import {
  DEFAULT_MERMAID_FONT_SIZE,
  MAX_MERMAID_FONT_SIZE,
  MIN_MERMAID_FONT_SIZE,
  normalizeMermaidFontSize,
} from "../../shared/protocol";
import { normalizeFontFamily } from "../../shared/fontFamily";
import { TEXT_COLOR_HEX, TEXT_COLOR_IDS } from "../../shared/textColor";
import { setPreviewImageResizeControlsVisible } from "../preview/previewImageResizeControls";
import { setPreviewMermaidDrawioButtonVisible } from "../preview/previewMermaidDrawioButton";
import {
  getPreviewHeadingNumbering,
  setPreviewHeadingNumbering,
  subscribePreviewHeadingNumbering,
} from "../preview/previewHeadingNumbering";
import {
  normalizeHeadingNumberingMode,
  type HeadingNumberingMode,
} from "../../shared/headingNumbering";
import {
  applyTextColorToActiveSource,
  clearInlineFormattingWithTextColor,
  readActiveSourceTextColor,
} from "../editor/textColorController";
import { sharedVsCodeApi } from "../runtime/vscodeApi";
import type {
  RibbonControlFieldDefinition,
  RibbonItemDefinition,
} from "./ribbonDefinitionTypes";
import type { RibbonItemId } from "./ribbonIds";
import { BLANK_LINE_SNIPPET } from "./ribbonSnippets";
import type {
  RibbonButtonState,
  RibbonButtonImplementation,
  RibbonControlImplementation,
  RibbonImplementationContext,
  RibbonItemImplementation,
  RibbonHeaderImplementationId,
  TableAction,
} from "./ribbonTypes";
import { isConvertButtonDisabled } from "./ribbonConvert";
import { OutputPresetSelect } from "../components/OutputPresetManager";
import { RibbonSplitMenuButton } from "./RibbonSplitMenuButton";

/**
 * 見出し番号の選択欄。現在の値はpreviewHeadingNumberingを購読して表示し、Hostの設定通知（別ウィンドウでの変更を含む）にも追従する。
 * @param props.label - 選択欄の前に表示するラベル。
 * @param props.title - ツールチップ。未指定なら付けない。
 * @param props.choices - 値と表示名の選択肢。値はHeadingNumberingModeのいずれか。
 * @returns ラベル付きの選択欄。
 */
function HeadingNumberingSelect({
  label,
  title,
  choices,
}: {
  label: string;
  title?: string;
  choices: ReadonlyArray<{ value: string; label: string }>;
}): React.JSX.Element {
  const [value, setValue] = useState<HeadingNumberingMode>(getPreviewHeadingNumbering);
  useEffect(
    /** 番号付けモードの変化を購読し、アンマウント時に解除する。 */
    () => subscribePreviewHeadingNumbering(setValue),
    [],
  );
  return (
    <label className="ribbon-select-label" title={title}>
      {label}
      <select
        className="mve-heading-numbering-select"
        value={value}
        onChange={
          /**
           * 選んだモードをプレビューへ反映し、Hostへ保存を依頼する。
           * @param event - 選択欄のchangeイベント。
           */
          (event) => setPreviewHeadingNumbering(normalizeHeadingNumberingMode(event.target.value))
        }
      >
        {choices.map(
          /**
           * 選択肢を1つのoption要素にする。
           * @param choice - 値と表示名。
           * @returns option要素。
           */
          (choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ),
        )}
      </select>
    </label>
  );
}

const button = /**
 * リボンボタンのコマンド処理と表示状態を定義する。
 * @param onClick - ボタン操作をHostまたは編集面へ通知する関数。
 * @param options - 呼び出し側が指定する処理設定。
 * @returns クリック処理と表示状態を持つリボンボタン実装。
 */ (
  onClick: RibbonButtonImplementation["onClick"],
  options: Omit<RibbonButtonImplementation, "kind" | "onClick"> = {},
): RibbonButtonImplementation => ({
  kind: "button",
  onClick,
  ...options,
});

const control = /**
 * リボンの入力コントロールを定義する。
 * @param render - リボン項目の表示要素を生成する関数。
 * @returns 表示処理を持つリボン入力コントロール実装。
 */ (
  render: RibbonControlImplementation["render"],
): RibbonControlImplementation => ({
  kind: "control",
  render,
});

const editDisabled = /**
 * 読み取り専用状態から編集操作の無効条件を求める。
 * @param state - 現在の編集・表示状態。
 * @returns 条件が成立したかを示す真偽値。
 */ (state: RibbonButtonState): boolean => state.readOnly;

const activeMark = /**
 * 指定したMarkdown書式が選択範囲で有効か判定する関数を作る。
 * @param mark - リボン実装で受け渡す文字列。
 * @returns 指定書式の有効状態を返す判定関数。
 */ (mark: string) =>
  /**
   * 指定したMarkdown書式が選択範囲で有効か判定する。
   * @param state - 現在の編集・表示状態。
   * @returns 条件が成立したかを示す真偽値。
   */
  (state: RibbonButtonState) =>
    Boolean(state.activeMarks[mark]);

/**
 * リボン項目IDと実行実装を対応付ける定義表。
 */
export const RIBBON_IMPLEMENTATIONS: Record<
  RibbonItemId,
  RibbonItemImplementation
> = {
  undo: button(
    /**
     * クリック時にリボン操作「undo」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "historyCommand", command: "undo" }),
  ),
  redo: button(
    /**
     * クリック時にリボン操作「redo」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "historyCommand", command: "redo" }),
  ),
  style: control(
    /**
     * リボンの設定値と文言から入力コントロールを生成する。
     * @param context - 編集状態、表示文言、コマンド通知を含むリボン表示コンテキスト。
     * @param definition - ラベルと選択肢を含むリボン項目定義。
     * @param resolveLabel - ローカライズキーを表示文言へ変換する関数。
     * @returns リボンに表示する入力コントロール。
     */
    (context, definition, resolveLabel) => (
      <label className="ribbon-select-label">
        {resolveLabel(definition.label)}
        <select
          disabled={context.readOnly}
          defaultValue="0"
          onChange={
            /**
             * 選択された見出しレベルをheadingコマンドとして通知する。
             * @param event - 見出しレベルselectの変更値を数値化してheading commandへ渡すchange event。
             */
            (event) =>
              context.onCommand({
                type: "heading",
                level: Number(event.target.value),
              })
          }
        >
          {(definition.options?.choices ?? []).map(
            /**
             * 各choiceから値を取り出して一覧化する。
             * @param choice - choiceの値を参照する走査対象。
             * @returns 値を取り出した変換結果の一覧。
             */
            (choice) => (
              <option key={choice.value} value={choice.value}>
                {resolveLabel(choice.label)}
              </option>
            ),
          )}
        </select>
      </label>
    ),
  ),
  quote: button(
    /**
     * クリック時にリボン操作「quote」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "sourceAction", action: "quote" }),
    { disabled: editDisabled },
  ),
  bulletList: button(
    /**
     * クリック時にリボン操作「bulletList」を編集面へ通知する。
     */
    ({ onCommand }) =>
      onCommand({ type: "sourceAction", action: "bulletList" }),
    { disabled: editDisabled },
  ),
  orderedList: button(
    /**
     * クリック時にリボン操作「orderedList」を編集面へ通知する。
     */
    ({ onCommand }) =>
      onCommand({ type: "sourceAction", action: "orderedList" }),
    { disabled: editDisabled },
  ),
  taskList: button(
    /**
     * クリック時にリボン操作「taskList」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "sourceAction", action: "taskList" }),
    { disabled: editDisabled },
  ),
  indent: button(
    /**
     * クリック時にリボン操作「indent」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "sourceAction", action: "indent" }),
    { disabled: editDisabled },
  ),
  outdent: button(
    /**
     * クリック時にリボン操作「outdent」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "sourceAction", action: "outdent" }),
    { disabled: editDisabled },
  ),
  bold: button(
    /**
     * クリック時にリボン操作「bold」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "sourceAction", action: "bold" }),
    { disabled: editDisabled, active: activeMark("bold") },
  ),
  italic: button(
    /**
     * クリック時にリボン操作「italic」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "sourceAction", action: "italic" }),
    { disabled: editDisabled, active: activeMark("italic") },
  ),
  strike: button(
    /**
     * クリック時にリボン操作「strike」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "sourceAction", action: "strike" }),
    { disabled: editDisabled, active: activeMark("strike") },
  ),
  underline: button(
    /**
     * クリック時にリボン操作「underline」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "sourceAction", action: "underline" }),
    { disabled: editDisabled, active: activeMark("underline") },
  ),
  highlight: button(
    /**
     * クリック時にリボン操作「highlight」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "sourceAction", action: "highlight" }),
    { disabled: editDisabled, active: activeMark("highlight") },
  ),
  code: button(
    /**
     * クリック時にリボン操作「inlineCode」を編集面へ通知する。
     */
    ({ onCommand }) =>
      onCommand({ type: "sourceAction", action: "inlineCode" }),
    { disabled: editDisabled, active: activeMark("inlineCode") },
  ),
  superscript: button(
    /**
     * クリック時にリボン操作「sup」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "sourceAction", action: "sup" }),
    { disabled: editDisabled },
  ),
  subscript: button(
    /**
     * クリック時にリボン操作「sub」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "sourceAction", action: "sub" }),
    { disabled: editDisabled },
  ),
  textColor: control(
    /**
     * リボンの設定値と文言から入力コントロールを生成する。
     * @param context - 編集状態、表示文言、コマンド通知を含むリボン表示コンテキスト。
     * @param definition - ラベルと選択肢を含むリボン項目定義。
     * @param resolveLabel - ローカライズキーを表示文言へ変換する関数。
     * @returns リボンに表示する入力コントロール。
     */
    (context, definition, resolveLabel) => (
      <label className="ribbon-select-label">
        {context.textColorText.label}
        <select
          className="mve-text-color-select"
          value={context.textColorChoice}
          disabled={context.readOnly}
          onFocus={() =>
            context.setTextColorChoice(readActiveSourceTextColor() ?? "default")
          }
          onChange={
            /**
             * change操作を表示または編集状態へ反映する。
             * @param event - 文字色selectの選択値を本文へ適用するchange event。
             */
            (event) => {
              const value = event.target
                .value as typeof context.textColorChoice;
              if (value === "mixed") return;
              applyTextColorToActiveSource(
                value === "default" ? undefined : value,
              );
              context.setTextColorChoice(value);
            }
          }
          style={
            context.textColorChoice !== "default" &&
            context.textColorChoice !== "mixed"
              ? { color: TEXT_COLOR_HEX[context.textColorChoice] }
              : undefined
          }
        >
          <option value="mixed" disabled>
            {context.textColorText.mixed}
          </option>
          <option value="default">{context.textColorText.defaultColor}</option>
          {TEXT_COLOR_IDS.map(
            /**
             * 各文字色プリセットを選択肢として表示する。
             * @param color - 選択肢にする文字色プリセットID。
             * @returns 色見本付きの選択肢。
             */
            (color) => (
              <option
                key={color}
                value={color}
                style={{ color: TEXT_COLOR_HEX[color] }}
              >
                {`● ${context.textColorText.colors[color]}`}
              </option>
            ),
          )}
        </select>
      </label>
    ),
  ),
  clearInline: button(
    /**
     * クリック時にリボン操作「clearInline」を編集面へ通知する。
     */
    ({ onCommand }) => {
      if (!clearInlineFormattingWithTextColor()) {
        onCommand({ type: "sourceAction", action: "clearInline" });
      }
    },
    { disabled: editDisabled },
  ),
  clearBlock: button(
    /**
     * クリック時にリボン操作「clearBlock」を編集面へ通知する。
     */
    ({ onCommand }) =>
      onCommand({ type: "sourceAction", action: "clearBlock" }),
    { disabled: editDisabled },
  ),
  link: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "link" }),
    { disabled: editDisabled },
  ),
  image: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "image" }),
    { disabled: editDisabled },
  ),
  drawio: button(
    /** draw.io編集情報付きSVGの作成とリンク挿入を要求する。 */
    ({ onCommand }) => onCommand({ type: "drawio" }),
    { disabled: editDisabled },
  ),
  tableSize: control(
    /**
     * リボンの設定値と文言から入力コントロールを生成する。
     * @param context - 編集状態、表示文言、コマンド通知を含むリボン表示コンテキスト。
     * @param definition - ラベルと選択肢を含むリボン項目定義。
     * @param resolveLabel - ローカライズキーを表示文言へ変換する関数。
     * @returns リボンに表示する入力コントロール。
     */
    (context, definition, resolveLabel) => {
      const rows = getControlField(definition, "rows");
      const columns = getControlField(definition, "columns");
      return (
        <>
          <label>
            {resolveLabel(rows.label)}
            <input
              type="number"
              min={rows.min}
              disabled={context.readOnly}
              value={context.tableRows}
              onChange={
                /**
                 * change操作を表示または編集状態へ反映する。
                 * @param event - 表の行数入力を最小値以上の整数へ調整するchange event。
                 */
                (event) =>
                  context.setTableRows(
                    clampNumber(event.target.value, rows.min ?? 0),
                  )
              }
            />
          </label>
          <label>
            {resolveLabel(columns.label)}
            <input
              type="number"
              min={columns.min}
              disabled={context.readOnly}
              value={context.tableColumns}
              onChange={
                /**
                 * change操作を表示または編集状態へ反映する。
                 * @param event - 表の列数入力を最小値以上の整数へ調整するchange event。
                 */
                (event) =>
                  context.setTableColumns(
                    clampNumber(event.target.value, columns.min ?? 0),
                  )
              }
            />
          </label>
        </>
      );
    },
  ),
  insertTable: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand, tableRows, tableColumns }) =>
      onCommand({
        type: "tableInsert",
        rows: tableRows,
        columns: tableColumns,
      }),
    { disabled: editDisabled },
  ),
  horizontalRule: button(
    /**
     * クリック時にリボン操作「horizontalRule」を編集面へ通知する。
     */
    ({ onCommand }) =>
      onCommand({ type: "sourceAction", action: "horizontalRule" }),
    { disabled: editDisabled },
  ),
  hardBreak: button(
    /**
     * クリック時にリボン操作「hardBreak」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "sourceAction", action: "hardBreak" }),
    { disabled: editDisabled },
  ),
  blankLine: button(
    /**
     * プレビュー用の空行として、カーソル位置へ`<br>`と空行を挿入する。挿入内容と末尾空行の理由は`BLANK_LINE_SNIPPET`を参照。
     */
    ({ onCommand }) => onCommand({ type: "insert", value: BLANK_LINE_SNIPPET }),
    { disabled: editDisabled },
  ),
  codeBlock: control(
    /**
     * コードブロックの分割ボタンを生成する。本体は最後に選んだ言語（初期値はプレーンテキスト）でコードブロックにし、
     * 「▾」で言語の一覧を開く。選択中の文字列がある場合の動き（選択範囲を囲む）は codeBlock コマンドのとおりで、変更しない。
     * 読み取り専用と Textile 文書では、Ribbon が readOnly を true にして渡すため、本体と「▾」の両方が無効になる。
     * @param context - 編集状態、表示文言、最後に選んだ言語、コマンド通知を含むリボン表示コンテキスト。
     * @param definition - ラベルを含むリボン項目定義。
     * @param resolveLabel - ローカライズキーを表示文言へ変換する関数。
     * @returns コードブロックの分割ボタン。
     */
    (context, definition, resolveLabel) => {
      const languages = context.messages.ribbon.codeLanguages;
      const checkedIndex = languages.findIndex(
        /**
         * 最後に選んだ言語かを判定する。
         * @param language - 走査中の言語。
         * @returns 値が一致する場合 true。
         */
        (language) => language.value === context.codeLanguage,
      );
      return (
        <RibbonSplitMenuButton
          label={resolveLabel(definition.label)}
          current={languages[checkedIndex]?.label ?? context.codeLanguage}
          chooseLabel={context.messages.ribbon.labels.codeBlockChoose}
          items={languages.map(
            /**
             * 言語を一覧の項目にする。
             * @param language - 値と表示名。
             * @returns 一覧の項目。
             */
            (language) => ({ key: language.value || "plain", label: language.label }),
          )}
          checkedIndex={checkedIndex}
          layout="list"
          disabled={context.readOnly}
          onMain={
            /** 最後に選んだ言語（初期値はプレーンテキスト）でコードブロックにする。 */
            () => context.onCommand({ type: "codeBlock", language: context.codeLanguage })
          }
          onPick={
            /**
             * 選んだ言語を本体に入るものとして覚え、その言語でコードブロックにする。
             * @param index - 選んだ言語の位置。
             */
            (index) => {
              const language = languages[index].value;
              context.setCodeLanguage(language);
              context.onCommand({ type: "codeBlock", language });
            }
          }
        />
      );
    },
  ),
  mermaid: control(
    /**
     * Mermaid の分割ボタンを生成する。本体は最後に選んだ図の種類（初期値はフローチャート）のひな形を挿入し、
     * 「▾」で図の種類の一覧を開く。読み取り専用と Textile 文書では、本体と「▾」の両方が無効になる。
     * @param context - 編集状態、表示文言、最後に選んだ図の種類、コマンド通知を含むリボン表示コンテキスト。
     * @param definition - ラベルを含むリボン項目定義。
     * @param resolveLabel - ローカライズキーを表示文言へ変換する関数。
     * @returns Mermaid の分割ボタン。
     */
    (context, definition, resolveLabel) => {
      const diagrams = context.messages.ribbon.mermaidDiagrams;
      const found = diagrams.findIndex(
        /**
         * 最後に選んだ図の種類かを判定する。
         * @param diagram - 走査中の図の種類。
         * @returns 値が一致する場合 true。
         */
        (diagram) => diagram.value === context.mermaidDiagram,
      );
      // 一覧にない値は先頭（フローチャート）として扱い、本体が何も挿入しない状態を作らない。
      const checkedIndex = Math.max(0, found);
      return (
        <RibbonSplitMenuButton
          label={resolveLabel(definition.label)}
          current={diagrams[checkedIndex]?.label ?? ""}
          chooseLabel={context.messages.ribbon.labels.mermaidChoose}
          items={diagrams.map(
            /**
             * 図の種類を一覧の項目にする。
             * @param diagram - 値と表示名。
             * @returns 一覧の項目。
             */
            (diagram) => ({ key: diagram.value, label: diagram.label }),
          )}
          checkedIndex={checkedIndex}
          layout="list"
          disabled={context.readOnly}
          onMain={
            /** 最後に選んだ図の種類（初期値はフローチャート）のひな形を挿入する。 */
            () => {
              const diagram = diagrams[checkedIndex];
              if (diagram) context.onCommand({ type: "insert", value: diagram.snippet });
            }
          }
          onPick={
            /**
             * 選んだ図の種類を本体に入るものとして覚え、そのひな形を挿入する。
             * @param index - 選んだ図の種類の位置。
             */
            (index) => {
              context.setMermaidDiagram(diagrams[index].value);
              context.onCommand({ type: "insert", value: diagrams[index].snippet });
            }
          }
        />
      );
    },
  ),
  math: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) =>
      onCommand({ type: "insert", value: "\n$$\nE = mc^2\n$$\n" }),
    { disabled: editDisabled },
  ),
  footnote: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand, messages }) =>
      onCommand({ type: "insert", value: messages.ribbon.snippets.footnote }),
    { disabled: editDisabled },
  ),
  toc: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "insert", value: "\n[toc]\n" }),
    { disabled: editDisabled },
  ),
  pageBreak: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) =>
      onCommand({ type: "insert", value: "\n<!-- pagebreak -->\n" }),
    { disabled: editDisabled },
  ),
  note: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand, messages }) =>
      onCommand({ type: "insert", value: messages.ribbon.snippets.note }),
    { disabled: editDisabled },
  ),
  warning: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand, messages }) =>
      onCommand({ type: "insert", value: messages.ribbon.snippets.warning }),
    { disabled: editDisabled },
  ),
  emoji: control(
    /**
     * 絵文字の分割ボタンを生成する。本体は最後に選んだ絵文字（初期値は U+1F4D8 の青い本の絵文字）を挿入し、「▾」で 6 列の格子を開く。
     * 格子の各項目の読み上げ名は絵文字そのもの（読み上げソフトが絵文字の名前を読む）。
     * 読み取り専用と Textile 文書では、本体と「▾」の両方が無効になる。
     * @param context - 編集状態、表示文言、最後に選んだ絵文字、コマンド通知を含むリボン表示コンテキスト。
     * @param definition - ラベルと絵文字の一覧（options.values）を含むリボン項目定義。
     * @param resolveLabel - ローカライズキーを表示文言へ変換する関数。
     * @returns 絵文字の分割ボタン。
     */
    (context, definition, resolveLabel) => {
      const values = definition.options?.values ?? [];
      return (
        <RibbonSplitMenuButton
          label={resolveLabel(definition.label)}
          current={context.emoji}
          largeCurrent
          chooseLabel={context.messages.ribbon.labels.emojiChoose}
          items={values.map(
            /**
             * 絵文字を格子の項目にする。
             * @param value - 絵文字。
             * @returns 格子の項目。
             */
            (value) => ({ key: value, label: value, ariaLabel: value }),
          )}
          checkedIndex={values.indexOf(context.emoji)}
          layout="grid"
          columns={6}
          disabled={context.readOnly}
          onMain={
            /** 最後に選んだ絵文字（初期値は U+1F4D8 の青い本の絵文字）を挿入する。 */
            () => context.onCommand({ type: "insert", value: context.emoji })
          }
          onPick={
            /**
             * 選んだ絵文字を本体に入るものとして覚え、挿入する。
             * @param index - 選んだ絵文字の位置。
             */
            (index) => {
              context.setEmoji(values[index]);
              context.onCommand({ type: "insert", value: values[index] });
            }
          }
        />
      );
    },
  ),
  rowBefore: tableButton("rowBefore"),
  rowAfter: tableButton("rowAfter"),
  deleteRow: tableButton("deleteRow"),
  colBefore: tableButton("colBefore"),
  colAfter: tableButton("colAfter"),
  deleteColumn: tableButton("deleteColumn"),
  tableHeader: control(
    /**
     * リボンの設定値と文言から入力コントロールを生成する。
     * @param context - 編集状態、表示文言、コマンド通知を含むリボン表示コンテキスト。
     * @param definition - ラベルと選択肢を含むリボン項目定義。
     * @param resolveLabel - ローカライズキーを表示文言へ変換する関数。
     * @returns リボンに表示する入力コントロール。
     */
    (context, definition, resolveLabel) => {
      const field = getControlField(definition, "header");
      return (
        <label className="ribbon-select-label">
          {resolveLabel(definition.label)}
          <input
            disabled={context.readOnly}
            value={context.headerName}
            placeholder={
              field.placeholder ? resolveLabel(field.placeholder) : undefined
            }
            onChange={
              /**
               * change操作を表示または編集状態へ反映する。
               * @param event - 新しい表のheader name入力を更新するchange event。
               */
              (event) => context.setHeaderName(event.target.value)
            }
          />
        </label>
      );
    },
  ),
  alignLeft: tableButton("alignLeft"),
  alignCenter: tableButton("alignCenter"),
  alignRight: tableButton("alignRight"),
  alignColumns: tableButton("alignColumns"),
  cellBreak: button(
    /**
     * クリック時にリボン操作「cellBreak」を編集面へ通知する。
     */
    ({ onCommand }) => onCommand({ type: "sourceAction", action: "cellBreak" }),
    { disabled: editDisabled },
  ),
  openTableEditor: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    () => window.dispatchEvent(new Event("mve-open-table-editor")),
    { disabled: editDisabled },
  ),
  copyTsv: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "copyTableTsv" }),
    {
      disabled: /**
       * リボン実装の条件を判定する。
       * @param state - 現在の編集・表示状態。
       * @returns リボン実装のdisabledが生成する結果。
       */ (state) =>
        state.mode === "preview" ||
        (state.mode === "split" && state.splitView === "preview"),
    },
  ),
  outline: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "toggleOutline" }),
    {
      active: /**
       * @param state - 現在の編集・表示状態。
       * @returns リボン実装のactiveが生成する結果。
       */ (state) => state.outlineVisible,
    },
  ),
  scrollSync: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "toggleScrollSync" }),
    {
      active: /**
       * @param state - 現在の編集・表示状態。
       * @returns リボン実装のactiveが生成する結果。
       */ (state) => state.scrollSyncEnabled,
    },
  ),
  imageResize: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ imageResizeControlsVisible }) =>
      setPreviewImageResizeControlsVisible(!imageResizeControlsVisible),
    {
      active: /**
       * @param state - 現在の編集・表示状態。
       * @returns リボン実装のactiveが生成する結果。
       */ (state) => state.imageResizeControlsVisible,
    },
  ),
  mermaidDrawioButton: button(
    /**
     * プレビューのMermaid図の「draw.ioに変換」ボタンの表示を反転し、グローバル設定へ保存する。
     */
    ({ mermaidDrawioButtonVisible }) =>
      setPreviewMermaidDrawioButtonVisible(!mermaidDrawioButtonVisible),
    {
      active: /**
       * @param state - 現在の編集・表示状態。
       * @returns ボタンを表示する設定の間は押下状態にする。
       */ (state) => state.mermaidDrawioButtonVisible,
    },
  ),
  headingNumbering: control(
    /**
     * 見出し番号の選択欄を生成する。
     * @param _context - リボン表示コンテキスト。選択欄は自身で設定を購読するため使わない。
     * @param definition - ラベル・ツールチップ・選択肢を含むリボン項目定義。
     * @param resolveLabel - ローカライズキーを表示文言へ変換する関数。
     * @returns 見出し番号の選択欄。
     */
    (_context, definition, resolveLabel) => (
      <HeadingNumberingSelect
        label={resolveLabel(definition.label)}
        title={definition.options?.title ? resolveLabel(definition.options.title) : undefined}
        choices={(definition.options?.choices ?? []).map(
          /**
           * 選択肢の表示名をローカライズする。
           * @param choice - 選択肢の定義。
           * @returns 値と表示名。
           */
          (choice) => ({ value: choice.value, label: resolveLabel(choice.label) }),
        )}
      />
    ),
  ),
  editorTheme: control(
    /**
     * リボンの設定値と文言から入力コントロールを生成する。
     * @param context - 編集状態、表示文言、コマンド通知を含むリボン表示コンテキスト。
     * @param definition - ラベルと選択肢を含むリボン項目定義。
     * @param resolveLabel - ローカライズキーを表示文言へ変換する関数。
     * @returns リボンに表示する入力コントロール。
     */
    (context, definition, resolveLabel) => (
      <label className="ribbon-select-label">
        {resolveLabel(definition.label)}
        <select
          className="mve-editor-theme-select"
          defaultValue={
            (document.documentElement.dataset.editorTheme as
              | EditorTheme
              | undefined) ?? "dark"
          }
          onChange={
            /**
             * change操作をHostまたはWebviewへ通知する。
             * @param event - theme選択を反映しHostへ設定を送るchange event。
             */
            (event) => {
              const theme = event.target.value as EditorTheme;
              document.documentElement.dataset.editorTheme = theme;
              document.documentElement.style.colorScheme = theme;
              sharedVsCodeApi.postMessage({ type: "setEditorTheme", theme });
            }
          }
        >
          {(definition.options?.choices ?? []).map(
            /**
             * 各choiceから値を取り出して一覧化する。
             * @param choice - choiceの値を参照する走査対象。
             * @returns 値を取り出した変換結果の一覧。
             */
            (choice) => (
              <option key={choice.value} value={choice.value}>
                {resolveLabel(choice.label)}
              </option>
            ),
          )}
        </select>
      </label>
    ),
  ),
  outputPresetSelect: control(
    /**
     * 保存した印刷設定を選んだ時点で、印刷設定（PDF設定）を適用する。フォントは変えない。
     * 印刷設定パネルと同じ選択欄・同じ変更有無を表示し、保存などの操作はパネル側のメニューに置く。
     * 項目名はグループ名と同じ文言なので選択欄の上には出さない（読み上げ名は選択欄の aria-label が持つ）。
     * 上段は「変更あり」専用で、表示の有無で選択欄の位置が動かないよう高さを確保する（CSS 側）。
     */
    (context) => (
      <div className="ribbon-select-label ribbon-output-preset-select">
        <span className="ribbon-output-preset-caption">
          {context.outputPresetModified && (
            <span className="output-preset-modified">{context.messages.ribbon.labels.presetModified}</span>
          )}
        </span>
        <OutputPresetSelect
          messages={context.messages}
          presets={context.outputPresets}
          presetId={context.outputPresetId}
          onApply={context.onOutputPresetSelect}
        />
      </div>
    ),
  ),
  openPrintSettings: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "openPrintSettings" }),
  ),
  printPreview: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "togglePrintPreview" }),
  ),
  exportPdf: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "exportPdf" }),
  ),
  savePdfWithoutDialog: pdfOption(),
  embedImages: htmlOption("embedImages"),
  convertLinkedMarkdown: htmlOption("convertLinkedMarkdown"),
  showOutlineSidebar: htmlOption("showOutlineSidebar"),
  saveWithoutDialog: htmlOption("saveWithoutDialog"),
  exportHtml: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand, htmlOptions }) =>
      onCommand({ type: "exportHtml", options: htmlOptions }),
  ),
  docxSaveWithoutDialog: docxOption(),
  exportDocx: button(
    /**
     * リボンボタンのクリック時に、現在のDOCX出力設定を添えて出力コマンドを通知する。
     */
    ({ onCommand, docxOptions }) =>
      onCommand({ type: "exportDocx", options: docxOptions }),
  ),
  xlsxSaveWithoutDialog: xlsxOption(),
  exportXlsx: button(
    /**
     * リボンボタンのクリック時に、現在のXLSX出力設定を添えて出力コマンドを通知する。
     */
    ({ onCommand, xlsxOptions }) =>
      onCommand({ type: "exportXlsx", options: xlsxOptions }),
  ),
  preflight: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "runPreflightCheck" }),
  ),
  convertToMarkdown: button(
    /**
     * 文書全体をTextileからMarkdownへ書き換えるコマンドを通知する。
     */
    ({ onCommand }) =>
      onCommand({ type: "convertDocument", target: "markdown" }),
    {
      /**
       * 読み取り専用、または既にMarkdownとして表示している文書では無効にする。
       * @param state - 現在の編集・表示状態。
       * @returns 無効にする場合はtrue。
       */
      disabled: (state) => isConvertButtonDisabled("markdown", state),
    },
  ),
  convertToTextile: button(
    /**
     * 文書全体をMarkdownからTextileへ書き換えるコマンドを通知する。
     */
    ({ onCommand }) =>
      onCommand({ type: "convertDocument", target: "textile" }),
    {
      /**
       * 読み取り専用、または既にTextileとして表示している文書では無効にする。
       * @param state - 現在の編集・表示状態。
       * @returns 無効にする場合はtrue。
       */
      disabled: (state) => isConvertButtonDisabled("textile", state),
    },
  ),
  imageDirectory: control(
    /**
     * リボンの設定値と文言から入力コントロールを生成する。
     * @param context - 編集状態、表示文言、コマンド通知を含むリボン表示コンテキスト。
     * @param definition - ラベルと選択肢を含むリボン項目定義。
     * @param resolveLabel - ローカライズキーを表示文言へ変換する関数。
     * @returns リボンに表示する入力コントロール。
     */
    (context, definition, resolveLabel) => {
      const field = getControlField(definition, "directory");
      return (
        <>
          <form
            className="ribbon-setting-form"
            onSubmit={
              /**
               * @param event - 画像保存先フォームを確定するsubmit event。
               */
              (event) => {
                event.preventDefault();
                saveImageDirectory(context);
              }
            }
          >
            <label>
              <span>{resolveLabel(field.label)}</span>
              <input
                value={context.imageDirectoryDraft}
                placeholder={
                  field.placeholder
                    ? resolveLabel(field.placeholder)
                    : undefined
                }
                spellCheck={false}
                onChange={
                  /**
                   * change操作を表示または編集状態へ反映する。
                   * @param event - 画像保存先入力をdraftへ反映するchange event。
                   */
                  (event) => context.setImageDirectoryDraft(event.target.value)
                }
                onBlur={() => saveImageDirectory(context)}
              />
            </label>
          </form>
          {definition.options?.hint && (
            <span className="ribbon-setting-hint">
              {resolveLabel(definition.options.hint)}
            </span>
          )}
        </>
      );
    },
  ),
  fontSettings: control(
    /**
     * リボンの設定値と文言から入力コントロールを生成する。
     * @param context - 編集状態、表示文言、コマンド通知を含むリボン表示コンテキスト。
     * @param definition - ラベルと選択肢を含むリボン項目定義。
     * @param resolveLabel - ローカライズキーを表示文言へ変換する関数。
     * @returns リボンに表示する入力コントロール。
     */
    (context, definition, resolveLabel) => {
      const editorField = getControlField(definition, "editor");
      const previewField = getControlField(definition, "preview");

      const save = /**
       * リボン実装の値を保存先または共有状態へ書き出す。
       * @returns リボン実装のsaveが生成する結果。
       */ () => saveFontFamilies(context);
      return (
        <>
          <form
            className="ribbon-setting-form"
            onSubmit={
              /**
               * @param event - font familyフォームを確定するsubmit event。
               */
              (event) => {
                event.preventDefault();
                save();
              }
            }
          >
            <label>
              <span>{resolveLabel(editorField.label)}</span>
              <FontFamilyInput
                id="mve-editor-font-family"
                label={resolveLabel(editorField.label)}
                value={context.editorFontFamilyDraft}
                placeholder={
                  editorField.placeholder
                    ? resolveLabel(editorField.placeholder)
                    : undefined
                }
                onChange={
                  /**
                   * change操作を表示または編集状態へ反映する。
                   * @param value - 入力欄で選択または入力されたエディター用フォント名。
                   */
                  (value) =>
                    context.setEditorFontFamilyDraft(normalizeFontFamily(value))
                }
                onCommit={
                  /**
                   * @param value - 保存するエディター用フォント名。
                   */
                  (value) => saveFontFamily(context, "editor", value)
                }
              />
            </label>
            <label>
              <span>{resolveLabel(previewField.label)}</span>
              <FontFamilyInput
                id="mve-preview-font-family"
                label={resolveLabel(previewField.label)}
                value={context.previewFontFamilyDraft}
                placeholder={
                  previewField.placeholder
                    ? resolveLabel(previewField.placeholder)
                    : undefined
                }
                onChange={
                  /**
                   * change操作を表示または編集状態へ反映する。
                   * @param value - 入力欄で選択または入力されたプレビュー用フォント名。
                   */
                  (value) =>
                    context.setPreviewFontFamilyDraft(
                      normalizeFontFamily(value),
                    )
                }
                onCommit={
                  /**
                   * @param value - 保存するプレビュー用フォント名。
                   */
                  (value) => saveFontFamily(context, "preview", value)
                }
              />
            </label>
          </form>
          {definition.options?.hint && (
            <span className="ribbon-setting-hint">
              {resolveLabel(definition.options.hint)}
            </span>
          )}
        </>
      );
    },
  ),
  mermaidFontSize: control(
    /**
     * Mermaid図の共通文字サイズを編集する数値入力欄を生成する。
     * @param context - 現在値、編集ドラフト、Host通知を含むリボン表示コンテキスト。
     * @param definition - ラベルと説明を含むMermaid設定定義。
     * @param resolveLabel - ローカライズキーを表示文言へ変換する関数。
     * @returns Mermaid文字サイズの入力欄と範囲説明。
     */
    (context, definition, resolveLabel) => {
      const save = /**
       * 入力値を8〜48pxへ収め、確定値だけをHostへ通知する。
       */ () => {
        const draft = context.mermaidFontSizeDraft.trim();
        const fontSize =
          draft === ""
            ? DEFAULT_MERMAID_FONT_SIZE
            : normalizeMermaidFontSize(Number(draft));
        context.setMermaidFontSizeDraft(String(fontSize));
        if (fontSize !== context.mermaidFontSize)
          context.onCommand({ type: "setMermaidFontSize", fontSize });
      };
      return (
        <>
          <div className="ribbon-setting-form">
            <label>
              <span>{resolveLabel(definition.label)}</span>
              <input
                className="ribbon-mermaid-font-size"
                id="mve-mermaid-font-size"
                type="number"
                min={MIN_MERMAID_FONT_SIZE}
                max={MAX_MERMAID_FONT_SIZE}
                step={1}
                value={context.mermaidFontSizeDraft}
                onChange={
                  /**
                   * 入力中の値をドラフトへ反映し、確定までは描画設定を変えない。
                   * @param event - Mermaid文字サイズ入力の変更イベント。
                   */
                  (event) => context.setMermaidFontSizeDraft(event.target.value)
                }
                onBlur={save}
                onKeyDown={
                  /**
                   * Enterで確定し、Escapeで現在のHost設定へ戻す。
                   * @param event - Mermaid文字サイズ入力のキーボードイベント。
                   */
                  (event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      event.currentTarget.blur();
                    } else if (event.key === "Escape") {
                      event.preventDefault();
                      context.setMermaidFontSizeDraft(
                        String(context.mermaidFontSize),
                      );
                    }
                  }
                }
              />
            </label>
          </div>
          {definition.options?.hint && (
            <span className="ribbon-setting-hint">
              {resolveLabel(definition.options.hint)}
            </span>
          )}
        </>
      );
    },
  ),
  shortcuts: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "showShortcuts" }),
  ),
  features: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "showFeatures" }),
  ),
};

/**
 * フォント名入力欄の現在値と変更通知を表します。
 */
interface FontFamilyInputProps {
  /**
   * リボン実装で扱うidの文字列。
   */
  id: string;

  /**
   * 画面または検証結果に表示する説明文。
   */
  label: string;

  /**
   * 入力欄に値がないときに表示する案内文。
   */
  placeholder?: string;

  /**
   * エディターまたはプレビューのフォント入力欄に表示する現在値。
   */
  value: string;
  /**
   * 入力中のフォント名を対応するリボン設定の下書きへ反映する。
   * @param value - 入力欄に入力されたフォント名。
   * @returns 下書きのフォント名を更新した結果。
   */
  onChange: (value: string) => void;
  /**
   * 編集を確定したフォント名を設定へ保存する。
   * @param value - 確定して保存するフォント名。
   * @returns フォント名を保存した結果。
   */
  onCommit: (value: string) => void;
}

/**
 * エディターとプレビューのフォントファミリーを編集する入力欄を描画する。
 * @returns フォントファミリー入力欄。
 */
function FontFamilyInput({
  id,
  label,
  placeholder,
  value,
  onChange,
  onCommit,
}: FontFamilyInputProps): React.JSX.Element {
  const valueBeforeEditRef = useRef(value);
  return (
    <input
      id={id}
      type="text"
      aria-label={label}
      value={value}
      placeholder={placeholder}
      spellCheck={false}
      autoComplete="off"
      onFocus={
        /**
         * 編集開始前の値を保存し、入力確定時の変更判定に使う。
         */
        () => {
          valueBeforeEditRef.current = value;
        }
      }
      onChange={
        /**
         * change操作を表示または編集状態へ反映する。
         * @param event - フォント名入力の変更値を親へ渡すchange event。
         */
        (event) => onChange(event.target.value)
      }
      onKeyDown={
        /**
         * keydownイベントでifを実行する。
         * @param event - Enterで編集を確定しEscapeで戻すkeydown event。
         */
        (event) => {
          if (event.key === "Enter") {
            event.preventDefault();
            onCommit(value);
            valueBeforeEditRef.current = value;
          } else if (event.key === "Escape") {
            event.preventDefault();
            onChange(valueBeforeEditRef.current);
          }
        }
      }
      onBlur={() => onCommit(value)}
    />
  );
}

/**
 * 検索、表示切替、折りたたみのヘッダー項目と実行処理の対応表。
 */
export const RIBBON_HEADER_IMPLEMENTATIONS: Record<
  RibbonHeaderImplementationId,
  RibbonButtonImplementation
> = {
  search: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "find" }),
  ),
  splitView: viewModeButton("both"),
  textOnly: viewModeButton("text"),
  previewOnly: viewModeButton("preview"),
  openSource: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "openSource" }),
  ),
  collapse: button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ collapsed, setCollapsed }) => setCollapsed(!collapsed),
  ),
};

/**
 * 表示モードを切り替えるヘッダーボタンの実行定義を作成する。
 * @param view - 切り替え先の分割表示モード。
 * @returns 指定モードを通知し、該当モードの選択状態も判定するボタン定義。
 */
function viewModeButton(
  view: "both" | "text" | "preview",
): RibbonButtonImplementation {
  return button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand }) => onCommand({ type: "splitView", view }),
    {
      active: /**
       * @param state - 現在の編集・表示状態。
       * @returns リボン実装のactiveが生成する結果。
       */ (state) => state.mode === "split" && state.splitView === view,
    },
  );
}

/**
 * 表編集コマンドを通知するボタンの実行定義を作成する。
 * @param action - 実行する表編集操作。列の前後挿入では見出し名も通知する。
 * @returns 表編集ボタンの実行定義。編集不可状態では無効になる。
 */
function tableButton(
  action: Exclude<TableAction, "insert">,
): RibbonButtonImplementation {
  return button(
    /**
     * リボンボタンのクリック時に編集コマンドを通知する。
     */
    ({ onCommand, headerName }) =>
      onCommand({
        type: "table",
        action,
        headerName:
          action === "colBefore" || action === "colAfter"
            ? headerName
            : undefined,
      }),
    { disabled: editDisabled },
  );
}

/**
 * HTML出力設定から指定した項目の現在値を取得する。
 * @param option - 画面から切り替えるHTML出力設定。
 * @returns 現在の設定値をチェックボックスへ結び付ける実装。
 */
function htmlOption(
  option:
    | "embedImages"
    | "convertLinkedMarkdown"
    | "showOutlineSidebar"
    | "saveWithoutDialog",
): RibbonControlImplementation {
  return control(
    /**
     * リボンの設定値と文言から入力コントロールを生成する。
     * @param context - 編集状態、表示文言、コマンド通知を含むリボン表示コンテキスト。
     * @param definition - ラベルと選択肢を含むリボン項目定義。
     * @param resolveLabel - ローカライズキーを表示文言へ変換する関数。
     * @returns リボンに表示する入力コントロール。
     */
    (context, definition, resolveLabel) => {
      return (
        <label className="ribbon-checkbox">
          <input
            type="checkbox"
            checked={context.htmlOptions[option] === true}
            onChange={
              /**
               * change操作を表示または編集状態へ反映する。
               * @param event - HTML出力optionの変更を設定へ反映するchange event。
               */
              (event) =>
                context.onHtmlOptionsChange({
                  ...context.htmlOptions,
                  [option]: event.target.checked,
                })
            }
          />
          <span>{resolveLabel(definition.label)}</span>
        </label>
      );
    },
  );
}

/** ExportタブのPDFグループに、保存ダイアログ省略を切り替えるチェック項目を作る。 */
function pdfOption(): RibbonControlImplementation {
  return control(
    /** コンテキストのPDF保存値と定義ラベルから、アクセシブルな設定欄を組み立てる。
     * @param context - 現在のPDF保存設定と変更通知処理を持つリボンコンテキスト。
     * @param definition - この設定チェック項目のリボン定義。
     * @param resolveLabel - ラベル定義を表示文字列へ解決する関数。
     */
    (context, definition, resolveLabel) => (
      <label className="ribbon-checkbox">
        <input
          type="checkbox"
          checked={context.pdfSaveWithoutDialog}
          onChange={
            /** 入力状態を親のPDF設定へ渡し、他のPDFオプションを維持する。
             * @param event - チェックボックスの値が変わったReact入力イベント。
             */
            (event) =>
              context.onPdfSaveWithoutDialogChange(event.currentTarget.checked)
          }
        />
        <span>{resolveLabel(definition.label)}</span>
      </label>
    ),
  );
}

/** ExportタブのDOCXグループに、保存ダイアログ省略を切り替えるチェック項目を作る。 */
function docxOption(): RibbonControlImplementation {
  return control(
    /** コンテキストのDOCX保存値と定義ラベルから、ラベル付きのチェックボックスを組み立てる。
     * @param context - 現在のDOCX出力設定と変更通知処理を持つリボンコンテキスト。
     * @param definition - この設定チェック項目のリボン定義。
     * @param resolveLabel - ラベル定義を表示文字列へ解決する関数。
     */
    (context, definition, resolveLabel) => (
      <label className="ribbon-checkbox">
        <input
          type="checkbox"
          checked={context.docxOptions.saveWithoutDialog}
          onChange={
            /** 入力状態を親のDOCX出力設定へ渡す。
             * @param event - チェックボックスの値が変わったReact入力イベント。
             */
            (event) =>
              context.onDocxSaveWithoutDialogChange(event.currentTarget.checked)
          }
        />
        <span>{resolveLabel(definition.label)}</span>
      </label>
    ),
  );
}

/** ExportタブのXLSXグループに、保存ダイアログ省略を切り替えるチェック項目を作る。 */
function xlsxOption(): RibbonControlImplementation {
  return control(
    /** コンテキストのXLSX保存値と定義ラベルから、ラベル付きのチェックボックスを組み立てる。
     * @param context - 現在のXLSX出力設定と変更通知処理を持つリボンコンテキスト。
     * @param definition - この設定チェック項目のリボン定義。
     * @param resolveLabel - ラベル定義を表示文字列へ解決する関数。
     */
    (context, definition, resolveLabel) => (
      <label className="ribbon-checkbox">
        <input
          type="checkbox"
          checked={context.xlsxOptions.saveWithoutDialog}
          onChange={
            /** 入力状態を親のXLSX出力設定へ渡す。
             * @param event - チェックボックスの値が変わったReact入力イベント。
             */
            (event) =>
              context.onXlsxSaveWithoutDialogChange(event.currentTarget.checked)
          }
        />
        <span>{resolveLabel(definition.label)}</span>
      </label>
    ),
  );
}

/**
 * リボン項目定義から識別子に一致する入力フィールドを取得する。
 * @param definition - 入力フィールド一覧を持つリボン項目定義。
 * @param id - 取得するフィールドの識別子。
 * @returns 識別子に一致するフィールド。定義にない場合は例外を投げる。
 */
function getControlField(
  definition: RibbonItemDefinition,
  id: string,
): RibbonControlFieldDefinition {
  const field = definition.options?.fields?.find(
    /**
     * 識別子が条件に一致する最初のcandidateを取得する。
     * @param candidate - candidateの識別子を参照する走査対象。
     * @returns 条件に一致した最初の要素。未検出時はundefined。
     */
    (candidate) => candidate.id === id,
  );
  if (!field) {
    throw new Error(`Ribbon control field is missing: ${id}`);
  }
  return field;
}

/**
 * リボン実装の値を保存先または共有状態へ書き出す。
 * @param context フォント設定の現在値、ドラフト値、保存処理を提供するリボン実装コンテキスト。
 */
function saveImageDirectory(context: RibbonImplementationContext): void {
  const directory = context.imageDirectoryDraft.trim();
  if (!directory || directory === context.imageDirectory) return;
  context.onCommand({ type: "setImageDirectory", directory });
}

/**
 * 編集面とプレビュー面のドラフト値を、それぞれの設定保存処理へ渡す。
 * @param context 現在値、ドラフト値、設定保存コマンドを提供するリボン実装コンテキスト。
 */
function saveFontFamilies(context: RibbonImplementationContext): void {
  const editorFontFamily = normalizeFontFamily(context.editorFontFamilyDraft);
  const previewFontFamily = normalizeFontFamily(context.previewFontFamilyDraft);
  saveFontFamilyValues(context, editorFontFamily, previewFontFamily);
}

/**
 * 指定された表示面のフォントファミリーを正規化し、ドラフト値とともに保存する。
 * @param context 現在値、ドラフト値、設定保存コマンドを提供するリボン実装コンテキスト。
 * @param field 更新するフォント設定の対象面。editorは編集面、previewはプレビュー面。
 * @param value 対象面に保存するフォントファミリー。
 */
function saveFontFamily(
  context: RibbonImplementationContext,
  field: "editor" | "preview",
  value: string,
): void {
  const editorFontFamily =
    field === "editor"
      ? normalizeFontFamily(value)
      : normalizeFontFamily(context.editorFontFamilyDraft);
  const previewFontFamily =
    field === "preview"
      ? normalizeFontFamily(value)
      : normalizeFontFamily(context.previewFontFamilyDraft);
  saveFontFamilyValues(context, editorFontFamily, previewFontFamily);
}

/**
 * 編集面とプレビュー面のフォントファミリーを一度の設定要求で保存する。
 * @param context 現在値、ドラフト値、設定保存コマンドを提供するリボン実装コンテキスト。
 * @param editorFontFamily 保存する編集面のフォントファミリー。
 * @param previewFontFamily 保存するプレビュー面のフォントファミリー。
 */
function saveFontFamilyValues(
  context: RibbonImplementationContext,
  editorFontFamily: string,
  previewFontFamily: string,
): void {
  if (
    editorFontFamily === context.editorFontFamily &&
    previewFontFamily === context.previewFontFamily
  )
    return;
  context.onCommand({
    type: "setFontFamilies",
    editorFontFamily,
    previewFontFamily,
  });
}

/**
 * リボン実装の寸法、容量、位置、または計測値を求める。
 * @param value - 数値入力欄から受け取った文字列。
 * @param minimum - 戻り値に許可する下限。
 */
function clampNumber(value: string, minimum: number): number {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return minimum;
  return Math.max(minimum, Math.trunc(parsed));
}
