// @ts-nocheck -- imported DovePress code; type-clean under its original tsconfig, not the template strict flags.
import React, { useState } from 'react';
import { useAppState, useAppDispatch } from '../store';
import { buildEpub, buildPdf, downloadBlob, slugify } from '../export';
import type { ThemeSettings, ViewMode, DeviceMode } from '../types';

// ── Device dimensions ─────────────────────────────────────────────────────────

interface DeviceDimensions {
  width: number;
  height: number | 'auto';
  supportsSpreads: boolean;
}

const DEVICE_DIMS: Record<DeviceMode, DeviceDimensions> = {
  phone: { width: 390, height: 'auto', supportsSpreads: false },
  tablet: { width: 768, height: 'auto', supportsSpreads: true },
  kindle: { width: 600, height: 800, supportsSpreads: false },
  print: { width: 432, height: 648, supportsSpreads: true },
};

const DEVICE_LABELS: Record<DeviceMode, string> = {
  phone: 'Phone',
  tablet: 'Tablet',
  kindle: 'Kindle',
  print: 'Print page',
};

// ── Chapter content renderer ──────────────────────────────────────────────────

interface ChapterRendererProps {
  content: string;
  title: string;
  theme: ThemeSettings;
  viewMode: ViewMode;
}

function renderParagraphs(content: string, theme: ThemeSettings): React.ReactNode {
  const SCENE_BREAK_MARKER = /^(\*\*\*|---|\* \* \*|—|❧|✦|§)$/m;

  const lines = content.split(/\n\n+/);
  const nodes: React.ReactNode[] = [];
  let paraIndex = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;

    if (SCENE_BREAK_MARKER.test(line)) {
      nodes.push(
        <div
          key={`sb-${i}`}
          style={{
            textAlign: 'center',
            margin: '1.5em 0',
            letterSpacing: '0.3em',
            color: theme.textColor,
            opacity: 0.6,
          }}
        >
          {theme.sceneBreakOrnament || line}
        </div>,
      );
      continue;
    }

    const isFirst = paraIndex === 0;
    let className = '';
    if (isFirst && theme.dropCaps) className += ' drop-cap';
    if (isFirst && theme.firstLineSmallCaps) className += ' small-caps-first-line';

    const style: React.CSSProperties = theme.paragraphIndent
      ? { textIndent: isFirst ? '0' : '1.5em', marginBottom: '0' }
      : { textIndent: '0', marginBottom: '0.75em' };

    nodes.push(
      <p key={`p-${i}`} className={className.trim()} style={style}>
        {line}
      </p>,
    );
    paraIndex++;
  }

  return nodes;
}

function ChapterRenderer({ content, title, theme, viewMode: _viewMode }: ChapterRendererProps) {
  const headingStyle: React.CSSProperties = {
    fontFamily: theme.headingFont,
    fontSize: `${theme.headingFontSize}px`,
    textAlign: theme.chapterHeadingStyle === 'left' ? 'left' : 'center',
    fontStyle: theme.chapterHeadingStyle === 'ornate' ? 'italic' : 'normal',
    marginBottom: '1.5em',
    lineHeight: 1.2,
    color: theme.textColor,
  };

  return (
    <div>
      <h1 style={headingStyle}>{title}</h1>
      <div>{renderParagraphs(content, theme)}</div>
    </div>
  );
}

// ── Toast ─────────────────────────────────────────────────────────────────────

interface ToastProps {
  message: string;
  onDismiss: () => void;
}

function Toast({ message, onDismiss }: ToastProps) {
  return (
    <div className="fixed bottom-6 left-1/2 -translate-x-1/2 z-50 bg-gray-900 text-white text-sm px-5 py-3 rounded-xl shadow-lg flex items-center gap-3">
      <span>{message}</span>
      <button onClick={onDismiss} className="text-gray-400 hover:text-white">
        ✕
      </button>
    </div>
  );
}

// ── Main panel ────────────────────────────────────────────────────────────────

