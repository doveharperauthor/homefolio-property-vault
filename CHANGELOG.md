# DovePress Changelog

Release notes for every DovePress build, in App Store style. Newest first.

## Round 30 — Storage Rescue — 2026-12-13

Build: run #44 (GitHub Actions), commit `3709e277`. First build since Round 28; also carries Round 29 and the December 12 app fixes.

Fixed:
- The iPhone app no longer throws "Browser storage is full" on very large books — it was writing a redundant mirror copy into a small storage box the book outgrew; the real save file on the phone is now the only store
- The save indicator tells the truth: "Not saved" with a backup-download banner when a save fails, and the Saved time is when the write actually finished
- Typography polish no longer touches code — imported code keeps its straight quotes instead of curly ones
- The Scrivener "documents had notes but no readable text file" warning no longer fires for empty structural documents (part headers and the like) — only when real notes exist but the text file is genuinely missing
- Split chapter taps move the split point; renaming a chapter keeps its spaces; one word count everywhere, and proofing shows the exact PDF page count

Changed:
- Replacing your manuscript on import now asks "Replace your current book?" and names the file taking its place; the details popover button reads "Keep old details"
- Undo history depth now scales with book size, so very large books stay lighter in memory; the import undo is always protected
- The front page, logo and free-only pricing are merged into the main build

## Round 28 — Import Fixes From Device Testing — 2026-12-08

Build: run #43 (GitHub Actions), commit `8d11a61d`.

Fixed:
- Undo after an import brings the old book back whole — a "text changed" event from iOS that changed nothing no longer eats the first Undo
- Code blocks in Scrivener projects import as code blocks and print in monospace in the proof, EPUB and PDF, with no stray backslashes (style matching fixed for real Scrivener 3 projects, which also corrects headings and quotes)

Changed:
- Replacing your manuscript on import now asks with a full-screen popover — nothing imports until you tap Replace, and Cancel changes nothing
- After importing over an existing manuscript, a book-details popover shows the import summary with the file name at the top and your current book details below, ready to edit
- Empty chapters are skipped at import with a warning that says how many; a file with nothing but empty chapters fails with a clear message
- New settings icon

## Round 27 — Real-File Scrivener Fixes — 2026-12-08

Build: run #40 (GitHub Actions), commit `f5860757`. Tested against two real Scrivener 3 projects: Literature & Latte's user manual project (Windows) and the Scrivomatic sample (Mac).

Fixed:
- Scrivener section types are read properly now — parts, chapters, and appendices land where Scrivener put them instead of being guessed from folder depth
- Footnotes from Windows Scrivener projects collect at the end of their chapter (194 in the manual test) instead of sitting loose in the text
- Paragraphs from Mac Scrivener projects no longer run together
- Pictures stored inside a Scrivener project import in place; pictures the project only references from outside are skipped with a warning that says how many

## Round 26 — Scrivener + Kindle Create Import — 2026-12-08

Build: run #39 (GitHub Actions), commit `56e02c6d`. Includes Round 25, which was never merged to main on its own.

Added:
- Import a Scrivener project (a zipped .scriv): pick how the structure lands — folders as chapters, every document its own chapter, or keep Scrivener's parts, chapters, and scenes
- Scrivener documents marked "exclude from compile" stay out unless you switch them on; front and back matter can come along as chapters kept out of the contents page
- Scrivener footnotes collect at the end of their chapter; pictures inside Scrivener documents import in place
- Import a Kindle Create file (.kpf): DovePress pulls out the Word document stored inside and imports that, with a warning that edits made inside Kindle Create are not included
- Undo and redo everywhere: tap Undo to open the history list, tap a row to jump back to that point

Changed:
- Typing no longer wipes chapter settings — part assignments, chapter pictures, and contents-page choices survive edits and renames
- An import is one history entry ("Imported Scrivener project"), so one Undo brings the old book back whole
- The gutter control is a − / + stepper (0–54) with numbered directions
- Export options live on the Export tab only

Fixed:
- The preflight banner no longer leaks its "--- END ---" marker into the book
- The screen no longer bleeds under the notch after closing Find
- Every native iOS popup replaced with an in-app popover (delete theme/chapter/font, rename)
- The chapter title tooltip shows on first open only

## Push 2.2 — Round 19 Fixes — 2026-11-28

Build: run #22 (GitHub Actions), commit `d7251b1a`.

Added:
- Every picture now has its own "Remove image" button in the edit popup — it asks before removing anything, and only deletes the stored picture when nothing else in the book uses it
- The scene-break picture picker now says what size to upload: it shows 160 wide on the page, so upload at least 320 wide for a crisp result

