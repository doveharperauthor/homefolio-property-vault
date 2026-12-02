import React, { useState, useRef, useMemo } from 'react';
import { useAppState, useAppDispatch } from '../store';
import { buildEpub, buildPdf, downloadBlob, slugify } from '../export';
import type { ThemeSettings, ViewMode, DeviceMode, AppState, InlineImageToken, Chapter, HeadingImagePlacement } from '../types';
import { paginateSequence } from '../paginator';
import type { ProofPage } from '../paginator';
import InsertImageModal from '../components/InsertImageModal';
import { replaceChapterImageToken, removeChapterImageToken } from '../imageEdit';
import { readingSequence, effectiveFrontMatter } from '../frontMatter';
import type { ReadingItem } from '../frontMatter';
import { plainTitle } from '../chapterFormat';
import { InlineText } from '../components/InlineMarkdown';
import { parseContentBlocks } from '../narrativeBlocks';
import { VerseBlock, LetterBlock, ChatBlock, BlockquoteBlock } from '../components/NarrativeElements';
import { SubheadBlock, FlourishSceneBreak } from '../components/ThemeBlocks';
import { getFlourishSvg } from '../flourishes';
import { resolveHeadingImage } from '../themes';
import { ChapterImageFigure } from '../components/ChapterImageFigure';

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
  print55: { width: 396, height: 612, supportsSpreads: true },
};

const DEVICE_LABELS: Record<DeviceMode, string> = {
  phone: 'Phone',
  tablet: 'Tablet',
  kindle: 'Kindle',
  print: 'Print 6x9',
  print55: 'Print 5.5x8.5',
};

// ── Chapter content renderer ──────────────────────────────────────────────────

interface ChapterRendererProps {
  content: string;
  chapterId: string;
  title: string;
  theme: ThemeSettings;
  viewMode: ViewMode;
  epigraph?: string | undefined;
  subtitle?: string | undefined;
  onEditImage?: ((chapterId: string, index: number, token: InlineImageToken) => void) | undefined;
  headingImageId?: string | undefined;
  headingImagePlacement?: HeadingImagePlacement | undefined;
  blockRange?: { start: number; end: number } | undefined;
  showHeading?: boolean | undefined;
}

function renderParagraphs(content: string, theme: ThemeSettings, chapterId?: string, onEditImage?: (chapterId: string, index: number, token: InlineImageToken) => void, blockRange?: { start: number; end: number }): React.ReactNode {
  const allBlocks = parseContentBlocks(content);
  const blocks = blockRange ? allBlocks.slice(blockRange.start, blockRange.end) : allBlocks;
  const rangeStart = blockRange ? blockRange.start : 0;
  // First plain paragraph of the whole chapter (subhead-carrying blocks do not
  // count): drop-cap / small-caps apply only to it, never to the first block
  // rendered on a later page.
  const firstPlainParagraphIndex = allBlocks.findIndex(
    (b) => b.kind === 'paragraph' && !b.subhead,
  );
  const nodes: React.ReactNode[] = [];
  let paraIndex = 0;
  let imageIndex = 0;

  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i];
    if (!block) continue;
    const absoluteIndex = rangeStart + i;

    if (block.kind === 'image') {
      const imageToken = block.token;
      const imageOccurrence = imageIndex++;
      nodes.push(
        <ChapterImageFigure
          key={`img-${i}`}
          token={imageToken}
          onEdit={
            chapterId && onEditImage
              ? () => onEditImage(chapterId, imageOccurrence, imageToken)
              : undefined
          }
        />,
      );
      continue;
    }

    if (block.kind === 'scene-break') {
      if (theme.sceneBreakType === 'flourish' && getFlourishSvg(theme.sceneBreakFlourishId ?? '')) {
        nodes.push(
          <FlourishSceneBreak key={`sb-${i}`} id={theme.sceneBreakFlourishId ?? ''} color={theme.textColor} />,
        );
        continue;
      }
      if (theme.sceneBreakType === 'image' && theme.sceneBreakImageId) {
        nodes.push(
          <ChapterImageFigure
            key={`sb-${i}`}
            token={{ imageId: theme.sceneBreakImageId, altText: 'Scene break ornament', alignment: 'center' }}
            sceneBreak
          />,
        );
        continue;
      }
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
          {theme.sceneBreakOrnament || block.text}
        </div>,
      );
      continue;
    }

    if (block.kind === 'verse') {
      nodes.push(<VerseBlock key={`verse-${i}`} block={block} theme={theme} />);
      continue;
    }

    if (block.kind === 'letter') {
      nodes.push(<LetterBlock key={`letter-${i}`} block={block} theme={theme} />);
      continue;
    }

    if (block.kind === 'chat') {
      nodes.push(<ChatBlock key={`chat-${i}`} block={block} theme={theme} />);
      continue;
    }

    if (block.kind === 'blockquote') {
      nodes.push(<BlockquoteBlock key={`quote-${i}`} block={block} theme={theme} />);
      continue;
    }

    if (block.subhead) {
      nodes.push(<SubheadBlock key={`sh-${i}`} level={block.subhead.level} text={block.subhead.text} theme={theme} />);
      continue;
    }

    const isFirst = paraIndex === 0 && absoluteIndex === firstPlainParagraphIndex;
    let className = '';
    if (isFirst && theme.dropCaps) className += ' drop-cap';
    if (isFirst && theme.firstLineSmallCaps) className += ' small-caps-first-line';

    const style: React.CSSProperties = theme.paragraphIndent
      ? { textIndent: isFirst ? '0' : '1.5em', marginBottom: '0' }
      : { textIndent: '0', marginBottom: '0.75em' };
    if (theme.justifyText === false) style.textAlign = 'left';

    nodes.push(
      <p key={`p-${i}`} className={className.trim()} style={style}>
        <InlineText text={block.text} />
      </p>,
    );
    paraIndex++;
  }

  return nodes;
}