export default function PreviewPanel() {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const [toast, setToast] = useState<string | null>(null);

  const viewMode = state.viewMode;
  const deviceMode = state.deviceMode;
  const dims = DEVICE_DIMS[deviceMode];

  const activeTheme: ThemeSettings | undefined = state.themes.find(
    (t) => t.id === state.activeThemeId,
  );

  // Fall back to a sensible default so the preview never crashes
  const theme: ThemeSettings = activeTheme ?? {
    id: 'fallback',
    name: 'Default',
    bodyFont: 'Georgia, serif',
    bodyFontSize: 16,
    headingFont: 'Georgia, serif',
    headingFontSize: 24,
    lineSpacing: 1.6,
    paragraphIndent: true,
    dropCaps: false,
    sceneBreakOrnament: '***',
    chapterHeadingStyle: 'centered',
    runningHeader: false,
    runningFooter: false,
    pageNumbers: false,
    firstLineSmallCaps: false,
    textColor: '#1a1a1a',
    backgroundColor: '#ffffff',
    marginTop: 48,
    marginBottom: 48,
    marginLeft: 48,
    marginRight: 48,
  };

  const chapter = state.chapters[0];

  // Determine if we can show a spread
  const isSpreads = viewMode === 'spread' && dims.supportsSpreads;
  const previewWidth = isSpreads ? dims.width * 2 : dims.width;
  const previewHeight = dims.height;

  // ── Inline styles for the preview frame ────────────────────────────────────
  const frameStyle: React.CSSProperties = {
    width: `${previewWidth}px`,
    ...(previewHeight !== 'auto' ? { height: `${previewHeight}px` } : {}),
    backgroundColor: theme.backgroundColor,
    color: theme.textColor,
    fontFamily: theme.bodyFont,
    fontSize: `${theme.bodyFontSize}px`,
    lineHeight: theme.lineSpacing,
    paddingTop: `${theme.marginTop}px`,
    paddingBottom: `${theme.marginBottom}px`,
    paddingLeft: `${theme.marginLeft}px`,
    paddingRight: `${theme.marginRight}px`,
    overflowY: 'auto',
    boxSizing: 'border-box',
    position: 'relative',
    border: '1px solid #d1d5db',
    borderRadius: '4px',
    boxShadow: '0 4px 24px rgba(0,0,0,0.10)',
  };

  if (isSpreads) {
    frameStyle.display = 'grid';
    frameStyle.gridTemplateColumns = '1fr 1px 1fr';
  }

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }

  return (
    <div className="p-6 space-y-6">
      <h2 className="text-xl font-semibold text-gray-800">Preview</h2>

      {/* Controls row */}
      <div className="flex flex-wrap gap-6 items-center">
        {/* View toggle */}
        <div className="flex gap-1 p-1 bg-gray-100 rounded-lg">
          {(['spread', 'scroll'] as ViewMode[]).map((mode) => (
            <button
              key={mode}
              onClick={() => dispatch({ type: 'SET_VIEW_MODE', payload: { mode } })}
              className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                viewMode === mode
                  ? 'bg-white shadow text-indigo-700'
                  : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              {mode === 'spread' ? 'Book spread' : 'Single scroll'}
            </button>
          ))}
        </div>

        {/* Device selector */}
        <div className="flex gap-1 p-1 bg-gray-100 rounded-lg">
          {(Object.keys(DEVICE_LABELS) as DeviceMode[]).map((mode) => (
            <button
              key={mode}
              onClick={() => dispatch({ type: 'SET_DEVICE_MODE', payload: { mode } })}
              className={`px-3 py-1.5 rounded-md text-sm font-medium transition-colors ${
                deviceMode === mode
                  ? 'bg-white shadow text-indigo-700'
                  : 'text-gray-500 hover:text-gray-700'
              }`}
            >
              {DEVICE_LABELS[mode]}
            </button>
          ))}
        </div>
      </div>

      {/* Preview area — horizontally scrollable on small screens */}
      <div className="overflow-x-auto">
        <div
          style={{
            display: 'flex',
            justifyContent: 'center',
            minWidth: `${previewWidth + 32}px`,
          }}
        >
          <div style={frameStyle}>
            {/* Running header */}
            {theme.runningHeader && (
              <div
                style={{
                  position: 'absolute',
                  top: `${Math.max(theme.marginTop / 2, 12)}px`,
                  left: `${theme.marginLeft}px`,
                  right: `${theme.marginRight}px`,
                  textAlign: 'center',
                  fontSize: '0.7em',
                  letterSpacing: '0.08em',
                  textTransform: 'uppercase',
                  opacity: 0.5,
                  fontFamily: theme.headingFont,
                  pointerEvents: 'none',
                }}
              >
                {state.frontMatter.title || 'Untitled'}
              </div>
            )}

            {/* Chapter content */}
            {isSpreads ? (
              <>
                {/* Left page */}
                <div style={{ padding: '0 1em', overflowY: 'auto', height: '100%' }}>
                  {chapter ? (
                    <ChapterRenderer
                      content={chapter.content}
                      title={chapter.title}
                      theme={theme}
                      viewMode={viewMode}
                    />
                  ) : (
                    <p className="text-gray-400 italic text-sm">
                      No chapters yet. Import or write a manuscript first.
                    </p>
                  )}
                </div>
                {/* Gutter */}
                <div style={{ background: '#e5e7eb', width: '1px' }} />
                {/* Right page — empty for now */}
                <div style={{ padding: '0 1em', overflowY: 'auto', height: '100%' }}>
                  <p
                    style={{
                      color: theme.textColor,
                      opacity: 0.3,
                      fontFamily: theme.bodyFont,
                      fontSize: `${theme.bodyFontSize}px`,
                    }}
                  >
                    &nbsp;
                  </p>
                </div>
              </>
            ) : chapter ? (
              <ChapterRenderer
                content={chapter.content}
                title={chapter.title}
                theme={theme}
                viewMode={viewMode}
              />
            ) : (
              <p className="text-gray-400 italic text-sm">
                No chapters yet. Import or write a manuscript first.
              </p>
            )}

            {/* Running footer / page numbers */}
            {(theme.runningFooter || theme.pageNumbers) && (
              <div
                style={{
                  position: 'absolute',
                  bottom: `${Math.max(theme.marginBottom / 2, 12)}px`,
                  left: `${theme.marginLeft}px`,
                  right: `${theme.marginRight}px`,
                  display: 'flex',
                  justifyContent: theme.pageNumbers ? 'space-between' : 'center',
                  fontSize: '0.7em',
                  opacity: 0.5,
                  fontFamily: theme.bodyFont,
                  pointerEvents: 'none',
                }}
              >
                {theme.runningFooter && (
                  <span>{state.frontMatter.author || 'Author'}</span>
                )}
                {theme.pageNumbers && <span>1</span>}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Approximation note */}
      <p className="text-xs text-gray-400 italic text-center">
        Preview is approximate. Fonts, spacing, and layout may differ slightly in the exported
        EPUB or PDF.
      </p>

      {/* Export */}
      <div className="flex gap-3 justify-center">
        <button
          onClick={async () => {
            try {
              const blob = await buildEpub(state);
              downloadBlob(blob, slugify(state.frontMatter.title || 'book') + '.epub');
              showToast('EPUB exported.');
            } catch (e) {
              showToast('EPUB export failed: ' + (e as Error).message);
            }
          }}
          className="px-5 py-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium transition-colors"
        >
          Export EPUB
        </button>
        <button
          onClick={async () => {
            try {
              const result = await buildPdf(state, '6x9');
              downloadBlob(result.blob, slugify(state.frontMatter.title || 'book') + '.pdf');
              showToast('PDF exported — ' + result.pageCount + ' pages.');
            } catch (e) {
              showToast('PDF export failed: ' + (e as Error).message);
            }
          }}
          className="px-5 py-2.5 rounded-lg border border-indigo-300 text-indigo-700 hover:bg-indigo-50 text-sm font-medium transition-colors"
        >
          Export PDF
        </button>
      </div>
      <p className="text-xs text-gray-400 text-center">
        Full export options (page size, project backup, selling checklist) are on the Export tab.
      </p>

      {/* CSS for drop-cap and small-caps */}
      <style>{`
        .drop-cap::first-letter {
          font-size: 3.5em;
          float: left;
          line-height: 0.8;
          margin-right: 0.1em;
          margin-top: 0.05em;
          font-family: inherit;
        }
        .small-caps-first-line::first-line {
          font-variant: small-caps;
          letter-spacing: 0.08em;
        }
      `}</style>

      {/* Toast */}
      {toast && <Toast message={toast} onDismiss={() => setToast(null)} />}
    </div>
  );
}
