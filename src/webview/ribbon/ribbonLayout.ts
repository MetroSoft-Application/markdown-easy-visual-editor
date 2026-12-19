/**
 * @fileoverview リボン項目の配置とグループ構成を定義する。
 */
import type { RibbonLayoutDefinition } from "./ribbonLayoutTypes";


/**
 * リボンのタブ、グループ、項目と表示順を定義する。
 */
export const RIBBON_LAYOUT: RibbonLayoutDefinition = {
    tabs: [
        {
            id: "home",
            groups: [
                {
                    id: "history",
                    itemIds: ["undo", "redo"],
                },
                {
                    id: "paragraph",
                    itemIds: [
                        "style",
                        "quote",
                        "bulletList",
                        "orderedList",
                        "taskList",
                        "indent",
                        "outdent",
                    ],
                },
                {
                    id: "textFormat",
                    itemIds: [
                        "bold",
                        "italic",
                        "strike",
                        "underline",
                        "highlight",
                        "code",
                        "superscript",
                        "subscript",
                        "textColor",
                    ],
                },
                {
                    id: "clear",
                    itemIds: ["clearInline", "clearBlock"],
                },
            ],
        },
        {
            id: "insert",
            groups: [
                {
                    id: "basic",
                    itemIds: [
                        "link",
                        "image",
                        "drawio",
                        "tableSize",
                        "insertTable",
                        "horizontalRule",
                        "hardBreak",
                        "blankLine",
                    ],
                },
                {
                    id: "block",
                    itemIds: [
                        "codeBlock",
                        "mermaid",
                        "math",
                        "footnote",
                        "toc",
                        "pageBreak",
                    ],
                },
                {
                    id: "assist",
                    itemIds: ["note", "warning", "emoji"],
                },
            ],
        },
        {
            id: "table",
            groups: [
                {
                    id: "rows",
                    itemIds: ["rowBefore", "rowAfter", "deleteRow"],
                },
                {
                    id: "columns",
                    itemIds: [
                        "colBefore",
                        "colAfter",
                        "deleteColumn",
                        "tableHeader",
                    ],
                },
                {
                    id: "alignment",
                    itemIds: [
                        "alignLeft",
                        "alignCenter",
                        "alignRight",
                        "alignColumns",
                        "cellBreak",
                    ],
                },
                {
                    id: "excel",
                    itemIds: ["openTableEditor", "copyTsv"],
                },
            ],
        },
        {
            id: "view",
            groups: [
                {
                    id: "pane",
                    itemIds: ["outline", "scrollSync"],
                },
                {
                    id: "preview",
                    itemIds: ["imageResize", "mermaidDrawioButton", "headingNumbering"],
                },
                {
                    id: "theme",
                    itemIds: ["editorTheme"],
                },
            ],
        },
        {
            id: "export",
            groups: [
                {
                    id: "presets",
                    itemIds: ["outputPresetSelect"],
                },
                {
                    id: "pdf",
                    itemIds: [
                        "openPrintSettings",
                        "printPreview",
                        "savePdfWithoutDialog",
                        "exportPdf",
                    ],
                },
                {
                    id: "html",
                    itemIds: [
                        "embedImages",
                        "convertLinkedMarkdown",
                        "showOutlineSidebar",
                        "saveWithoutDialog",
                        "exportHtml",
                    ],
                },
                {
                    id: "docx",
                    itemIds: ["docxSaveWithoutDialog", "exportDocx"],
                },
                {
                    id: "xlsx",
                    itemIds: ["xlsxSaveWithoutDialog", "exportXlsx"],
                },
                {
                    id: "inspection",
                    itemIds: ["preflight"],
                },
            ],
        },
        {
            id: "convert",
            groups: [
                {
                    id: "formatConversion",
                    itemIds: ["convertToMarkdown", "convertToTextile"],
                },
            ],
        },
        {
            id: "settings",
            groups: [
                {
                    id: "images",
                    itemIds: ["imageDirectory"],
                },
                {
                    id: "fonts",
                    itemIds: ["fontSettings"],
                },
                {
                    id: "mermaidSettings",
                    itemIds: ["mermaidFontSize"],
                },
            ],
        },
        {
            id: "help",
            groups: [
                {
                    id: "help",
                    itemIds: ["shortcuts", "features"],
                },
            ],
        },
    ],

    header: {
        itemIds: [
            "search",
            "splitView",
            "textOnly",
            "previewOnly",
            "openSource",
            "collapse",
        ],
    },
};