import { chapterHeadingLines, toRoman } from '../chapterFormat';

function ChapterRenderer({
  content,
  chapterId,
  title,
  theme,
  index,
  epigraph,
  subtitle,
  onEditImage,
  headingImageId,
  headingImagePlacement,
  blockRange,
  showHeading = true,
}: ChapterRendererProps & { index: number }) {
  const headingStyle: React.CSSProperties = {
    fontFamily: theme.headingFont,
    fontSize: `${theme.headingFontSize}px`,
    textAlign: theme.chapterHeadingStyle === 'left' ? 'left' : 'center',
    fontStyle: theme.chapterHeadingStyle === 'ornate' ? 'italic' : 'normal',
    marginBottom: '1.5em',
    lineHeight: 1.2,
    color: theme.textColor,
  };

  const headingLines = chapterHeadingLines(
    title || 'Chapter One',
    index + 1,
    theme.chapterNumberFormat ?? 'words-title',
  );
  const headingText =
    headingLines.length === 2
      ? (headingLines[1] ?? title)
      : (headingLines[0] ?? title);

  const banner = resolveHeadingImage({ headingImageId, headingImagePlacement }, theme);
  const bannerNode = banner ? (
    banner.width === 'full' ? (
      <div
        className="[&_img]:w-full [&_img]:max-h-[180px] [&_img]:object-cover"
        style={{ width: '100%', marginBottom: '1em' }}
      >
        <ChapterImageFigure token={{ imageId: banner.imageId, altText: '', alignment: 'center' }} />
      </div>
    ) : (
      <div style={{ maxWidth: 140, margin: '0 auto 1em' }}>
        <ChapterImageFigure token={{ imageId: banner.imageId, altText: '', alignment: 'center' }} />
      </div>
    )
  ) : null;

  return (
    <div>
      {showHeading && banner && banner.placement === 'above-number' ? bannerNode : null}
      {showHeading && headingLines.length === 2 && (
        <p
          style={{
            ...headingStyle,
            fontSize: `${theme.headingFontSize * 0.55}px`,
            letterSpacing: '0.15em',
            marginBottom: '0.5em',
          }}
        >
          {headingLines[0] ?? ''}
        </p>
      )}
      {showHeading && banner && banner.placement === 'between-number-and-title' ? bannerNode : null}
      {showHeading && (
        <h1 style={headingStyle}>
          <InlineText text={headingText} />
        </h1>
      )}
      {showHeading && banner && banner.placement === 'below-title' ? bannerNode : null}
      {showHeading && epigraph ? (
        <p
          style={{
            fontFamily: theme.bodyFont,
            color: theme.textColor,
            fontSize: `${Math.max(10, theme.bodyFontSize - 2)}px`,
            fontStyle: 'italic',
            textAlign: 'center',
            marginBottom: '1em',
            lineHeight: 1.5,
          }}
        >
          <InlineText text={epigraph} />
        </p>
      ) : null}
      {showHeading && subtitle ? (
        <p
          style={{
            fontFamily: theme.bodyFont,
            color: theme.textColor,
            fontSize: `${Math.max(10, theme.bodyFontSize - 2)}px`,
            fontStyle: 'italic',
            textAlign: 'center',
            marginBottom: '1.5em',
            lineHeight: 1.5,
          }}
        >
          <InlineText text={subtitle} />
        </p>
      ) : null}
      <div>{renderParagraphs(content, theme, chapterId, onEditImage, blockRange)}</div>
    </div>
  );
}

export function readingItemLabel(item: ReadingItem): string {
  if (item.kind === 'title') return 'Title page';
  if (item.kind === 'half-title') return 'Half-title page';
  if (item.kind === 'matter') return item.page.label;
  if (item.kind === 'part')
    return `Part ${item.part.number}: ${plainTitle(item.part.title.trim()) || 'Untitled'}`;
  return plainTitle(item.chapter.title);
}

