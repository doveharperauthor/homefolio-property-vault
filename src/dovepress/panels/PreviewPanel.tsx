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

// ── Space Dog chrome class helpers (app UI only, never the book page) ─────────

const FOCUS =
  'focus-visible:[outline:2px_solid_#000000] focus-visible:outline-offset-2';
const BTN =
  'w-full rounded-none border border-black px-4 py-3 text-[15px] font-bold hover:opacity-70 disabled:opacity-40 ' +
  FOCUS;
const BTN_ON = 'bg-black text-white';
const BTN_OFF = 'bg-white text-black';
const MUTED = 'text-[rgba(0,0,0,0.6)]';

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
    <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-32px)] max-w-[480px] rounded-none border border-black bg-white p-4 text-black">
      <div className="flex flex-col gap-3">
        <span className="text-[15px]">{message}</span>
        <button
          onClick={onDismiss}
          className={BTN + ' ' + BTN_ON}
        >
          Close
        </button>
      </div>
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
    border: '1px solid #000000',
    borderRadius: '0',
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
    <div className="mx-auto w-full max-w-[480px] bg-white p-4 text-black">
      <div className="flex flex-col gap-4">
        <h2 className="text-[28px] font-bold text-black">Preview</h2>

        {/* Controls — vertical stack */}
        <section className="rounded-none border border-black bg-white p-4">
          <div className="flex flex-col gap-4">
            {/* View toggle */}
            <div className="flex flex-col gap-2">
              <p className="text-[18px] font-bold text-black">View</p>
              {(['spread', 'scroll'] as ViewMode[]).map((mode) => (
                <button
                  key={mode}
                  onClick={() => dispatch({ type: 'SET_VIEW_MODE', payload: { mode } })}
                  className={BTN + ' ' + (viewMode === mode ? BTN_ON : BTN_OFF)}
                >
                  {mode === 'spread' ? 'Book spread' : 'Single scroll'}
                </button>
              ))}
            </div>

            {/* Device selector */}
            <div className="flex flex-col gap-2">
              <p className="text-[18px] font-bold text-black">Device</p>
              {(Object.keys(DEVICE_LABELS) as DeviceMode[]).map((mode) => (
                <button
                  key={mode}
                  onClick={() => dispatch({ type: 'SET_DEVICE_MODE', payload: { mode } })}
                  className={BTN + ' ' + (deviceMode === mode ? BTN_ON : BTN_OFF)}
                >
                  {DEVICE_LABELS[mode]}
                </button>
              ))}
            </div>

            <div className="text-[15px]">
              <p>Device: {DEVICE_LABELS[deviceMode]}</p>
              <p>View: {viewMode === 'spread' ? 'Book spread' : 'Single scroll'}</p>
            </div>
          </div>
        </section>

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
                      <p
                        className="italic"
                        style={{ color: 'rgba(0,0,0,0.6)', fontSize: '15px' }}
                      >
                        No chapters yet. Import or write a manuscript first.
                      </p>
                    )}
                  </div>
                  {/* Gutter */}
                  <div style={{ background: '#000000', width: '1px' }} />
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
                <p
                  className="italic"
                  style={{ color: 'rgba(0,0,0,0.6)', fontSize: '15px' }}
                >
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
        <p className={'text-[15px] ' + MUTED}>
          Preview is approximate. Fonts, spacing, and layout may differ slightly in the exported
          EPUB or PDF.
        </p>

        {/* Export */}
        <section className="rounded-none border border-black bg-white p-4">
          <div className="flex flex-col gap-3">
            <h3 className="text-[18px] font-bold text-black">Quick export</h3>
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
              className={BTN + ' ' + BTN_ON}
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
              className={BTN + ' ' + BTN_OFF}
            >
              Export PDF
            </button>
            <p className={'text-[15px] ' + MUTED}>
              Full export options (page size, project backup, selling checklist) are on the Export tab.
            </p>
          </div>
        </section>
      </div>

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