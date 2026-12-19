/**
 * @fileoverview リボンに表示する項目、ラベル、表示条件の定義をまとめる。
 */
import type {
    RibbonControlChoiceDefinition,
    RibbonDefinitions,
} from "./ribbonDefinitionTypes";


/**
 * リボン定義で扱う一覧または対応表。
 */
const headingChoices: readonly RibbonControlChoiceDefinition[] = [
    {
        value: "0",
        label: { kind: "message", path: "ribbon.labels.body" },
    },
    {
        value: "1",
        label: {
            kind: "messageWithNumber",
            path: "ribbon.labels.heading",
            value: 1,
        },
    },
    {
        value: "2",
        label: {
            kind: "messageWithNumber",
            path: "ribbon.labels.heading",
            value: 2,
        },
    },
    {
        value: "3",
        label: {
            kind: "messageWithNumber",
            path: "ribbon.labels.heading",
            value: 3,
        },
    },
    {
        value: "4",
        label: {
            kind: "messageWithNumber",
            path: "ribbon.labels.heading",
            value: 4,
        },
    },
    {
        value: "5",
        label: {
            kind: "messageWithNumber",
            path: "ribbon.labels.heading",
            value: 5,
        },
    },
    {
        value: "6",
        label: {
            kind: "messageWithNumber",
            path: "ribbon.labels.heading",
            value: 6,
        },
    },
];


/**
 * リボン定義で扱う一覧または対応表。
 */
const documentEmojiValues = [
    "\u{1F4D8}",
    "\u{1F4DA}",
    "\u{1F4D6}",
    "\u{1F4DD}",
    "\u{270F}\u{FE0F}",
    "\u{1F4CC}",
    "\u{1F516}",
    "\u{1F50D}",
    "\u{1F9ED}",
    "\u{1F4A1}",
    "\u{2139}\u{FE0F}",
    "\u{2705}",
    "\u{26A0}\u{FE0F}",
    "\u{274C}",
    "\u{26D4}",
    "\u{1F527}",
    "\u{2699}\u{FE0F}",
    "\u{1F4CB}",
    "\u{1F517}",
    "\u{1F5BC}\u{FE0F}",
    "\u{1F4CA}",
    "\u{1F4C8}",
    "\u{1F4D0}",
    "\u{1F9EA}",
];


/**
 * 各タブ項目のラベル、選択肢、説明文をローカライズキーで定義する。
 */