export function renderSequenceItem(
  item: ReadingItem,
  theme: ThemeSettings,
  viewMode: ViewMode,
  state: AppState,
  pageHeightPx: number = Infinity,
  onEditImage?: (chapterId: string, index: number, token: InlineImageToken) => void,
  proofPage?: ProofPage,
): React.ReactNode {
  // Percentage padding/margins resolve against the container WIDTH, so all
  // vertical placement here is computed in pixels from the real page height.
  // Infinity (auto-height modes) falls back to 800px, matching the existing
  // fullscreen scale fallback.
  const pageH = Number.isFinite(pageHeightPx) ? pageHeightPx : 800;
  if (proofPage?.isBlank) {
    return <div style={{ minHeight: `${pageH}px` }} />;
  }
  if (item.kind === 'half-title') {
    return (
      <div style={{ textAlign: 'center', paddingTop: `${pageH * 0.35}px`, minHeight: `${pageH}px` }}>
        <h1
          style={{
            fontFamily: theme.headingFont,
            color: theme.textColor,
            fontSize: `${theme.bodyFontSize * 2}px`,
            fontWeight: 700,
            textTransform: 'uppercase',
            letterSpacing: '0.08em',
            lineHeight: 1.2,
          }}
        >
          {(effectiveFrontMatter(state).title || '').trim() || 'Untitled'}
        </h1>
      </div>
    );
  }

  if (item.kind === 'part') {
    const part = item.part;
    return (
      <div
        style={{
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          minHeight: `${pageH}px`,
          textAlign: 'center',
        }}
      >
        <p
          style={{
            fontFamily: 'monospace',
            color: theme.textColor,
            fontSize: `${Math.max(11, theme.bodyFontSize - 3)}px`,
            letterSpacing: '0.3em',
            textTransform: 'uppercase',
            marginBottom: '1em',
          }}
        >
          Part {toRoman(part.number)}
        </p>
        <h1
          style={{
            fontFamily: theme.headingFont,
            color: theme.textColor,
            fontSize: `${theme.headingFontSize}px`,
            fontWeight: 700,
            lineHeight: 1.2,
            marginBottom: part.subtitle ? '0.5em' : 0,
          }}
        >
          {part.title.trim() || 'Untitled'}
        </h1>
        {part.subtitle ? (
          <p
            style={{
              fontFamily: theme.bodyFont,
              color: theme.textColor,
              fontSize: `${theme.bodyFontSize}px`,
              fontStyle: 'italic',
              lineHeight: 1.5,
            }}
          >
            {part.subtitle}
          </p>
        ) : null}
      </div>
    );
  }

  if (item.kind === 'title') {
    return (
      <div style={{ textAlign: 'center', paddingTop: '4em', minHeight: `${pageH}px` }}>
        <h1
          style={{
            fontFamily: theme.headingFont,
            color: theme.textColor,
            fontSize: `${theme.bodyFontSize * 2}px`,
            fontWeight: 700,
            textAlign: 'center',
            marginBottom: '1em',
          }}
        >
          {state.frontMatter.title || 'Untitled'}
        </h1>
        <p
          style={{
            fontFamily: theme.bodyFont,
            color: theme.textColor,
            fontSize: `${theme.bodyFontSize * 1.1}px`,
            textAlign: 'center',
          }}
        >
          {state.frontMatter.author || 'Author'}
        </p>
      </div>
    );
  }

  if (item.kind === 'chapter') {
    const chapterIndex = [...state.chapters]
      .sort((a, b) => a.order - b.order)
      .findIndex((c) => c.id === item.chapter.id);
    return (
      <ChapterRenderer
        content={item.chapter.content}
        chapterId={item.chapter.id}
        title={item.chapter.title}
        theme={theme}
        viewMode={viewMode}
        index={chapterIndex < 0 ? 0 : chapterIndex}
        epigraph={item.chapter.epigraph}
        subtitle={item.chapter.subtitle}
        onEditImage={onEditImage}
        headingImageId={item.chapter.headingImageId}
        headingImagePlacement={item.chapter.headingImagePlacement}
        blockRange={
          proofPage && proofPage.kind === 'chapter'
            ? { start: proofPage.blockStart, end: proofPage.blockEnd }
            : undefined
        }
        showHeading={!proofPage || proofPage.kind !== 'chapter' || proofPage.blockStart === 0}
      />
    );
  }

  if (item.kind !== 'matter' || !item.page) return null;
  const page = item.page;

  if (page.kind === 'copyright') {
    return (
      <div
        style={{
          fontFamily: theme.bodyFont,
          color: theme.textColor,
          fontSize: `${Math.max(10, theme.bodyFontSize - 3)}px`,
          lineHeight: 1.5,
          minHeight: `${pageH}px`,
        }}
      >
        {renderParagraphs(page.value, theme)}
      </div>
    );
  }

  if (page.kind === 'dedication') {
    return (
      <div
        style={{
          textAlign: 'center',
          fontStyle: 'italic',
          paddingTop: '4em',
          fontFamily: theme.bodyFont,
          color: theme.textColor,
          minHeight: `${pageH}px`,
        }}
      >
        {renderParagraphs(page.value, theme)}
      </div>
    );
  }

  return (
    <div
      style={{
        fontFamily: theme.bodyFont,
        color: theme.textColor,
        minHeight: `${pageH}px`,
        display: 'flex',
        flexDirection: 'column',
      }}
    >
      <h1
        style={{
          fontFamily: theme.headingFont,
          color: theme.textColor,
          fontSize: `${theme.bodyFontSize * 1.8}px`,
          fontWeight: 700,
          textAlign: 'center',
          marginBottom: '1.5em',
        }}
      >
        {page.label}
      </h1>
      <div className="flex-1">{renderParagraphs(page.value, theme)}</div>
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
    <div className="fixed bottom-6 left-1/2 z-50 flex w-[calc(100%-32px)] max-w-[480px] -translate-x-1/2 flex-col gap-3 border border-black dark:border-white bg-black dark:bg-white p-4 text-white dark:text-black">
      <span className="text-[15px] font-bold">{message}</span>
      <button
        onClick={onDismiss}
        className="w-full border border-white dark:border-black bg-black dark:bg-white p-4 text-[15px] font-bold text-white dark:text-black hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white focus:outline-solid"
      >
        Close
      </button>
    </div>
  );
}

