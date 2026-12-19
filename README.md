# Markdown Easy Visual Editor

This is a VS Code extension for writing Markdown and Textile.\
Your document stays in its source format.\
Edit the source directly.\
View the live preview beside it as you edit.

<img src="./resources/image1.png" alt="image" width="800">

## Features

- Edit Markdown and preview the result side by side.
- Open `.textile` files in the visual editor. Use Textile syntax in Markdown too.
- Switch between split view, text-only view, and preview-only view.
- Format text and create lists from the ribbon. Insert links, images, and tables. Add code blocks, math, or Mermaid diagrams. The ribbon also offers footnotes, alerts, and more.
- Convert the whole document from the **Convert** tab. Switch between Textile and Markdown. Convert back and keep the same preview.
- Navigate long documents with an outline generated from headings.
- Number headings in the preview, PDF, and HTML. Numbers look like `1.`, `1.1`, and `1.1.1`. The source stays the same.
- Search and replace text with `Ctrl+F` on Windows/Linux or `Cmd+F` on macOS.
- Complete link paths and heading anchors while typing Markdown links.
- Move or rename files or folders in VS Code. Relative links can update automatically.
- Paste or drop images into a document and save them as local assets.
- Resize and align images directly in the preview.
- Insert draw.io diagrams. Click a diagram in the preview to open it in the draw.io editor.
- Copy tables as TSV. Paste spreadsheet data into Markdown tables.
- Edit Markdown tables like a spreadsheet. Edit cells. Manage and resize rows and columns. Move or resize the editor.
- Review local links and images before exporting.
- Preview and export your document as a PDF.
- Export to HTML. Set options for images and linked Markdown.
- Export an editable Word document (DOCX). It uses native Word equations.
- Export an Excel worksheet (XLSX) on a grid of small square cells. Deeper headings, lists, and quotes start further right.
- Right-click selected source text. Attach that file range to the Copilot Chat view.

## Requirements

- Visual Studio Code 1.106 or later.
- A local, saved Markdown document for image insertion.
- A trusted VS Code workspace for PDF, HTML, DOCX, and XLSX export.

## Get started

1. Open a folder in VS Code. Open a `.md` or `.markdown` file in it.
2. If it opens in the regular editor, right-click the file.\
   Choose **Open With > Markdown Easy Visual Editor**.\
   Or run this command from the Command Palette:
   - **Markdown Easy Visual Editor: Open in visual editor**
3. Edit in the text pane and check the live preview.
4. Save with `Ctrl+S` (`Cmd+S` on macOS).

## Choose a view

The view buttons at the top of the editor provide three layouts:

- **Split**: show the Markdown source and preview together.
- **Text only**: focus on the Markdown source.
- **Preview only**: read the rendered document without the editing pane.

Toggle the heading outline with **View > Outline**. Choose a heading to jump to its section.\
Zoom the editor and preview with **Ctrl+wheel** or **Cmd+wheel**.

![View controls, document outline, source, and preview](./resources/readme-view-outline.png)

Right-click an outline item or a heading in the split Markdown preview. Keep the pointer still to open the menu.\
Right-drag an outline item to move its section.

Choose **Copy link to section** for a link within the document.\
For links from another Markdown file in the same workspace folder:

- **Copy section link from this workspace folder**

Workspace links start at the folder root. Example: `[Heading](/guides/setup.md#setup "MVE workspace-root link")`. The title marks the path for the extension. The preview hides the title.

The ribbon can be collapsed when you need more space for your document.

### Reorder sections from the outline

Right-drag an outline item to move its Markdown section. The heading and all descendants move together.\
The drop marker sits before or after the target heading.

The heading level must not change during a move:

- Move a parent to another parent at the same level. All its children move with it.
- Move a child to another parent if its level stays the same. Its descendants move with it.
- Drop a child on a parent with no child headings. It becomes the first child and keeps its level.
- Moves across heading levels are blocked. For example, you cannot drop `#` onto `##`.

For example, moving `# A` after `# B` carries the entire `# A` section:

```text
Before:                 After:
# A                     # B
## A-1                  ## B-1
# B                     # A
## B-1                  ## A-1
```

Move `## A-1` after `## B-1` to change its parent. It stays at level 2:

```text
Before:                 After:
# A                     # A
## A-1                  # B
# B                     ## B-1
## B-1                  ## A-1
```

After a move, you can undo or redo it.