export const RIBBON_DEFINITIONS: RibbonDefinitions = {
    tabs: {
        home: { kind: "message", path: "ribbon.tabs.home" },
        insert: { kind: "message", path: "ribbon.tabs.insert" },
        table: { kind: "message", path: "ribbon.tabs.table" },
        view: { kind: "message", path: "ribbon.tabs.view" },
        export: { kind: "message", path: "ribbon.tabs.export" },
        convert: { kind: "message", path: "ribbon.tabs.convert" },
        settings: { kind: "message", path: "ribbon.tabs.settings" },
        help: { kind: "message", path: "ribbon.tabs.help" },
    },

    groups: {
        history: { label: { kind: "message", path: "ribbon.groups.history" } },
        paragraph: { label: { kind: "message", path: "ribbon.groups.paragraph" } },
        textFormat: { label: { kind: "message", path: "ribbon.groups.textFormat" } },
        clear: { label: { kind: "message", path: "ribbon.groups.clear" } },
        basic: { label: { kind: "message", path: "ribbon.groups.basic" } },
        // 6 個を 3 列 × 2 段に固定し、どの言語でも 1 つだけの段や部品の重なりを作らない（styles.css の .ribbon-insert-block-group）。
        block: {
            label: { kind: "message", path: "ribbon.groups.block" },
            className: "ribbon-insert-block-group",
        },
        assist: { label: { kind: "message", path: "ribbon.groups.assist" } },
        rows: { label: { kind: "message", path: "ribbon.groups.rows" } },
        columns: { label: { kind: "message", path: "ribbon.groups.columns" } },
        alignment: {
            label: { kind: "message", path: "ribbon.groups.alignment" },
        },
        excel: { label: { kind: "message", path: "ribbon.groups.excel" } },
        pane: { label: { kind: "message", path: "ribbon.groups.pane" } },
        preview: {
            label: { kind: "message", path: "ribbon.groups.preview" },
        },
        theme: {
            label: { kind: "message", path: "ribbon.groups.theme" },
        },
        presets: { label: { kind: "message", path: "ribbon.labels.outputPreset" } },
        // 4 個を 2 段 × 2 列に固定し、1 段目だけが長く 2 段目の右に余白が残る折り返しを避ける（styles.css の .ribbon-two-row-group）。
        pdf: {
            label: { kind: "message", path: "ribbon.groups.pdf" },
            className: "ribbon-two-row-group",
        },
        html: { label: { kind: "message", path: "ribbon.groups.html" } },
        // 「同じフォルダへ直接出力」と出力ボタンを縦に積み、出力タブの横幅を広げない（styles.css の .ribbon-stacked-group）。
        docx: {
            label: { kind: "message", path: "ribbon.groups.docx" },
            className: "ribbon-stacked-group",
        },
        xlsx: {
            label: { kind: "message", path: "ribbon.groups.xlsx" },
            className: "ribbon-stacked-group",
        },
        inspection: {
            label: { kind: "message", path: "ribbon.groups.inspection" },
        },
        formatConversion: {
            label: { kind: "message", path: "ribbon.groups.formatConversion" },
        },
        images: {
            label: { kind: "message", path: "ribbon.settings.images" },
            className: "ribbon-settings-group",
        },
        fonts: {
            label: { kind: "message", path: "ribbon.settings.fonts" },
            className: "ribbon-settings-group",
        },
        mermaidSettings: {
            label: { kind: "message", path: "ribbon.settings.mermaid" },
            className: "ribbon-settings-group ribbon-settings-mermaid-group",
        },
        help: { label: { kind: "message", path: "ribbon.groups.help" } },
    },

    items: {
        undo: {
            label: { kind: "message", path: "ribbon.labels.undo" },
            options: { shortcut: "Ctrl+Z" },
        },
        redo: {
            label: { kind: "message", path: "ribbon.labels.redo" },
            options: { shortcut: "Ctrl+Y" },
        },
        style: {
            label: { kind: "message", path: "ribbon.labels.style" },
            options: { choices: headingChoices },
        },
        quote: {
            label: { kind: "message", path: "ribbon.labels.quote" },
        },
        bulletList: {
            label: { kind: "message", path: "ribbon.labels.bulletList" },
        },
        orderedList: {
            label: { kind: "message", path: "ribbon.labels.orderedList" },
        },
        taskList: {
            label: { kind: "message", path: "ribbon.labels.taskList" },
        },
        indent: {
            label: { kind: "message", path: "ribbon.labels.indent" },
        },
        outdent: {
            label: { kind: "message", path: "ribbon.labels.outdent" },
        },
        bold: {
            label: { kind: "message", path: "ribbon.labels.bold" },
        },
        italic: {
            label: { kind: "message", path: "ribbon.labels.italic" },
        },
        strike: {
            label: { kind: "message", path: "ribbon.labels.strike" },
        },
        underline: {
            label: { kind: "message", path: "ribbon.labels.underline" },
        },
        highlight: {
            label: { kind: "message", path: "ribbon.labels.highlight" },
        },
        code: {
            label: { kind: "message", path: "ribbon.labels.code" },
        },
        superscript: {
            label: { kind: "message", path: "ribbon.labels.superscript" },
        },
        subscript: {
            label: { kind: "message", path: "ribbon.labels.subscript" },
        },
        textColor: {
            label: {
                kind: "message",
                path: "ribbon.labels.textColor",
            },
        },
        clearInline: {
            label: { kind: "message", path: "ribbon.labels.clearInline" },
        },
        clearBlock: {
            label: { kind: "message", path: "ribbon.labels.clearBlock" },
        },
        link: {
            label: { kind: "message", path: "ribbon.labels.link" },
        },
        image: {
            label: { kind: "message", path: "ribbon.labels.image" },
            options: { shortcut: "Ctrl+V" },
        },
        drawio: {
            label: { kind: "literal", value: "draw.io" },
        },
        tableSize: {
            label: { kind: "message", path: "ribbon.labels.tableSize" },
            container: "tableInsertForm",
            options: {
                fields: [
                    {
                        id: "rows",
                        label: { kind: "message", path: "ribbon.labels.rows" },
                        min: 2,
                    },
                    {
                        id: "columns",
                        label: { kind: "message", path: "ribbon.labels.columns" },
                        min: 1,
                    },
                ],
            },
        },
        insertTable: {
            label: { kind: "message", path: "ribbon.labels.insertTable" },
            container: "tableInsertForm",
        },
        horizontalRule: {
            label: { kind: "message", path: "ribbon.labels.horizontalRule" },
        },
        hardBreak: {
            label: { kind: "message", path: "ribbon.labels.hardBreak" },
        },
        blankLine: {
            label: { kind: "message", path: "ribbon.labels.blankLine" },
        },
        codeBlock: {
            label: { kind: "message", path: "ribbon.labels.codeBlock" },
        },
        mermaid: {
            label: { kind: "message", path: "app.inspector.mermaid" },
        },
        math: {
            label: { kind: "message", path: "ribbon.labels.math" },
        },
        footnote: {
            label: { kind: "message", path: "ribbon.labels.footnote" },
        },
        toc: {
            label: { kind: "message", path: "ribbon.labels.toc" },
        },
        pageBreak: {
            label: { kind: "message", path: "ribbon.labels.pageBreak" },
        },
        note: {
            label: { kind: "message", path: "renderer.alerts.note" },
        },
        warning: {
            label: { kind: "message", path: "renderer.alerts.warning" },
        },
        emoji: {
            label: { kind: "message", path: "ribbon.labels.emoji" },
            options: { values: documentEmojiValues },
        },
        rowBefore: {
            label: { kind: "message", path: "ribbon.labels.addBefore" },
        },
        rowAfter: {
            label: { kind: "message", path: "ribbon.labels.addAfter" },
        },
        deleteRow: {
            label: { kind: "message", path: "ribbon.labels.deleteRow" },
        },
        colBefore: {
            label: { kind: "message", path: "ribbon.labels.addLeft" },
        },
        colAfter: {
            label: { kind: "message", path: "ribbon.labels.addRight" },
        },
        deleteColumn: {
            label: { kind: "message", path: "ribbon.labels.deleteColumn" },
        },
        tableHeader: {
            label: { kind: "message", path: "ribbon.labels.header" },
            options: {
                fields: [
                    {
                        id: "header",
                        label: { kind: "message", path: "ribbon.labels.header" },
                        placeholder: {
                            kind: "message",
                            path: "ribbon.labels.headerPlaceholder",
                        },
                    },
                ],
            },
        },
        alignLeft: {
            label: { kind: "message", path: "ribbon.labels.alignLeft" },
        },
        alignCenter: {
            label: { kind: "message", path: "ribbon.labels.alignCenter" },
        },
        alignRight: {
            label: { kind: "message", path: "ribbon.labels.alignRight" },
        },
        alignColumns: {
            label: { kind: "message", path: "ribbon.labels.alignColumns" },
        },
        cellBreak: {
            label: { kind: "message", path: "ribbon.labels.cellBreak" },
            options: { shortcut: "Alt+Enter" },
        },
        openTableEditor: {
            label: { kind: "message", path: "app.tableEditor.title" },
        },
        copyTsv: {
            label: { kind: "message", path: "ribbon.labels.copyTsv" },
        },
        outline: {
            label: { kind: "message", path: "ribbon.outline" },
            options: {
                title: { kind: "message", path: "ribbon.outlineTitle" },
            },
        },
        scrollSync: {
            label: { kind: "message", path: "ribbon.scrollSync" },
            options: {
                title: { kind: "message", path: "ribbon.scrollSyncTitle" },
            },
        },
        imageResize: {
            label: {
                kind: "message",
                path: "ribbon.labels.imageResize",
            },
            options: {
                title: {
                    kind: "message",
                    path: "ribbon.labels.imageResizeControls",
                },
            },
        },
        mermaidDrawioButton: {
            label: {
                kind: "message",
                path: "ribbon.labels.mermaidDrawioButton",
            },
            options: {
                title: {
                    kind: "message",
                    path: "ribbon.labels.mermaidDrawioButtonControls",
                },
            },
        },
        editorTheme: {
            label: { kind: "message", path: "ribbon.labels.editorTheme" },
            options: {
                choices: [
                    {
                        value: "light",
                        label: { kind: "message", path: "ribbon.labels.light" },
                    },
                    {
                        value: "dark",
                        label: { kind: "message", path: "ribbon.labels.dark" },
                    },
                ],
            },
        },
        headingNumbering: {
            label: { kind: "message", path: "ribbon.labels.headingNumbering" },
            options: {
                title: { kind: "message", path: "ribbon.labels.headingNumberingTitle" },
                // 値は shared/headingNumbering の HEADING_NUMBERING_MODES と package.json の enum に合わせる。
                choices: [
                    {
                        value: "off",
                        label: { kind: "message", path: "ribbon.labels.headingNumberingOff" },
                    },
                    {
                        value: "h1",
                        label: { kind: "message", path: "ribbon.labels.headingNumberingH1" },
                    },
                    {
                        value: "h2",
                        label: { kind: "message", path: "ribbon.labels.headingNumberingH2" },
                    },
                ],
            },
        },
        outputPresetSelect: {
            label: { kind: "message", path: "ribbon.labels.outputPreset" },
        },
        openPrintSettings: {
            label: { kind: "message", path: "app.printSettings" },
        },
        printPreview: {
            label: { kind: "message", path: "ribbon.labels.printPreview" },
        },
        savePdfWithoutDialog: {
            label: { kind: "message", path: "ribbon.labels.saveWithoutDialog" },
        },
        exportPdf: {
            label: { kind: "message", path: "ribbon.labels.exportPdf" },
        },
        embedImages: {
            label: { kind: "message", path: "ribbon.labels.embedImages" },
        },
        convertLinkedMarkdown: {
            label: {
                kind: "message",
                path: "ribbon.labels.convertLinkedMarkdown",
            },
        },
        showOutlineSidebar: {
            label: {
                kind: "message",
                path: "ribbon.labels.showOutlineSidebar",
            },
        },
        saveWithoutDialog: {
            label: { kind: "message", path: "ribbon.labels.saveWithoutDialog" },
        },
        exportHtml: {
            label: { kind: "message", path: "ribbon.labels.exportHtml" },
        },
        docxSaveWithoutDialog: {
            label: { kind: "message", path: "ribbon.labels.saveWithoutDialog" },
        },
        exportDocx: {
            label: { kind: "message", path: "ribbon.labels.exportDocx" },
        },
        xlsxSaveWithoutDialog: {
            label: { kind: "message", path: "ribbon.labels.saveWithoutDialog" },
        },
        exportXlsx: {
            label: { kind: "message", path: "ribbon.labels.exportXlsx" },
        },
        preflight: {
            label: { kind: "message", path: "ribbon.labels.preflight" },
        },
        convertToMarkdown: {
            label: { kind: "message", path: "ribbon.labels.convertToMarkdown" },
            options: {
                title: { kind: "message", path: "ribbon.labels.convertToMarkdownTitle" },
            },
        },
        convertToTextile: {
            label: { kind: "message", path: "ribbon.labels.convertToTextile" },
            options: {
                title: { kind: "message", path: "ribbon.labels.convertToTextileTitle" },
            },
        },
        imageDirectory: {
            label: { kind: "message", path: "ribbon.settings.imageDirectory" },
            options: {
                fields: [
                    {
                        id: "directory",
                        label: {
                            kind: "message",
                            path: "ribbon.settings.imageDirectory",
                        },
                        placeholder: {
                            kind: "message",
                            path: "ribbon.settings.imageDirectoryPlaceholder",
                        },
                    },
                ],
                hint: {
                    kind: "message",
                    path: "ribbon.settings.imageDirectoryHint",
                },
            },
        },
        fontSettings: {
            label: { kind: "message", path: "ribbon.settings.fontSettings" },
            options: {
                fields: [
                    {
                        id: "editor",
                        label: { kind: "message", path: "ribbon.settings.editorFontFamily" },
                        placeholder: {
                            kind: "message",
                            path: "ribbon.settings.fontFamilyPlaceholder",
                        },
                    },
                    {
                        id: "preview",
                        label: { kind: "message", path: "ribbon.settings.previewFontFamily" },
                        placeholder: {
                            kind: "message",
                            path: "ribbon.settings.fontFamilyPlaceholder",
                        },
                    },
                ],
                hint: {
                    kind: "message",
                    path: "ribbon.settings.fontFamilyHint",
                },
            },
        },
        mermaidFontSize: {
            label: { kind: "message", path: "ribbon.settings.mermaidFontSize" },
            options: {
                hint: {
                    kind: "message",
                    path: "ribbon.settings.mermaidFontSizeHint",
                },
            },
        },
        shortcuts: {
            label: { kind: "message", path: "ribbon.labels.shortcuts" },
        },
        features: {
            label: { kind: "message", path: "ribbon.labels.features" },
        },
    },

    containers: {
        tableInsertForm: {
            className: "ribbon-form",
            ariaLabel: { kind: "message", path: "ribbon.labels.tableSize" },
        },
    },

    headerItems: {
        search: {
            label: { kind: "message", path: "ribbon.search" },
            options: {
                variant: "source",
                title: { kind: "message", path: "ribbon.search" },
            },
        },
        splitView: {
            label: { kind: "message", path: "ribbon.split" },
            options: { variant: "source" },
            group: "viewModes",
        },
        textOnly: {
            label: { kind: "message", path: "ribbon.textOnly" },
            options: { variant: "source" },
            group: "viewModes",
        },
        previewOnly: {
            label: { kind: "message", path: "ribbon.previewOnly" },
            options: { variant: "source" },
            group: "viewModes",
        },
        openSource: {
            label: { kind: "message", path: "ribbon.source" },
            options: {
                variant: "header",
                title: { kind: "message", path: "ribbon.sourceTitle" },
            },
        },
        collapse: {
            label: { kind: "message", path: "ribbon.collapse" },
            expandedLabel: { kind: "message", path: "ribbon.collapse" },
            collapsedLabel: { kind: "message", path: "ribbon.expand" },
            options: { variant: "header" },
        },
    },

    headerGroups: {
        viewModes: {
            className: "ribbon-view-controls",
            ariaLabel: { kind: "message", path: "ribbon.groups.pane" },
        },
    },

    tabListLabel: { kind: "message", path: "ribbon.label" },
};