// ── Main panel ────────────────────────────────────────────────────────────────

export default function PreviewPanel({
  onPositionChange,
}: {
  onPositionChange?: (title: string, percent: number) => void;
}) {
  const state = useAppState();
  const dispatch = useAppDispatch();
  const [toast, setToast] = useState<string | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [proofOptionsOpen, setProofOptionsOpen] = useState(false);
  const proofOptionsButtonRef = useRef<HTMLButtonElement | null>(null);
  const proofOptionsSheetRef = useRef<HTMLDivElement | null>(null);
  const fullscreenReturnFocusRef = useRef<HTMLElement | null>(null);

  // The sheet never survives a fullscreen transition.
  React.useEffect(() => {
    setProofOptionsOpen(false);
  }, [fullscreen]);

  // Exiting fullscreen returns focus to whatever entered it.
  React.useEffect(() => {
    if (!fullscreen) return;
    fullscreenReturnFocusRef.current = document.activeElement as HTMLElement | null;
    return () => {
      fullscreenReturnFocusRef.current?.focus?.();
    };
  }, [fullscreen]);
  const [scale, setScale] = useState(1);

  const viewMode = state.viewMode;
  const deviceMode = state.deviceMode;
  // Persisted/restored states may carry an unknown device mode (older versions,
  // corrupt storage, bad backups); fall back to phone dims instead of crashing.
  const dims = DEVICE_DIMS[deviceMode] ?? DEVICE_DIMS.phone;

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
    gutterMargin: 0,
    rectoChapterStarts: false,
    includeVisualToc: true,
    chapterNumberFormat: 'words-title',
    headerStyle: 'mirrored',
    pageNumberPosition: 'outside',
  };

  const sequence = useMemo(() => readingSequence(state), [state]);
  const [proofIndex, setProofIndex] = useState(0);
  // Spread gate reads the viewport, not the trim width.
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window === 'undefined' ? 1024 : window.innerWidth,
  );
  React.useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  // True pagination: the flat proof-page list (paginator.ts). Content box is
  // the device page minus theme margins, minus a 24px reserve when a running
  // header/footer or page numbers are on. Auto-height devices paginate at an
  // 800px page basis, matching renderSequenceItem's existing fallback.
  const contentWidthPx =
    dims.width - theme.marginLeft - theme.marginRight - (theme.gutterMargin ?? 0);
  const pageHeightBasis = dims.height === 'auto' ? 800 : dims.height;
  const headerFooterReserve =
    theme.runningHeader || theme.runningFooter || theme.pageNumbers ? 24 : 0;
  const contentHeightPx = Math.max(
    100,
    pageHeightBasis - theme.marginTop - theme.marginBottom - headerFooterReserve,
  );
  const pages = useMemo(
    () => paginateSequence(sequence, theme, contentWidthPx, contentHeightPx),
    [sequence, theme, contentWidthPx, contentHeightPx],
  );
  const lastProofIndex = Math.max(pages.length - 1, 0);
  const safeProofIndex = Math.min(Math.max(proofIndex, 0), lastProofIndex);
  const currentPage = pages[safeProofIndex] ?? null;
  // Spread pairing: proof index i is page number i + 1. Verso (even page
  // number, odd index) sits left, recto (odd page number) right, so the
  // first spread is [empty | page 1]. Any index re-aligns here.
  const spreadLeftIndex = safeProofIndex % 2 === 1 ? safeProofIndex : safeProofIndex - 1;
  const leftPage = pages[spreadLeftIndex] ?? null;
  const nextPage = pages[spreadLeftIndex + 1] ?? null;
  const current = currentPage ? (sequence[currentPage.sequenceIndex] ?? null) : null;
  const leftItem = leftPage ? (sequence[leftPage.sequenceIndex] ?? null) : null;
  const nextItem = nextPage ? (sequence[nextPage.sequenceIndex] ?? null) : null;
  const progressPercent =
    pages.length <= 1
      ? 100
      : Math.min(
          100,
          Math.max(0, Math.round((safeProofIndex / lastProofIndex) * 100)),
        );
  // Spreads need a viewport >= 768px (tablet, landscape, desktop). Phones
  // (<640px) always get one page. A 432px 6x9 page still spreads on desktop.
  const isSpreads = viewMode === 'spread' && dims.supportsSpreads && viewportWidth >= 768;
  const displayPageNumber = isSpreads ? Math.max(spreadLeftIndex, 0) + 1 : safeProofIndex + 1;
  // Footer title follows the displayed page: the left page of a spread, the
  // single page otherwise.
  const currentPageTitle = (isSpreads ? (leftPage ?? currentPage) : currentPage)?.chapterTitle ?? 'No items';

  React.useEffect(() => {
    onPositionChange?.(currentPageTitle, progressPercent);
  }, [onPositionChange, currentPageTitle, progressPercent]);

  React.useEffect(() => {
    if (proofIndex > lastProofIndex) setProofIndex(lastProofIndex);
  }, [lastProofIndex, proofIndex]);

  const previewWidth = isSpreads ? dims.width * 2 : dims.width;
  const previewHeight = dims.height;
  const naturalH = previewHeight === 'auto' ? Infinity : previewHeight;

  // Escape exits fullscreen proofing, sheet first. Listener exists only while fullscreen.
  React.useEffect(() => {
    if (!fullscreen) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key !== 'Escape') return;
      if (proofOptionsOpen) {
        e.stopPropagation();
        setProofOptionsOpen(false);
        proofOptionsButtonRef.current?.focus();
        return;
      }
      setFullscreen(false);
      return;
    }
    function onKeyDownNav(e: KeyboardEvent) {
      if (proofOptionsOpen) return;
      const step = isSpreads ? 2 : 1;
      if (e.key === 'ArrowLeft') {
        setProofIndex((i) => Math.max(i - step, 0));
      } else if (e.key === 'ArrowRight') {
        setProofIndex((i) => Math.min(i + step, lastProofIndex));
      }
    }
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keydown', onKeyDownNav);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keydown', onKeyDownNav);
    };
  }, [fullscreen, proofOptionsOpen, isSpreads, lastProofIndex]);

  // On open, focus moves to the first device button; on close it returns to
  // the options button (the Escape path focuses it directly; this covers the
  // outside-tap and page-select paths).
  React.useEffect(() => {
    if (!proofOptionsOpen) return;
    const first = proofOptionsSheetRef.current?.querySelector<HTMLElement>('button:not([disabled]), select');
    first?.focus();
  }, [proofOptionsOpen]);

  React.useEffect(() => {
    if (!proofOptionsOpen) return;
    function onPointerDown(e: MouseEvent) {
      const target = e.target as Node;
      if (proofOptionsSheetRef.current?.contains(target)) return;
      if (proofOptionsButtonRef.current?.contains(target)) return;
      setProofOptionsOpen(false);
      proofOptionsButtonRef.current?.focus();
    }
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [proofOptionsOpen]);

  // Fit the proofing frame to the viewport (margins + footers never clipped).
  React.useEffect(() => {
    if (!fullscreen) return;
    function recompute() {
      const availW = window.innerWidth - 32;
      const availH = window.innerHeight - 140;
      const naturalW = previewWidth;
      const h = previewHeight === 'auto' ? Infinity : previewHeight;
      const next = Math.min(1, availW / naturalW, h === Infinity ? 1 : availH / h);
      setScale(Number.isFinite(next) && next > 0 ? next : 1);
    }
    recompute();
    window.addEventListener('resize', recompute);
    return () => window.removeEventListener('resize', recompute);
  }, [fullscreen, previewWidth, previewHeight]);

  // ── Inline styles for the preview frame ────────────────────────────────────
  // Fixed height = the trim height (800px basis for auto devices), overflow
  // hidden: a proof page never scrolls internally.
  const frameStyle: React.CSSProperties = {
    width: `${previewWidth}px`,
    height: `${pageHeightBasis}px`,
    backgroundColor: theme.backgroundColor,
    color: theme.textColor,
    fontFamily: theme.bodyFont,
    fontSize: `${theme.bodyFontSize}px`,
    lineHeight: theme.lineSpacing,
    paddingTop: `${theme.marginTop}px`,
    paddingBottom: `${theme.marginBottom}px`,
    paddingLeft: `${theme.marginLeft}px`,
    paddingRight: `${theme.marginRight}px`,
    overflow: 'hidden',
    boxSizing: 'border-box',
    position: 'relative',
    border: '2px solid #000000',
    borderRadius: 0,
  };

  if (isSpreads) {
    frameStyle.display = 'grid';
    frameStyle.gridTemplateColumns = '1fr 1px 1fr';
  }

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  }

  const [editTarget, setEditTarget] = useState<{ chapter: Chapter; index: number; token: InlineImageToken } | null>(null);

  const handleEditImage = (chapterId: string, index: number, token: InlineImageToken) => {
    const chapter = state.chapters.find((c) => c.id === chapterId);
    if (!chapter) return;
    setEditTarget({ chapter, index, token });
  };

  const handleRemoveImage = async (target: { chapter: Chapter; index: number; token: InlineImageToken }, oldImageId: string): Promise<boolean> => {
    const ok = await removeChapterImageToken({
      state,
      dispatch,
      chapterId: target.chapter.id,
      index: target.index,
      token: target.token,
      oldImageId,
    });
    if (!ok) {
      showToast('Could not remove that image — it may have changed. Try again.');
      return false;
    }
    setEditTarget(null);
    return true;
  };

  const handleReplaceImage = async (target: { chapter: Chapter; index: number; token: InlineImageToken }, newToken: string, oldImageId: string): Promise<boolean> => {
    const ok = await replaceChapterImageToken({
      state,
      dispatch,
      chapterId: target.chapter.id,
      index: target.index,
      token: target.token,
      newToken,
      oldImageId,
    });
    if (!ok) {
      showToast('Could not replace that image — it may have changed. Try again.');
      return false;
    }
    setEditTarget(null);
    return true;
  };

  const toggleBase =
    'w-full border border-black dark:border-white px-3 py-2 text-left text-xs font-bold hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white focus:outline-solid';

  const barToggleBase =
    'border border-white px-3 py-2 text-left text-xs font-bold hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-white focus:outline-solid';

  function toggleClass(base: string, active: boolean): string {
    return `${base} ${
      active
        ? 'bg-black dark:bg-white text-white dark:text-black'
        : 'bg-white dark:bg-black text-black dark:text-white'
    }`;
  }

  function renderViewButtons(base: string): React.ReactNode {
    return (['spread', 'scroll'] as ViewMode[]).map((mode) => (
      <button
        key={mode}
        onClick={() => dispatch({ type: 'SET_VIEW_MODE', payload: { mode } })}
        className={toggleClass(base, viewMode === mode)}
      >
        {mode === 'spread' ? 'Book spread' : 'Single scroll'}
      </button>
    ));
  }

  function renderDeviceButtons(base: string): React.ReactNode {
    return (Object.keys(DEVICE_LABELS) as DeviceMode[]).map((mode) => (
      <button
        key={mode}
        onClick={() => dispatch({ type: 'SET_DEVICE_MODE', payload: { mode } })}
        className={toggleClass(base, deviceMode === mode)}
      >
        {DEVICE_LABELS[mode]}
      </button>
    ));
  }

  function renderPageJump(onJump?: () => void): React.ReactNode {
    return (
      <select
        value={currentPage ? currentPage.sequenceIndex : 0}
        onChange={(e) => {
          const chosenSeqIndex = Number(e.target.value);
          const target = pages.findIndex((p) => p.sequenceIndex === chosenSeqIndex && !p.isBlank);
          if (target >= 0) setProofIndex(target);
          onJump?.();
        }}
        className="bg-white dark:bg-black text-black dark:text-white font-bold text-[16px] border border-black dark:border-white"
        style={{ borderRadius: 0, padding: '16px' }}
      >
        {sequence.map((item, i) => (
          <option key={i} value={i}>
            {readingItemLabel(item)}
          </option>
        ))}
      </select>
    );
  }

  function renderPageNav(variant: 'panel' | 'bar' = 'panel'): React.ReactNode {
    const step = isSpreads ? 2 : 1;
    const atEnd = isSpreads ? spreadLeftIndex + 1 >= lastProofIndex : safeProofIndex >= lastProofIndex;
    const navClass =
      variant === 'bar'
        ? 'border border-white bg-black text-white dark:bg-[#111111] font-bold text-[14px] disabled:opacity-40'
        : 'bg-black dark:bg-white text-white dark:text-black font-bold text-[14px] border border-black dark:border-white disabled:opacity-40';
    return (
      <>
        <button
          type="button"
          onClick={() => setProofIndex(Math.max(safeProofIndex - step, 0))}
          disabled={safeProofIndex <= 0}
          className={navClass}
          style={{ borderRadius: 0, padding: '16px' }}
        >
          {variant === 'bar' ? '‹ Previous' : 'Previous'}
        </button>
        <button
          type="button"
          onClick={() => setProofIndex(Math.min(safeProofIndex + step, lastProofIndex))}
          disabled={atEnd}
          className={navClass}
          style={{ borderRadius: 0, padding: '16px' }}
        >
          {variant === 'bar' ? 'Next ›' : 'Next'}
        </button>
      </>
    );
  }

  function renderPageControls(): React.ReactNode {
    return (
      <>
        {renderPageJump()}
        {renderPageNav()}
      </>
    );
  }

  function onProofOptionsKeyDown(e: React.KeyboardEvent<HTMLDivElement>): void {
    if (e.key === 'Escape') {
      e.stopPropagation();
      setProofOptionsOpen(false);
      proofOptionsButtonRef.current?.focus();
      return;
    }
    if (e.key !== 'Tab') return;
    const sheet = proofOptionsSheetRef.current;
    if (!sheet) return;
    const focusables = Array.from(
      sheet.querySelectorAll<HTMLElement>('button:not([disabled]), select'),
    );
    if (focusables.length === 0) return;
    const first = focusables[0]!;
    const last = focusables[focusables.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  }

  // Single source of truth for the proofing frame — used by the normal panel
  // and by the fullscreen overlay so both render identical content.
  function renderFrame(): React.ReactNode {
    return (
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
            <div style={{ padding: '0 1em', overflow: 'hidden', height: '100%' }}>
              {leftItem && leftPage ? (
                renderSequenceItem(leftItem, theme, viewMode, state, contentHeightPx, handleEditImage, leftPage)
              ) : pages.length > 0 ? null : (
                <p className="text-[15px] text-[rgba(0,0,0,0.6)]">
                  No chapters yet. Import or write a manuscript first.
                </p>
              )}
            </div>
            {/* Gutter */}
            <div style={{ background: '#000000', width: '1px' }} />
            {/* Right page — empty for now */}
            <div style={{ padding: '0 1em', overflow: 'hidden', height: '100%' }}>
              {nextItem ? (
                renderSequenceItem(nextItem, theme, viewMode, state, contentHeightPx, handleEditImage, nextPage ?? undefined)
              ) : (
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
              )}
            </div>
          </>
        ) : current ? (
          renderSequenceItem(current, theme, viewMode, state, contentHeightPx, handleEditImage, currentPage ?? undefined)
        ) : (
          <p className="text-[15px] text-[rgba(0,0,0,0.6)]">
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
            {theme.pageNumbers && <span>{displayPageNumber}</span>}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="mx-auto flex max-w-[480px] min-h-full flex-col gap-4 p-4 pb-28 text-[15px] text-black dark:text-white">
      <h2 className="text-[28px] font-bold">Preview</h2>

      <button
        type="button"
        onClick={() => setFullscreen(true)}
        className="w-full border border-black dark:border-white bg-black dark:bg-white p-4 text-[15px] font-bold text-white dark:text-black hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white focus:outline-solid"
      >
        [⛶ FULLSCREEN PROOFING]
      </button>

      {/* View mode */}
      <section className="flex flex-col gap-3 border border-black dark:border-white bg-white dark:bg-black p-4">
        <h3 className="text-[18px] font-bold">View</h3>
        <div className="grid grid-cols-2 gap-2">{renderViewButtons(toggleBase)}</div>
      </section>

      {/* Device selector */}
      <section className="flex flex-col gap-3 border border-black dark:border-white bg-white dark:bg-black p-4">
        <h3 className="text-[18px] font-bold">Device</h3>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
          {renderDeviceButtons(toggleBase)}
        </div>
        <div className="flex flex-col gap-1">
          <p>Width: {previewWidth}px</p>
          <p>Height: {previewHeight === 'auto' ? 'auto' : previewHeight + 'px'}</p>
        </div>
      </section>

      {/* Preview area — horizontally scrollable on small screens */}
      <section className="sticky top-0 z-10 flex flex-col gap-3 border border-black dark:border-white bg-white dark:bg-black p-4 text-black dark:text-white">
        <h3 className="text-[18px] font-bold">Page</h3>
        <div className="flex flex-wrap items-center gap-2 mb-2">{renderPageControls()}</div>
        <div className="w-full overflow-x-auto pb-4">
          <div
            style={{
              display: 'flex',
              justifyContent: 'center',
              minWidth: `${previewWidth + 32}px`,
            }}
          >
            {renderFrame()}
          </div>
        </div>
        <div className="flex flex-col gap-1 border-t border-black dark:border-white pt-3">
          <p className="text-[12px] font-mono text-black dark:text-white">
            Page {displayPageNumber} of {pages.length} · {currentPageTitle} · {progressPercent}% PROOFED
          </p>
          <div className="h-[2px] w-full bg-black/20 dark:bg-white/20">
            <div className="h-[2px] bg-black dark:bg-white" style={{ width: `${progressPercent}%` }} />
          </div>
        </div>

        {/* Approximation note */}
        <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
          Preview is approximate. Fonts, spacing, and layout may differ slightly in the exported
          EPUB or PDF.
        </p>
      </section>

      {/* Export */}
      <section className="flex flex-col gap-3 border border-black dark:border-white bg-white dark:bg-black p-4">
        <h3 className="text-[18px] font-bold">Export</h3>
        <button
          onClick={async () => {
            try {
              const blob = await buildEpub(state);
              await downloadBlob(blob, slugify(state.frontMatter.title || 'book') + '.epub');
              showToast('EPUB exported.');
            } catch (e) {
              showToast('EPUB export failed: ' + (e as Error).message);
            }
          }}
          className="w-full border border-black dark:border-white bg-black dark:bg-white p-4 text-[15px] font-bold text-white dark:text-black hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white focus:outline-solid"
        >
          Export EPUB
        </button>
        <button
          onClick={async () => {
            try {
              const result = await buildPdf(state, '6x9');
              await downloadBlob(result.blob, slugify(state.frontMatter.title || 'book') + '.pdf');
              showToast('PDF exported — ' + result.pageCount + ' pages.');
            } catch (e) {
              showToast('PDF export failed: ' + (e as Error).message);
            }
          }}
          className="w-full border border-black dark:border-white bg-white dark:bg-black p-4 text-[15px] font-bold text-black dark:text-white hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-black dark:focus:outline-white focus:outline-solid"
        >
          Export PDF
        </button>
        <p className="text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
          Full export options (page size, project backup, selling checklist) are on the Export tab.
        </p>
      </section>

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

      {/* Fullscreen proofing overlay — only mounted while fullscreen */}
      {fullscreen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Fullscreen proofing"
          className="fixed inset-0 z-[9999] bg-black dark:bg-[#111111] flex flex-col safe-bottom"
        >
          <div className="safe-top flex flex-wrap items-center gap-2 border-b border-white bg-black dark:bg-[#111111] p-2 text-white">
            <button
              type="button"
              aria-label="Exit fullscreen"
              onClick={() => setFullscreen(false)}
              className="min-h-[44px] border border-white bg-white dark:bg-black p-2 text-[13px] font-bold text-black dark:text-white hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-white focus:outline-solid active:opacity-60"
            >
              [✕ EXIT FULLSCREEN]
            </button>
            <button
              ref={proofOptionsButtonRef}
              type="button"
              aria-label="Proofing options"
              aria-expanded={proofOptionsOpen}
              aria-controls="proof-options-panel"
              onClick={() => setProofOptionsOpen((v) => !v)}
              className="border border-white px-3 py-2 text-[13px] font-bold text-white hover:opacity-70 focus:outline-2 focus:outline-offset-2 focus:outline-white focus:outline-solid"
            >
              Options
            </button>
            <div className="flex min-w-[160px] flex-1 flex-col gap-1 px-2">
              <p className="text-[12px] font-mono text-white">
                Page {displayPageNumber} of {pages.length} · {currentPageTitle} · {progressPercent}% PROOFED
              </p>
              <div className="h-[2px] w-full bg-white/20">
                <div className="h-[2px] bg-white" style={{ width: `${progressPercent}%` }} />
              </div>
            </div>
          </div>
          {proofOptionsOpen && (
            <div
              ref={proofOptionsSheetRef}
              role="dialog"
              aria-label="Proofing options"
              id="proof-options-panel"
              onKeyDown={onProofOptionsKeyDown}
              className="absolute right-2 top-14 z-20 w-[280px] border border-white bg-black p-3 text-white flex flex-col gap-2"
            >
              <div className="flex flex-wrap items-center gap-2">
                {renderDeviceButtons(barToggleBase)}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {renderViewButtons(barToggleBase)}
              </div>
              <div className="border-t border-white/30" />
              <div className="flex flex-wrap items-center gap-2">
                {renderPageJump(() => {
                  setProofOptionsOpen(false);
                  proofOptionsButtonRef.current?.focus();
                })}
              </div>
            </div>
          )}
          <div className="flex-1 min-h-0 overflow-auto">
            <div className="flex justify-center p-4">
              <div
                style={{
                  width: `${previewWidth * scale}px`,
                  height: `${(naturalH === Infinity ? 800 : naturalH) * scale}px`,
                }}
              >
                <div
                  data-testid="fullscreen-frame-scale"
                  style={{
                    transform: `scale(${scale})`,
                    transformOrigin: 'top left',
                    width: `${previewWidth}px`,
                    height: naturalH === Infinity ? 'auto' : `${naturalH}px`,
                  }}
                >
                  {renderFrame()}
                </div>
              </div>
            </div>
          </div>
          <div
            data-testid="fullscreen-page-nav"
            className="grid grid-cols-2 gap-2 border-t border-white bg-black dark:bg-[#111111] p-2"
          >
            {renderPageNav('bar')}
          </div>
        </div>
      )}

      {editTarget !== null && (
        <InsertImageModal
          chapterTitle={editTarget.chapter.title}
          onClose={() => setEditTarget(null)}
          onInsert={() => {}}
          existing={{ token: editTarget.token, index: editTarget.index }}
          onReplace={(newToken, oldImageId) => handleReplaceImage(editTarget, newToken, oldImageId)}
          onRemove={(oldImageId) => handleRemoveImage(editTarget, oldImageId)}
        />
      )}

      {/* Toast */}
      {toast && <Toast message={toast} onDismiss={() => setToast(null)} />}
    </div>
  );
}