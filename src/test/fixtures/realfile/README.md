# Real-file fixtures — provenance

Extracted 2026-12-08 from two real Scrivener 3 projects (see ~/workspace/qwen-work/round-27/extract-fixtures.py). Extracts keep the RTF header plus complete paragraphs only; no text was edited.

Sources:
- Workflow.scriv — Mac Scrivener 3.0.1 sample project from the Scrivomatic workflow (iandol/scrivomatic, Workflow.scriv.zip).
- Scrivener 3 - User Manual.scriv — Windows Scrivener 3.1.6, Literature & Latte's own manual project (scrivener_3-user_manual_source.zip).

Files:
- manual-footnote.rtf — Manual, Files/Data/02A07B61-C54A-4AC7-8798-1A63195A2709/content.rtf. Windows escaped-brace inline footnote `\{\\Scrv_fn=…\\end_Scrv_fn\}` (D2).
- manual-annotation.rtf — Manual, Files/Data/0E833BC3-8FF9-4F96-85D2-1AA7EB5616B6/content.rtf. Escaped annotation `\{\\Scrv_annot … \\text=…\\end_Scrv_annot\}` (D2).
- workflow-intro.rtf — Workflow, Files/Data/DBD78A59-27B1-4AEA-B5E0-4079E3DC5CC6/content.rtf. Epigraph paragraph ending `\\'97 Michael Shermer\\\n\\pard…` then body paragraph (D3).
- workflow-image.rtf — same document, paragraph with `{$SCRImageLink[w:200;h:289]=$PROJECT://DE915325-6B87-4F2B-B439-7FF72F739B0C.png}` (D4).
- workflow-image.png — Workflow, Files/Data/DE915325-6B87-4F2B-B439-7FF72F739B0C/content.png, verbatim (D4).
- manual-external-image.rtf — Manual, Files/Data/022CDC79-B78F-47D6-B71C-AB2A49493A5F/content.rtf. External `{$SCRImageLink[…]=/path/to/gfx/prefs-appearance_tab.jpg}` (D4).
- manual-sectiontypes.xml / workflow-sectiontypes.xml — verbatim `<SectionTypes>` blocks from each project's .scrivx (D1).
- workflow-code.rtf — Workflow, Files/Data/FB38BC79-5447-41DB-96CF-937B1A9195DC/content.rtf ("Data Recording"). Header + the Ruby Code block paragraphs (`<$Scr_Ps::1>`, Menlo-Italic/BoldItalic runs, `\<newline>` line breaks, blank lines) + the following body paragraph (Round 28 code blocks).
- workflow-styles.xml — Workflow, Files/styles.xml, verbatim (UUID-keyed style table).
- workflow-code.styles — same document's content.styles, verbatim (comma-separated UUID list: Maths Block, Ruby Code, InfoBox, WarningBox, Maths Inline).
