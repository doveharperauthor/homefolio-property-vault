# DovePress Changelog

Release notes for every DovePress build, in App Store style. Newest first.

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