## Edit and format Markdown

### Home

![demo1](./resources/demo1.gif)

Apply headings, quotes, lists, and indentation. Use bulleted, numbered, or task lists. For text, use bold, italic, strikethrough, or underline. You can also use highlights and inline code. Superscript and subscript are available too.

![Home ribbon with Markdown source and live preview](./resources/readme-home.png)

### Insert

- Insert links, images, tables, or horizontal rules. Add line breaks, blank lines (`<br>`), or page breaks. Insert code blocks, math, footnotes, or tables of contents. Callouts and emoji are also available.
- **Code block**, **Mermaid**, and **Emoji** are split buttons.\
  Click **▾** to choose and insert an item. Pick a language, diagram type, or emoji.\
  The last choice appears below the button. Click the main button to reuse it. Plain text, flowchart, and 📘 are the defaults.\
  **Code block** wraps selected text in a code block. It uses the chosen language.
- The Mermaid menu omits ZenUML because the preview cannot render it.
- Mermaid offers 31 types listed in its documentation.\
  Examples include flowcharts, sequence diagrams, and class diagrams.\
  Gantt charts and mind maps are also available.

![Insert ribbon with source and live preview](./resources/readme-insert.png)

### Table

Place the cursor in a Markdown table to use the table tools.

- Open the table editor and edit cells directly. Columns and rows fit their contents when the editor opens. Columns widen as you type to prevent wrapping.
- Use **Auto-fit** to size columns and rows to their contents. Apply it to the selection or the whole table.
- Close the table editor with ×, Esc, or Ctrl+Enter to apply changes.\
  Press Ctrl+Z in the editor to undo.
- Add or delete rows and columns.
- Copy rows and columns, and drag row and column headers to reorder them.
- Toggle the header row.
- Align cells left, center, or right.
- Click column or row boundaries to fit them to the contents. Drag a boundary to set the size by hand.
- Drag the title bar to move the table editor. Drag the bottom-right corner to resize it.
- Set a header name when adding a column.
- Copy the table as tab-separated values with **Copy as TSV**.

![Spreadsheet-like Markdown table editor](./resources/readme-table-editor.png)

Copy spreadsheet cells and paste them into the editor. This inserts a Markdown table. If the cursor is in a table, it adds the data there.

Press `Alt+Enter` inside a table cell to insert a line break in that cell.

### View

Open the same Markdown file in a regular text editor. It opens beside the visual editor. Toggle the outline or adjust the layout.

Choose **Heading numbers** for numbers like `1.`, `1.1`, and `1.1.1`. They appear in the preview, print preview, PDF, and HTML.\
The source and heading links stay the same. DOCX, XLSX, and Marp have no heading numbers.

**From H1** numbers every heading. **From H2** starts at H2 and leaves H1 as the title. A skipped level appears as `0`, as in `1.0.1` for H3 directly after H1.

Numbering skips headings in quotes and lists. It also skips the heading rendered from front matter. Front matter starts on line one. Its first key must follow `---` directly.

### Convert

Choose **To Markdown** or **To Textile** to convert the whole document.\
The preview shows the same content in the target syntax.\
One **Undo** restores the text and preview.

![Convert ribbon with a Markdown document and its preview](./resources/readme-convert-markdown.png)

![The same document after To Textile, with the same preview](./resources/readme-convert-textile.png)

Conversion keeps the meaning of headings, paragraphs, and line breaks.\
Quotes, code blocks, lists, and tables keep their meaning. So do links, images, footnotes, and inline formatting.\
Existing HTML stays intact. Conversion adds no HTML.

Plain syntax preserves elements the target cannot render.\
Mermaid becomes a `mermaid` code block. Display math becomes a `math` code block.\
Inline math and task marks stay as text. Front matter becomes a Textile comment (`###.`).\
The Markdown preview renders Textile-only syntax too. Classes, alignment, abbreviations, and definition lists stay in Textile.

Markdown code blocks can show a language label and **Copy**. Footnote positions can differ.\
Some checkboxes and diagrams render only in Markdown.

The editor always applies the conversion.\
Textile lacks nested quotes and lists in quotes. It also lacks code blocks in list items.\
The editor uses the closest form.\
A message marks the line where the preview may change. Marp decks open in the regular preview after conversion.

