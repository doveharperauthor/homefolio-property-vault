# For developers: how DovePress is built

This document is for people who work on the code.
User documents come first in this set.
Read them before you change behavior.

## Stack

- Language: TypeScript.
- Interface: React.
- Build tool: Vite.
- Routing: TanStack Router and TanStack Start.
- Styles: Tailwind CSS.
- iPhone app: Capacitor. The web code runs in a native shell.
- Tests: Vitest with jsdom.
- Package manager: Bun.

## Code layout

- src/dovepress holds the app.
- src/dovepress/panels holds the tab screens.
- src/dovepress/parsers holds the import readers.
- src/website holds the public website.
- src/routes holds the routes. The app route is /publisher.
- src/test holds the tests.

The website and the app are separate.
A test enforces the separation.
Website code does not import app code.
App code does not import website code.

## State and storage

One state object holds the full project.
The state holds the raw text and the chapter list.
Each change goes through one dispatch function.
The dispatch function records undo history.
History depth depends on book size.
Small books keep 50 steps. Very large books keep fewer steps.

On the web, the state saves to browser local storage.
The storage key is dovepress-state.
On iPhone, the state saves to a file in the app documents folder.
The file name is dovepress_state.json.
The file is the only store on iPhone.
Images and custom fonts save outside the state object.
On the web they save to IndexedDB.
On iPhone they save to a media folder.

Save status is explicit: saving, saved, or failed.
The saved time is the write completion time.
A failed write shows a banner with a backup download button.
The app never shows Saved before the write is complete.

Known storage limit: the state holds the text two times.
The raw text and the chapter list both hold the full text.
On the web this sets a size ceiling for very large books.
Planned work removes the second copy.
Later planned work moves web storage to IndexedDB.

## Import

One function is the import entry point.
Each file type has a reader in the parsers folder.
Readers exist for Scrivener, Kindle Create, Word, and RTF.
Markdown, HTML, and text use the chapter detector.
The chapter detector finds chapter titles and scene breaks.
Typography polish runs at import only.
The polish does not change code blocks.

## Export

The export module builds the EPUB file and the PDF file.
The EPUB builder writes XHTML pages into a zip container.
The PDF builder lays out pages at the selected trim size.
The paginator is shared by the Read tab and the PDF builder.
The Read tab page count is the PDF page count.

## Build and release

- bun run test runs the full test suite.
- bun x tsc --noEmit runs the type check. The result must be zero errors.
- bun run build builds the website and the app.
- bun run build:mobile builds the iPhone bundle.
- The iPhone build runs in GitHub Actions on a macOS runner.
- Each build gets a changelog entry and a GitHub release.
- The release holds the unsigned .ipa file.

Do not use bun test. Use bun run test.
Some tests fail under full-suite load and pass alone.
Run a failed test alone before you call it a defect.

## Known limits

- A paragraph taller than one page is cut off in the Read tab.
- The running header is not mirrored on two-page spreads.
- Tables and lists in nonfiction books need more work.
- The web storage ceiling applies to very large books.

## Documentation rule

Update these documents after each round.
A behavior change without a document change is incomplete work.
Write in ASD-STE100 Simplified Technical English.
Keep sentences short. Use one term for one thing.
