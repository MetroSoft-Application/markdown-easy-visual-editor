/**
 * @fileoverview XLSX（Excel方眼紙）出力のWebview・共有側の仕様を検証する（実行境界はtest/Node）。
 * 検証する仕様: XLSX設定の既定値と正規化、出力タブのXLSXグループの配置・定義・7言語の文言、
 * 保存ダイアログのフィルター・ボタン文言・拡張子補完の規則、見出し番号のCSSをエンジンへ渡さないこと、
 * 完了通知に載せるエンジンの警告の要約と、警告を集める形式（XLSXだけ）、出力タブのPDF・DOCX・XLSXグループの配置クラス。
 * 回帰リスク: 旧Host（xlsxOptionsなし）や手書き設定で例外になること、リボン項目・ロケールの欠落、
 * 表のコピー・貼り付けを扱う既存の「Excel連携」グループとの混同、拡張子のない保存先へ関連付けで開けないファイルを書くこと、
 * PDF/HTML/DOCXの保存規則を変えてしまうこと、エンジンの警告の要約が長くなりすぎること、
 * 出力タブのグループの右側に余白が残ること。
 */
import { afterEach, describe, expect, it, vi } from "vitest";

// exportEngine.tsはVS Code APIをimportするため、保存規則の純粋関数だけを検証できるよう空のスタブにする。
vi.mock("vscode", () => ({}));

import { getMessages, SUPPORTED_LANGUAGES } from "../src/shared/messages";
import {
  DEFAULT_XLSX_EXPORT_SETTINGS,
  normalizeXlsxExportSettings,
} from "../src/shared/protocol";
import { RIBBON_DEFINITIONS } from "../src/webview/ribbon/ribbonDefinitions";
import { resolveRibbonLabel } from "../src/webview/ribbon/ribbonLabels";
import { RIBBON_LAYOUT } from "../src/webview/ribbon/ribbonLayout";
import {
  exportHeadingNumberingCss,
  createExportWarningCollector,
  exportTargetSpec,
  summarizeExportWarnings,
} from "../src/extension/exportEngine";

describe("XLSX export settings", () => {
  it("defaults to saving without a dialog, like PDF, HTML, and DOCX export", () => {
    expect(DEFAULT_XLSX_EXPORT_SETTINGS).toEqual({ saveWithoutDialog: true });
  });

  it("falls back to defaults for missing, legacy, and invalid values", () => {
    expect(normalizeXlsxExportSettings(undefined)).toEqual(DEFAULT_XLSX_EXPORT_SETTINGS);
    expect(normalizeXlsxExportSettings(null)).toEqual(DEFAULT_XLSX_EXPORT_SETTINGS);
    expect(normalizeXlsxExportSettings("false")).toEqual(DEFAULT_XLSX_EXPORT_SETTINGS);
    expect(normalizeXlsxExportSettings({ saveWithoutDialog: "no" })).toEqual(DEFAULT_XLSX_EXPORT_SETTINGS);
  });

  it("keeps an explicit choice and drops unknown fields", () => {
    expect(normalizeXlsxExportSettings({ saveWithoutDialog: false, extra: 1 })).toEqual({ saveWithoutDialog: false });
  });
});

describe("XLSX ribbon group", () => {
  it("follows the DOCX group on the export tab with the save option and the export button", () => {
    const exportTab = RIBBON_LAYOUT.tabs.find((tab) => tab.id === "export");
    const groupIds = exportTab?.groups.map((group) => group.id) ?? [];
    expect(groupIds.indexOf("xlsx")).toBe(groupIds.indexOf("docx") + 1);
    expect(exportTab?.groups.find((group) => group.id === "xlsx")?.itemIds)
      .toEqual(["xlsxSaveWithoutDialog", "exportXlsx"]);
  });

  it("keeps the existing Excel clipboard group separate from the XLSX export group", () => {
    const groups = RIBBON_LAYOUT.tabs.flatMap((tab) => tab.groups);
    const excel = groups.find((group) => group.id === "excel");
    expect(excel).toBeDefined();
    expect(excel?.itemIds).not.toContain("exportXlsx");
    expect(groups.filter((group) => group.id === "xlsx")).toHaveLength(1);
  });

  it("resolves the group, item labels, and help text in every supported language", () => {
    for (const language of SUPPORTED_LANGUAGES) {
      const messages = getMessages(language);
      expect(resolveRibbonLabel(RIBBON_DEFINITIONS.groups.xlsx.label, messages), language).toBeTruthy();
      for (const id of ["xlsxSaveWithoutDialog", "exportXlsx"] as const) {
        expect(resolveRibbonLabel(RIBBON_DEFINITIONS.items[id].label, messages), `${language} ${id}`).toBeTruthy();
      }
      expect(messages.ribbon.labels.exportXlsx, language).not.toBe(messages.ribbon.labels.exportDocx);
      expect(messages.ribbon.featureDescriptions.exportXlsx, language).toBeTruthy();
      expect(messages.host.xlsxTrustRequired, language).toBeTruthy();
      expect(messages.host.xlsxProgress, language).toBeTruthy();
      expect(messages.host.xlsxExported("C:/out/a.xlsx"), language).toContain("C:/out/a.xlsx");
      expect(messages.app.toast.xlsxExported("C:/out/a.xlsx"), language).toContain("C:/out/a.xlsx");
      expect(messages.app.toast.xlsxExportFailed("engine failed"), language).toContain("engine failed");
      const warned = messages.host.xlsxExportedWithWarnings("C:/out/a.xlsx", 2, "link dropped");
      expect(warned, language).toContain("C:/out/a.xlsx");
      expect(warned, language).toContain("2");
      expect(warned, language).toContain("link dropped");
      expect(warned, language).not.toMatch(/\{(?:path|count|details)\}/);
    }
  });
});