Convert back to reverse the rules. A round trip keeps the preview. Text in standard form also stays the same.\
Other spellings use one standard form. For example, `__bold__` becomes `**bold**`. Reference links become inline links. Footnote labels become numbers. Lines within a paragraph join.\
Hard line breaks use a trailing backslash (`\`).

The file name and extension stay the same.\
The editor remembers each file's converted format in the workspace.\
It uses that format when you reopen the file.\
Elsewhere, the file extension sets the format.

### Help

Open **Shortcuts** for the built-in keyboard shortcuts. Open **Features** for an overview of the editing tools.

![Help ribbon and built-in keyboard shortcuts](./resources/readme-help-shortcuts.png)

## Links

### Complete link paths and headings

Link suggestions appear as you type a destination in the source editor. Press `Ctrl+Space` to show them again.

- File suggestions appear after `](` or `[id]: `. They also appear after HTML's `src="` or `href="`. Choose a file from the document's workspace folder. The path is relative to the current document. Spaces and parentheses are encoded.
- Use `#` for heading suggestions.\
  <code>[text]&#40;#</code> lists headings in the current file. <code>[text]&#40;guide.md#</code> lists headings in `guide.md`.\
  Anchor IDs match the preview and **Copy link to section**.

Suggestions are not shown inside code or in `.textile` documents.

### Update links when files move

Move or rename a file or folder in VS Code, for example in Explorer.\
The extension finds Markdown files with relative links to it. A prompt asks whether to update those links.

- **Update** applies to this move.
- **Always update** skips future prompts.
- **Don't update** turns the feature off.

Change this later in VS Code settings:

**Markdown Easy Visual Editor: Links: Update On File Move**

- Links inside a moved Markdown file update too. They keep pointing to the same targets.
- The prompt shows an estimated file count. Later moves wait for an answer or dismissal. Your answer includes those moves.
- `#heading`, `?query`, `./` prefixes, and titles stay intact.\
  Code links, URLs, and absolute paths stay intact too.
- The update is a refactoring. Use **Undo** to reverse it.\
  VS Code follows **Files: Refactoring Auto Save**.
- This works once VS Code starts, even with no visual editor open.\
  VS Code alone updates the links if this setting is on:\
  **Markdown: Update Links On File Move**

## Images

### Insert an image

![demo2](./resources/demo2.gif)

Save the Markdown document first.\
Use one of these methods while the source is editable:

- Paste an image with `Ctrl+V` or `Cmd+V`.
- Drag an image file into the editor.
- Choose **Insert > Image** and select an image file.

The editor inserts a relative Markdown reference.\
Selected files in the document folder or workspace stay in place.\
Pasted, dropped, or external images are saved locally first.\
The default folder is:

```text
assets/<document-name>/
```

Edit **Image save path rule** on the **Settings** tab. The path is relative to the Markdown file.\
`${documentBasename}` is the file name without its extension. Use `.` to save images beside the document.

Select an image in the preview to see its alt text and reference. Drag its handle to resize it. Use the alignment controls to align it. Changes are written back to the Markdown source.

![Image properties in the preview](./resources/readme-image-preview.png)

![Image resizing in the live preview](./resources/readme-image-resize.png)

Supported image formats:

- PNG, APNG, JPEG, GIF, WebP, BMP, and SVG
- AVIF, ICO, HEIC, HEIF, JXL, and TIFF

To display remote images, enable this option in VS Code settings:

- **Markdown Easy Visual Editor: Remote Images Enabled**

### Insert and edit a draw.io diagram

Create an editable [draw.io](https://www.drawio.com/) diagram without leaving the document. Editing requires the [Draw.io Integration](https://marketplace.visualstudio.com/items?itemName=hediet.vscode-drawio) extension (`hediet.vscode-drawio`).

1. Save the Markdown document. Put the cursor where the diagram should go. Choose **Insert > draw.io**.

   ![The draw.io button on the Insert ribbon](./resources/readme-drawio-button.png)

2. The editor saves a small placeholder diagram in the image folder. The default folder is `assets/<document-name>/`. File names include a timestamp. Example: `diagram-20261105-000337.drawio.svg`.\
   For a duplicate name, it adds a suffix such as `-2`.\
   It inserts a linked image at the cursor. The preview shows the diagram:

   ```markdown
   [![draw.io](assets/architecture/diagram-20261105-000337.drawio.svg)](assets/architecture/diagram-20261105-000337.drawio.svg)
   ```

   ![A placeholder diagram created and shown in the preview](./resources/readme-drawio-inserted.png)

3. Click the diagram in the preview to open it in the draw.io editor. Edit and save it there. The preview updates automatically.

   ![The diagram opened in the draw.io editor](./resources/readme-drawio-editor.png)

The preview opens local `.drawio.svg` and `.dio.svg` images in draw.io. Click an image to open it. Marp previews and unlinked images work too. Remote images use the usual image preview. Without Draw.io Integration, the file opens in the default editor. A notification offers to show the extension.

#### Convert a Mermaid diagram to draw.io

Point at a rendered Mermaid diagram in the Markdown preview.\
Click **Convert to draw.io** at the top right.

Conversion uses the draw.io bundled with Draw.io Integration.\
The converter and defaults match **Arrange > Insert > Mermaid**.\
The `.drawio.svg` goes in the image folder used by **Insert > draw.io**.

A linked image replaces the Mermaid block. Click it to open draw.io.\
Edit shapes individually. You can also edit the saved Mermaid source. **Undo** restores the block.

- Conversion uses the PDF browser (Edge or Chrome). It opens no visible window. It takes a few seconds. The button shows when conversion is running.
- draw.io lays out the diagram. Pele renders the preview. The results can look different.
- Document content stays local. The browser fetches only the font. It uses Google Fonts, as in draw.io.\
  If the fetch fails, the diagram references the external font.
- If the editor cannot find the source block, it skips conversion. This can happen in quotes or lists. If draw.io fails to convert, the editor shows the reason. It creates no file.
- Turn off **View > Preview > draw.io button** to hide the button. This works like the image resize controls. The choice applies to every document. It is stored in this setting:
  - `markdownEasyVisualEditor.preview.mermaidDrawioButtonVisible`

When saving to the image folder, the editor checks the SVG itself.\
This includes **Copy as SVG** in the source context menu. That action pastes as SVG. Pasted and dropped files are checked too. So are selected files that need a copy.\
SVGs with draw.io data use `.drawio.svg` so draw.io can edit them. Other SVGs use `.svg`. The contents determine the extension.

Add this editor association to `settings.json`. It opens `.drawio.svg` files in the DrawIO editor.

```json
"workbench.editorAssociations": {
  "*.drawio.svg": "hediet.vscode-drawio-text", 
  "*.dio.svg": "hediet.vscode-drawio-text"
}
```

## Supported Markdown

The renderer follows CommonMark and GitHub Flavored Markdown (GFM). It supports the following:

- Headings and heading-based outlines
- Bullet lists, numbered lists, and task lists
- Tables and table alignment
- Links and images
- Strikethrough, highlights, and underlines
- Footnotes
- Table of contents markers
- Fenced code blocks with syntax highlighting
- Mathematical expressions
- Mermaid diagrams
- Note, tip, important, warning, and caution callouts
- Page breaks

For example, a Mermaid diagram can be written as:

```mermaid
graph TD
  A[Start] --> B[Done]
```

```mermaid
flowchart TD
  A[Start] --> B[Done]
```

In the Markdown preview, right-click a rendered Mermaid diagram. Choose **Copy as PNG** to copy the whole diagram as an image.\
SVGs rasterize at 3× the source width and height. Preview zoom has no effect.\
Raster diagrams keep their resolution. Large diagrams shrink to fit the PNG limit.


![Rendered Markdown with tables, code, math, and Mermaid](./resources/readme-markdown-preview.png)

### Marp slide previews

Add `marp: true` to the opening YAML front matter.\
The file renders as a Marp slide deck:

```yaml
---
marp: true
---
```

![Marp slide preview](./resources/readme-marp-preview.png)

- Marp slides appear in split view, preview-only view, and print preview.
- Remove the marker or set it to `false`.\
  The preview returns to regular Markdown or PDF rendering.
- The built-in `default`, `gaia`, and `uncover` themes are available.
- PDF uses one page per slide, at the slide size. Examples: 16:9 and 4:3. HTML uses regular document output.

## Supported Textile

- Open `.textile` documents in the visual editor. Preview Textile formatting, lists, and tables. Links, images, and code appear too.
- Textile headings appear in the outline. Nested list markers are highlighted as you edit.\
  HTML and PDF exports include the rendered content.
- Use `bc(mermaid).` for a Textile code block with the `mermaid` language. It renders a Mermaid diagram, just as in Markdown.
- Markdown files can use recognized Textile syntax. Markdown wins where the syntaxes overlap.
- Use **Convert** to convert the entire document.\
  It uses equivalent Textile or Markdown syntax.

```text
h1. Textile heading
p. A paragraph with *strong*, +inserted+, and @inline code@.
* Bullet
** Nested bullet
"Textile website":https://textile-lang.com/
```

![Textile source and rendered preview](./resources/readme-textile-preview.png)

## Preview and export to PDF

![demo3](./resources/demo3.gif)

1. Open the **Export** tab.
2. Choose **Print settings**. Pick the size (A0–A6, B4, or B5) and orientation.\
   Set margins, headers, footers, and typography.
   - Body, H1–H6, and code font sizes can be set independently.
   - Adjust line height and paragraph spacing.\
     The font family follows **Settings > Preview font**.
   - Choose **Save new** to name and save the settings.\
     Switch presets in the panel or the **Export** tab.\
     Use **⋯** to overwrite, rename, or delete a preset. It also imports and exports JSON.
   - Add as many regex rules and replacements as needed.\
     They change text in PDF previews.\
     They also change PDF, HTML, DOCX, and XLSX output. The source stays the same.
   - Body matches can span inline formatting.\
     They stop at paragraphs, line breaks, or links.
3. Choose **Print preview** to review the result.
4. Choose **Export PDF**.
5. Leave **Export to the same folder without a dialog** on.\
   This saves beside the Markdown file. Turn it off to pick a destination.

![PDF print settings](./resources/readme-print-settings.png)

- Run **Preflight check** before export.\
  It checks for missing local images and broken local links. It also finds invalid tables.\
  It also flags other issues that may affect output.
  ![demo4](./resources/demo4.gif)

  ![Preflight check control and unresolved local references](./resources/readme-preflight-clean.png)
- `author`, `description`, and `keywords` in the opening YAML front matter become the PDF's Author, Subject, and Keywords.\
  Remove them before you share the PDF if they should stay private.
- PDF export needs a trusted workspace and Edge or Chrome. The extension tries Edge first.\
  If neither is found, set the executable path here:
  - **Markdown Easy Visual Editor: PDF Browser Path**

## Export to HTML

The **Export** tab can convert the current Markdown document to HTML.

1. Open the **Export** tab.
2. Choose the HTML options:
   - **Embed images in HTML**\
     On: embed local images as data URLs. Off: keep relative paths.
   - **Convert linked Markdown**\
     Follow local Markdown links recursively. Convert linked files to HTML. Point the links to those HTML files.
   - **Export directly to the same folder**\
     Save HTML beside the source without a dialog. This is on by default.
3. Choose **Export HTML**.
4. Choose **Open** in the completion notification.\
   The file opens in this extension's HTML preview. Links between exports open there too.\
   For an existing HTML file, right-click it in Explorer. Choose:
   - **Markdown Easy Visual Editor: Preview HTML**

![HTML export options](./resources/readme-export-options.png)

Linked Markdown files export as HTML when the option is on. Each HTML file goes in its corresponding location. The generated HTML uses SVG for Mermaid diagrams. HTML export requires a trusted workspace.

![Generated HTML in the editor preview](./resources/readme-html-preview.png)

## Export to DOCX

The **DOCX** group is on the **Export** tab. It saves the document as an editable Word file.

1. Open the **Export** tab.
2. Open **Print settings**. Set page size, margins, and font sizes.\
   Set the header, footer, and replacement rules. DOCX and PDF share these settings.
3. In the **DOCX** group, find **Export directly to same folder**. Leave it on to save beside the source Markdown file. Turn it off to choose a destination.
4. Choose **Export DOCX**.
5. Choose **Open** in the completion notification. The app associated with `.docx` opens the file.

![DOCX export options](./resources/readme-docx-export-options.png)

Equations become native Word equations. Marp exports as a regular document.\
DOCX and PDF share the same requirements. Both need a trusted workspace. Both need Microsoft Edge or Google Chrome.

![Page 1 of the generated DOCX, rendered by LibreOffice Writer](./resources/readme-docx-output.png)

## Export to XLSX

The **XLSX** group is on the **Export** tab. It saves the document as one Excel worksheet on a grid of small square cells.

1. Open the **Export** tab.
2. Open **Print settings**. Set page size, orientation, and margins.\
   Set the header, footer, and replacement rules. XLSX and PDF share these settings.
3. In the **XLSX** group, find **Export directly to same folder**. Leave it on to save beside the source Markdown file. Turn it off to choose a destination.
4. Choose **Export XLSX**.
5. Choose **Open** in the completion notification. The app associated with `.xlsx` opens the file.

![XLSX export options](./resources/readme-xlsx-export-options.png)

Each paragraph is one row. Each heading level, and each level of list or quote nesting, starts one column further right.\
Each table row is one row. Images, Mermaid diagrams, and equations are placed as pictures.\
Line height and paragraph spacing do not apply because rows have a fixed height. Marp exports as a regular document.\
A cell holds one link, so only the first link on a line or in a table cell is kept. If content is lost or an image is missing, the completion notification becomes a warning. It shows the number of warnings and up to three of them.\
Text that runs past the right edge of the print area is cut off on paper. This does not cause a warning. Check the result before you share it.\
XLSX and PDF share the same requirements. Both need a trusted workspace. Both need Microsoft Edge or Google Chrome.

![The generated XLSX in LibreOffice Calc, with deeper headings and list items starting further right](./resources/readme-xlsx-output.png)

## Export from the VS Code Explorer

You can export a `.md` or `.markdown` file directly from the VS Code Explorer:

1. Right-click the Markdown file in the Explorer.
2. Select the command for your format:
   - **Markdown Easy Visual Editor: Export PDF**
   - **Markdown Easy Visual Editor: Export HTML**
   - **Markdown Easy Visual Editor: Export DOCX**
   - **Markdown Easy Visual Editor: Export XLSX**

The extension opens the file if needed. Export waits for the editor and preview.\
Explorer and the **Export** tab generate the same PDF, HTML, DOCX, and XLSX output.

The export uses the same defaults as the editor UI. It saves beside the source Markdown file by default. Output names are `<name>.pdf`, `<name>.html`, `<name>.docx`, and `<name>.xlsx`.

## Settings

Use the editor's **Settings** tab for the image path. You can set separate editor and preview fonts.\
Mermaid font size is shared by preview, HTML, PDF, DOCX, and XLSX.\
For all options, search VS Code settings for:

**Markdown Easy Visual Editor**

![Editor settings](./resources/readme-settings.png)

| Setting | Purpose | Default |
| --- | --- | --- |
| **Language** | Editor language or VS Code language | Auto |
| **Editor: Theme** | Light or dark theme | Dark |
| **Images: Directory** | Local image folder<br>`${documentBasename}`: file name stem | `assets/${documentBasename}` |
| **Images:&nbsp;Maximum Paste&nbsp;Size&nbsp;(MB)** | Size limit per pasted image | `100` |
| **Remote&nbsp;Images: Enabled** | Show remote images in preview | Enabled |
| **Links:&nbsp;Update On&nbsp;File&nbsp;Move** | Relative links on move or rename<br>Ask, always, or never | Ask |
| **Mermaid: Theme** | Preview theme for Mermaid | Auto |
| **Mermaid: Font Size** | Shared size for preview<br>and HTML, PDF, DOCX, XLSX | `16` px |
| **PDF:&nbsp;Browser Path** | Edge or Chrome path<br>when auto-detect fails | Automatic detection |
| **Preview:&nbsp;Heading Numbering** | Number from H1 or H2<br>Preview, print preview, PDF, HTML<br>Also on the **View** tab | Off |

## Keyboard shortcuts

| Shortcut | Action |
| --- | --- |
| `Ctrl+F` / `Cmd+F` | Open search and replace. |
| `Ctrl+G` | Go to a line number. |
| `Ctrl+V` / `Cmd+V` | Paste text.<br>Clipboard images: save and insert. |
| `Alt+Enter` | Line break in a table cell. |
| `Ctrl+wheel` / `Cmd+wheel` | Zoom editor and preview. |
| `Ctrl+click` / `Cmd+click` | Open source links as in preview.<br>Hover to see the target. |

![Search and replace in the editor](./resources/readme-search-replace-clean.png)

## Troubleshooting

### PDF export is unavailable

Trust the current workspace. Try **Export > Print preview** again.\
If neither browser is found, set **PDF: Browser Path**. Use the Edge or Chrome executable path.

### The PDF contains missing images or links

Run **Export > Preflight check**. Check each relative image and link.\
Targets must exist beside the Markdown document.

## License

Licensed under MIT
