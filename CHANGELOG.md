# DovePress Changelog

Release notes for every DovePress build, in App Store style. Newest first.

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