// 出力タブの横幅を抑える配置クラスの割り当て。PDFは2段の列流し（.ribbon-two-row-group）で、
// 項目順がそのまま「印刷設定・印刷プレビュー」と「同じフォルダへ直接出力・PDF出力」の列になるため、順序も固定する。
describe("export tab group arrangement", () => {
  it("lays out the PDF group in two rows so that no row is left with empty space", () => {
    const pdf = RIBBON_LAYOUT.tabs.find((tab) => tab.id === "export")?.groups.find((group) => group.id === "pdf");
    expect(RIBBON_DEFINITIONS.groups.pdf.className).toBe("ribbon-two-row-group");
    expect(pdf?.itemIds).toEqual(["openPrintSettings", "printPreview", "savePdfWithoutDialog", "exportPdf"]);
  });

  it("stacks the save option above the export button in the DOCX and XLSX groups", () => {
    expect(RIBBON_DEFINITIONS.groups.docx.className).toBe("ribbon-stacked-group");
    expect(RIBBON_DEFINITIONS.groups.xlsx.className).toBe("ribbon-stacked-group");
  });

  it("leaves the HTML group on the default wrapping layout", () => {
    expect(RIBBON_DEFINITIONS.groups.html.className).toBeUndefined();
  });
});

describe("XLSX save target and engine arguments", () => {
  it("offers an Excel filter, a localized save label, and appends .xlsx when missing", () => {
    const spec = exportTargetSpec("xlsx", "ja");
    expect(spec.filters).toEqual({ Excel: ["xlsx"] });
    expect(spec.saveLabel).toBe(getMessages("ja").ribbon.labels.exportXlsx);
    expect(spec.hasExtension("C:/out/report.xlsx")).toBe(true);
    expect(spec.hasExtension("C:/out/report.XLSX")).toBe(true);
    expect(spec.hasExtension("C:/out/report")).toBe(false);
    expect(spec.hasExtension("C:/out/report.xls")).toBe(false);
  });

  it("keeps the existing DOCX rule", () => {
    const docx = exportTargetSpec("docx", "en");
    expect(docx.filters).toEqual({ Word: ["docx"] });
    expect(docx.saveLabel).toBe("Export DOCX");
    expect(docx.hasExtension("C:/out/report.xlsx")).toBe(false);
  });

  it("does not send heading-number CSS, which the engine cannot read into cells", () => {
    expect(exportHeadingNumberingCss("xlsx", "h1")).toBeUndefined();
    expect(exportHeadingNumberingCss("xlsx", "h2")).toBeUndefined();
    expect(exportHeadingNumberingCss("pdf", "h1")).toBeTruthy();
  });
});

// XLSXはセルに収まらない内容を警告だけで落とすため、完了通知にその要約を載せる。
// 回帰リスク: 警告が多いと通知が読めないほど長くなること、同じ警告が並ぶこと、警告なしで空の要約以外を返すこと。
describe("XLSX warning summary", () => {
  it("returns no count and an empty summary when the engine reported nothing", () => {
    expect(summarizeExportWarnings([])).toEqual({ count: 0, summary: "" });
    expect(summarizeExportWarnings(["  "])).toEqual({ count: 0, summary: "" });
  });

  it("counts distinct warnings and joins up to three of them", () => {
    expect(summarizeExportWarnings(["a", "b"])).toEqual({ count: 2, summary: "a / b" });
    // 同じ警告の繰り返しは件数にも要約にも1回だけ数える（件数と要約の食い違いを防ぐ）。
    expect(summarizeExportWarnings(["a", "a ", "b"])).toEqual({ count: 2, summary: "a / b" });
    expect(summarizeExportWarnings(["a", "b", "c", "d", "e"])).toEqual({ count: 5, summary: "a / b / c (+2)" });
  });
});

// エンジンの警告を集めるのはXLSXだけで、PDF・HTML・DOCXはエンジンの既定（console.warn）のままにする。
// 回帰リスク: 他の形式の通知や出力を変えてしまうこと、XLSXの警告を取りこぼすこと、開発者向けのログが消えること。
describe("engine warning collector", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("collects XLSX warnings and still logs them for developers", () => {
    const log = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const collector = createExportWarningCollector("xlsx");
    expect(collector.onWarning).toBeTypeOf("function");
    collector.onWarning?.("first");
    collector.onWarning?.("second");
    expect(collector.warnings).toEqual(["first", "second"]);
    expect(log).toHaveBeenCalledTimes(2);
  });

  it("leaves PDF, HTML, and DOCX warnings to the engine default", () => {
    for (const format of ["pdf", "html", "docx"] as const) {
      const collector = createExportWarningCollector(format);
      expect(collector.onWarning, format).toBeUndefined();
      expect(collector.warnings, format).toEqual([]);
    }
  });
});
