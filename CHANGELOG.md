# Changelog

## 1.3.0

- Added automatic Marp slide previews for Markdown files with `marp: true` in YAML front matter.

## 1.3.1

- Added links from headings to their sections in exported HTML.
- Added immediate notifications when PDF or HTML export starts.

## 1.4.0

- Changed the mermaid rendering engine to Pele.

## 1.4.1

- Added resizing and a hide button to the HTML outline option.

## 1.4.2

- Added the ability to paste SVG images from the clipboard in the source editor.

## 1.4.3

- Added image resizing to Marp slide previews.
- Fixed Marp previews returning to the first slide while the Markdown is being updated.

## 1.4.4

- Added Mermaid diagrams to Marp slides, with per-diagram size adjustment.
- Added page breaks between Marp slides in PDF exports.

## 1.5.0

- Added Textile document previews with mixed Markdown and Textile rendering.
- Added syntax highlighting for nested Textile list markers.
- Added Textile rendering to HTML and PDF output.

## 1.5.1

- Added a global Mermaid font-size setting for previews and HTML/PDF output, including Marp.

## 1.5.2

- Added theme-specific heading colors to previews and HTML/PDF output.

## 1.5.3

- Fixed table sizing in HTML and PDF output so short cell values remain on one line and longer content wraps within the available page width.

## 2.0.0

- Changed HTML and PDF export to use `@metrosoft/markdown-easy-converter`.
- Fixed preview spacing and highlight/table colors.

## 2.0.1

- Added a feature to insert blank lines.

## 2.0.2

- Added inserting draw.io diagrams and opening them in the draw.io editor from the preview.
- Added a discard confirmation to the table editor.

## 2.0.3

- Added Ctrl+click to open links in the source editor.
- Changed image insertion to reference existing workspace images without copying.

## 2.0.4

- Added link completion and link updates when files or folders are moved or renamed.
- Added a Convert tab that rewrites the whole document between Textile and Markdown.

## 2.1.0

- Added DOCX (Word) export to the Export tab, the command palette, and the Explorer.

## 2.1.1

- Added saved print settings that can be named, switched, and shared as JSON.

## 2.1.2

- Table editor fits sizes to content, widens columns while typing, and adds Auto-fit.
- Table editor applies changes on close and keeps the caret in place on line-break edits.

## 2.1.3

- Added Ctrl+G to jump to a line and show it at the top of the editor.

## 2.1.4

- Outline jumps put the heading at the top of the editor;

## 2.1.5

- Added heading numbers to the preview, print preview, and PDF/HTML exports.
- Code block, Mermaid (31 diagram types), and Emoji are split buttons.

## 2.1.6

- Dragging the divider resizes the panes vertically when the split view is stacked.

## 2.1.7

- Added Convert to draw.io to Mermaid previews to replace them with a .drawio.svg.

## 2.1.8

- Preserved multiline spreadsheet cells on paste.
- Preserved multiline table cells when converting between Markdown and Textile.

## 2.1.9

- Added XLSX (Excel grid) export to the Export tab, the command palette, and the Explorer.