Changed:
- The "Manuscript" tab is now called "Text Editor"
- Editing a picture: the confirm button now says "Save edit" once you've changed something, and the X at the top of the popup is gone
- Cancelling a picture edit now warns you first, listing exactly which edits you'd lose, with Discard changes / Keep editing
- "Delete unused images" is gone — it could delete pictures the app couldn't see a use for, in one go with no undo; removing one picture at a time from where it sits is the safe replacement
- The line-spacing slider is gone; the − / + buttons and the typed box stay

Fixed:
- Fullscreen proofing: the page no longer sits shifted right — phone, tablet, and both print spreads should now be centred (needs confirming on your phone)
- Front-matter pages (title, copyright, dedication) now fill the whole page in fullscreen proofing instead of showing as a small box in a big black area (needs confirming on your phone)
- The exit button in fullscreen proofing no longer says "(ESC)"

## Push 2.1 — iPhone Test Fixes — 2026-11-28

Build: run #21 (GitHub Actions), commit `2c90fe41`.

Added:
- Tap a picture in a chapter to change it: position, description, and caption can now be edited after it is in
- Scene-break pictures can now be picked in Theme settings, with a choice between text and picture
- "Delete unused images" now shows you each picture before you confirm — thumbnail, file name, size, and when it was added
- The app now records picture, storage, and export activity in the diagnostic log, so the next bug report will actually say what happened

Changed:
- Fullscreen proofing now shows only Exit, Options, reading progress, and Previous/Next — device and view choices moved under the Options button
- The line-spacing slider was rebuilt for touch, with a bigger touch area — finger-dragging on a real phone still needs confirming
- A picture that is still loading now says "Loading image…" and one that can't be found says "Image missing", instead of both showing the same silent box

Fixed:
- Pictures in the Themes preview now show as pictures instead of showing as raw text
- Scene-break pictures now show in the Themes preview instead of always showing the text divider

## Push 2 — Binary Media Pipeline — 2026-11-26

Build: run #20 (GitHub Actions), commit `7a2cf00f`.

Added:
- Chapter illustrations: add pictures to any chapter with alt text, an optional caption, and left / center / right / full-width placement
- Scene-break ornaments: use a picture instead of a text divider between scenes
- "Delete unused images" in Project Setup: shows what would be removed and how much space it frees, then asks before deleting anything
- Pictures are now stored separately from the book's saved text, so big images no longer eat into the save limit
- Your existing cover is moved into the new storage automatically the first time you open the app
- The project ZIP backup now carries chapter images and the scene-break ornament
- Export warnings: the app now tells you when a picture is missing instead of quietly printing an empty box

Changed:
- Covers are no longer shrunk or re-saved — a cover keeps its full size and quality
- Pictures added to chapters are shrunk to 2048 pixels on the longest side before saving, keeping PNG when the picture has transparency and using JPEG otherwise, so books stay small enough for KDP
- Pictures added to chapters are rotated the right way up automatically
- Plain front and back matter pages in the print PDF keep their line-by-line layout; only pages that actually contain a picture use the chapter layout

Fixed:
- A picture on its own line with no blank line around it no longer vanishes from the exported book and the backup
- A picture's description can now contain a ] character without breaking the picture
- The Polish button no longer breaks captioned pictures
- A chapter that opens with a picture keeps its drop cap
- A tall picture with a long caption no longer runs into the bottom margin of the print PDF
- Pictures on front and back matter pages now print in the PDF, not just the e-book
- A damaged picture no longer stops the rest of a backup from restoring
- Removing a cover no longer deletes the picture file, so undo brings it back

## Push 1 — Multi-Part Hierarchy — 2026-11-25

Build: run #19 (GitHub Actions), commit `48033834`.

Added:
- Parts: group chapters into Part 1, Part 2 and beyond, each with its own title and subtitle
- Half-title page: an optional title-only page at the front of the book
- Table of contents controls: choose whether parts, chapters, front matter, back matter and subheadings appear
- Reading progress bar showing where you are in the book
- Part dividers in preview, EPUB and print, with roman numerals
- Chapter rows now show which part they belong to

Changed:
- Chapters now follow the book's reading order in the chapter list, so moving one across parts updates its group right away
- Long chapter titles in the print table of contents now wrap instead of running into the page numbers

Fixed:
- A part with no chapters no longer prints on top of the last chapter
- A chapter moved between parts no longer shows under the wrong part in different views
- A damaged save file now keeps a backup copy before it repairs itself, and repair backups can no longer overwrite each other
- A failed save now shows the emergency backup prompt instead of failing silently
- Editing a part title or subtitle no longer creates duplicate undo entries, and pressing Enter commits exactly once
- Two empty parts in a row now export cleanly with no extra blank pages
- Subheadings without a parent heading no longer break the table of contents
