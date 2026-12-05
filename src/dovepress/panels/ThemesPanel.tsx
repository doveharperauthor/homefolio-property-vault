import React, { useState, useEffect, useRef } from 'react';
import { hapticSelection, hapticTap } from '../haptics';
import { FontManager } from '../components/FontManager';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Pencil, Trash2 } from 'lucide-react';
import { DesignPreview } from '../components/DesignPreview';
import { useAppState, useAppDispatch } from '../store';
import { DEFAULT_THEMES, PRESET_GROUPS } from '../themes';
import { FLOURISH_CATALOG, getFlourishSvg } from '../flourishes';
import { FlourishSceneBreak } from '../components/ThemeBlocks';
import { ThemeSettings, ThemeId, type AppState } from '../types';
import { FontPicker } from '../components/FontPicker';
import { ConfirmPopover, PromptPopover } from '../components/ConfirmPopover';
import { ChapterImageFigure } from '../components/ChapterImageFigure';
import { uploadImageFile } from '../imageUpload';
import { deleteImageRecord } from '../imageStorage';
import { collectReferencedImageIds } from '../imageReferences';
import { logger } from '../logger';
import { toAppError } from '../errors';

// ---------------------------------------------------------------------------
// Theme preview card
// ---------------------------------------------------------------------------


// ---------------------------------------------------------------------------
// Micro preview — the exact visual effect of one setting, in the active theme
// ---------------------------------------------------------------------------

function MicroPreview({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div
      aria-label={`${label} preview`}
      className="rounded-none border border-black dark:border-white bg-white dark:bg-black p-3"
    >
      {children}
    </div>
  );
}

/** Digits + a single decimal point only. Everything else never reaches the field. */
function sanitizeSpacingText(raw: string): string {
  const stripped = raw.replace(/[^0-9.]/g, '');
  const firstDot = stripped.indexOf('.');
  if (firstDot === -1) return stripped;
  return (
    stripped.slice(0, firstDot + 1) + stripped.slice(firstDot + 1).replace(/\./g, '')
  );
}

const LOREM_SAMPLE =
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit. Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua. Ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.';

const LOREM_PARAGRAPHS: string[] = [
  'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.',
  'Lorem ipsum ut enim ad minim veniam, quis nostrud exercitation ullamco laboris nisi ut aliquip ex ea commodo consequat.',
  'Lorem ipsum duis aute irure dolor in reprehenderit in voluptate velit esse cillum dolore eu fugiat nulla pariatur.',
  'Lorem ipsum excepteur sint occaecat cupidatat non proident, sunt in culpa qui officia deserunt mollit anim id est laborum.',
  'Lorem ipsum sed ut perspiciatis unde omnis iste natus error sit voluptatem accusantium doloremque laudantium totam rem.',
  'Lorem ipsum nemo enim ipsam voluptatem quia voluptas sit aspernatur aut odit aut fugit, sed quia consequuntur magni dolores.',
  'Lorem ipsum neque porro quisquam est, qui dolorem ipsum quia dolor sit amet, consectetur, adipisci velit, sed quia non numquam.',
  'Lorem ipsum ut enim ad minima veniam, quis nostrum exercitationem ullam corporis suscipit laboriosam, nisi ut aliquid ex ea commodi.',
];

// ---------------------------------------------------------------------------
// Toggle switch
// ---------------------------------------------------------------------------

function Toggle({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  label: string;
}) {
  return (
    <label className="flex cursor-pointer items-center justify-between gap-4">
      <span className="text-[14px] font-bold text-black dark:text-white">{label}</span>
      <Switch
        aria-label={label}
        checked={checked}
        onCheckedChange={onChange}
        className="shrink-0 rounded-none border border-black dark:border-white bg-white dark:bg-black shadow-none transition-none data-[state=checked]:bg-black data-[state=unchecked]:bg-white dark:data-[state=checked]:bg-white dark:data-[state=unchecked]:bg-black hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2 disabled:opacity-40 [&>span]:rounded-none [&>span]:shadow-none [&>span]:transition-none [&>span]:bg-black dark:[&>span]:bg-white [&>span][data-state=checked]:bg-white dark:[&>span][data-state=checked]:bg-black [&_[data-slot=switch-thumb]]:rounded-none [&_[data-slot=switch-thumb]]:bg-black dark:[&_[data-slot=switch-thumb]]:bg-white [&_[data-slot=switch-thumb]][data-state=checked]:bg-white dark:[&_[data-slot=switch-thumb]][data-state=checked]:bg-black"
      />
    </label>
  );
}

// ---------------------------------------------------------------------------
// Row wrapper
// ---------------------------------------------------------------------------

function Row({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2">
      <label className="text-[14px] font-bold text-black dark:text-white">{label}</label>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// ThemesPanel
// ---------------------------------------------------------------------------

export default function ThemesPanel() {
  const state = useAppState();
  const dispatch = useAppDispatch();

  const activeTheme =
    state.themes.find((t) => t.id === state.activeThemeId) ??
    state.themes.find((t) => t.id === 'modern-minimal') ??
    state.themes[0] ??
    DEFAULT_THEMES.find((t) => t.id === 'modern-minimal') ??
    DEFAULT_THEMES[0];

  const [expanded, setExpanded] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [savingName, setSavingName] = useState(false);
  // Fix G (Round 25): in-app rename/delete popovers replace window.prompt/window.confirm.
  const [renamingTheme, setRenamingTheme] = useState(false);
  const [deletingTheme, setDeletingTheme] = useState(false);
  const [customName, setCustomName] = useState('');
  const [spacingText, setSpacingText] = useState(() =>
    (activeTheme?.lineSpacing ?? 1.6).toFixed(2),
  );
  const [showFullPage, setShowFullPage] = useState(false);
  const sceneBreakFileRef = useRef<HTMLInputElement | null>(null);
  const [sceneBreakBusy, setSceneBreakBusy] = useState(false);
  const [sceneBreakError, setSceneBreakError] = useState<string | null>(null);
  // Picker UI state only: 'image' here means "show the image picker", NOT a
  // committed theme change. sceneBreakType is committed only after a file
  // saves successfully (Opus item 3 step 2).
  const [sceneBreakPickerMode, setSceneBreakPickerMode] = useState<'text' | 'flourish' | 'image' | null>(null);
  // Reset the picker whenever the active theme changes.
  useEffect(() => {
    setSceneBreakPickerMode(null);
  }, [activeTheme?.id]);
  const sceneBreakMode: 'text' | 'flourish' | 'image' =
    sceneBreakPickerMode ??
    (activeTheme?.sceneBreakType === 'image' && activeTheme?.sceneBreakImageId
      ? 'image'
      : activeTheme?.sceneBreakType === 'flourish' && getFlourishSvg(activeTheme?.sceneBreakFlourishId ?? '') !== null
      ? 'flourish'
      : 'text');
  const spacingFocusedRef = useRef(false);

  const lineSpacingValue = activeTheme?.lineSpacing ?? 1.6;
  useEffect(() => {
    if (!spacingFocusedRef.current) setSpacingText(lineSpacingValue.toFixed(2));
  }, [lineSpacingValue]);

  if (!activeTheme) return null;

  const isCustomActive = !DEFAULT_THEMES.some((t) => t.id === activeTheme.id);

  // The preset version of the active theme (or the first if custom)
  const presetTheme =
    DEFAULT_THEMES.find((t) => t.id === activeTheme.id) ??
    DEFAULT_THEMES.find((t) => t.id === 'modern-minimal');

  function update(partial: Partial<ThemeSettings>) {
    if (!activeTheme) return;
    // Presets are locked to their predefined settings.
    if (!isCustomActive) return;
    dispatch({ type: 'UPDATE_THEME', payload: { ...activeTheme, ...partial } });
  }

  async function deleteSceneBreakImageIfUnreferenced(stateAfter: AppState, imageId: string): Promise<void> {
    try {
      if (!collectReferencedImageIds(stateAfter).has(imageId)) {
        await deleteImageRecord(imageId);
      }
    } catch (err) {
      logger.warn('STORAGE', 'Failed to delete replaced scene-break image record', {
        id: imageId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const handleSceneBreakFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeTheme) return;
    setSceneBreakBusy(true);
    setSceneBreakError(null);
    try {
      const { imageId } = await uploadImageFile(file);
      const oldId = activeTheme.sceneBreakImageId;
      const updatedTheme: ThemeSettings = { ...activeTheme, sceneBreakType: 'image', sceneBreakImageId: imageId };
      update({ sceneBreakType: 'image', sceneBreakImageId: imageId });
      logger.info('MEDIA', 'Scene break image set', { imageId });
      setSceneBreakPickerMode('image');
      if (oldId && oldId !== imageId) {
        const stateAfter: AppState = { ...state, themes: state.themes.map((t) => (t.id === activeTheme.id ? updatedTheme : t)) };
        await deleteSceneBreakImageIfUnreferenced(stateAfter, oldId);
      }
    } catch (err) {
      setSceneBreakError(toAppError(err, 'MEDIA').message);
    } finally {
      setSceneBreakBusy(false);
    }
  };

  const handleSceneBreakModeText = () => {
    if (!activeTheme) return;
    setSceneBreakPickerMode('text');
    if (activeTheme.sceneBreakType !== 'image' && !activeTheme.sceneBreakImageId) return;
    const oldId = activeTheme.sceneBreakImageId;
    const updatedTheme: ThemeSettings = { ...activeTheme, sceneBreakType: 'text', sceneBreakImageId: undefined };
    update({ sceneBreakType: 'text', sceneBreakImageId: undefined });
    if (oldId) {
      const stateAfter: AppState = { ...state, themes: state.themes.map((t) => (t.id === activeTheme.id ? updatedTheme : t)) };
      void deleteSceneBreakImageIfUnreferenced(stateAfter, oldId);
    }
  };

  const headingImageFileRef = useRef<HTMLInputElement | null>(null);
  const [headingImageBusy, setHeadingImageBusy] = useState(false);
  const [headingImageError, setHeadingImageError] = useState<string | null>(null);

  async function deleteHeadingImageIfUnreferenced(stateAfter: AppState, imageId: string): Promise<void> {
    try {
      if (!collectReferencedImageIds(stateAfter).has(imageId)) {
        await deleteImageRecord(imageId);
      }
    } catch (err) {
      logger.warn('STORAGE', 'Failed to delete replaced heading image record', {
        id: imageId,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  const handleHeadingImageFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !activeTheme) return;
    setHeadingImageBusy(true);
    setHeadingImageError(null);
    try {
      const { imageId } = await uploadImageFile(file);
      const oldId = activeTheme.chapterHeadingImageId;
      const updatedTheme: ThemeSettings = { ...activeTheme, chapterHeadingImageId: imageId };
      update({ chapterHeadingImageId: imageId });
      logger.info('MEDIA', 'Heading image set', { imageId });
      if (oldId && oldId !== imageId) {
        const stateAfter: AppState = { ...state, themes: state.themes.map((t) => (t.id === activeTheme.id ? updatedTheme : t)) };
        await deleteHeadingImageIfUnreferenced(stateAfter, oldId);
      }
    } catch (err) {
      setHeadingImageError(toAppError(err, 'MEDIA').message);
    } finally {
      setHeadingImageBusy(false);
    }
  };

  function handleRemoveHeadingImage() {
    if (!activeTheme) return;
    const oldId = activeTheme.chapterHeadingImageId;
    const updatedTheme: ThemeSettings = { ...activeTheme, chapterHeadingImageId: undefined };
    update({ chapterHeadingImageId: undefined });
    if (oldId) {
      const stateAfter: AppState = { ...state, themes: state.themes.map((t) => (t.id === activeTheme.id ? updatedTheme : t)) };
      void deleteHeadingImageIfUnreferenced(stateAfter, oldId);
    }
  }

  const [gutterText, setGutterText] = useState(() =>
    String(activeTheme?.gutterMargin ?? 0),
  );

  // Re-sync the text field when the active theme or its stored gutter changes,
  // so blur never commits a stale value onto a different theme.
  const gutterSource = `${activeTheme?.id ?? ''}:${activeTheme?.gutterMargin ?? 0}`;
  const [gutterSeen, setGutterSeen] = useState(gutterSource);
  if (gutterSeen !== gutterSource) {
    setGutterSeen(gutterSource);
    setGutterText(String(activeTheme?.gutterMargin ?? 0));
  }

  function sanitizeGutterText(raw: string): string {
    return raw.replace(/[^0-9]/g, '');
  }

  function clampGutter(v: number) {
    return Math.min(54, Math.max(0, Math.round(v)));
  }

  function commitGutter(text: string) {
    if (!activeTheme) return;
    const parsed = parseInt(text, 10);
    if (text.trim() === '' || Number.isNaN(parsed)) {
      setGutterText(String(activeTheme.gutterMargin ?? 0));
      return;
    }
    const clamped = clampGutter(parsed);
    setGutterText(String(clamped));
    update({ gutterMargin: clamped });
  }

  function stepGutter(delta: number) {
    if (!activeTheme) return;
    const next = clampGutter((activeTheme.gutterMargin ?? 0) + delta);
    setGutterText(String(next));
    update({ gutterMargin: next });
  }

  function clampSpacing(v: number) {
    return Math.min(2.5, Math.max(1.0, v));
  }

  function commitSpacing(text: string) {
    if (!activeTheme) return;
    const parsed = parseFloat(text);
    if (text.trim() === '' || Number.isNaN(parsed)) {
      setSpacingText(activeTheme.lineSpacing.toFixed(2));
      return;
    }
    const clamped = clampSpacing(parsed);
    setSpacingText(clamped.toFixed(2));
    update({ lineSpacing: clamped });
  }

  function stepSpacing(delta: number) {
    if (!activeTheme) return;
    // Math.round is mandatory: bare float addition drifts (1.7 + 0.1).
    const next = clampSpacing(Math.round((activeTheme.lineSpacing + delta) * 10) / 10);
    setSpacingText(next.toFixed(2));
    update({ lineSpacing: next });
  }

  function handleSelectCustom() {
    if (!activeTheme) return;
    if (isCustomActive) {
      setExpanded(true);
      return;
    }
    const newTheme: ThemeSettings = {
      ...activeTheme,
      id: `custom-${crypto.randomUUID()}`,
      name: `Custom ${activeTheme.name}`,
    };
    dispatch({ type: 'SAVE_CUSTOM_THEME', payload: newTheme });
    dispatch({ type: 'SET_ACTIVE_THEME', payload: { id: newTheme.id } });
    setExpanded(true);
  }

  function handleSelectTheme(id: ThemeId) {
    dispatch({ type: 'SET_ACTIVE_THEME', payload: { id } });
  }

  function handleSaveCustom() {
    if (!customName.trim() || !activeTheme) return;
    const newTheme: ThemeSettings = {
      ...activeTheme,
      id: `custom-${crypto.randomUUID()}`,
      name: customName.trim(),
    };
    dispatch({ type: 'SAVE_CUSTOM_THEME', payload: newTheme });
    setSavingName(false);
    setCustomName('');
  }

  function handleResetToPreset() {
    if (presetTheme && activeTheme) {
      dispatch({ type: 'UPDATE_THEME', payload: { ...presetTheme, id: activeTheme.id, name: activeTheme.name } });
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-white dark:bg-black p-4 text-black dark:text-white"><div className="mx-auto w-full max-w-[480px] space-y-6">
      {/* ------------------------------------------------------------------ */}
      {/* 1. Theme selector */}
      {/* ------------------------------------------------------------------ */}
      <section>
        <h2 className="mb-4 text-[22px] font-black tracking-tight leading-none uppercase text-black dark:text-white">
          Choose a theme
        </h2>
        <div className="flex flex-col gap-4">
          {PRESET_GROUPS.map((g) => (
            <section key={g.code} aria-labelledby={`grp-${g.code}`} className="mb-4">
              <span id={`grp-${g.code}`} className="block text-[11px] font-mono font-black tracking-widest text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] mb-2">
                // {g.code} · {g.label}
              </span>
              <div className="grid grid-cols-2 gap-2">
                {g.ids.map((id) => {
                  const t = DEFAULT_THEMES.find((dt) => dt.id === id);
                  if (!t) return null;
                  const selected = activeTheme.id === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      aria-pressed={selected}
                      onClick={() => handleSelectTheme(id)}
                      className={`rounded-none border border-black dark:border-white p-3 text-left transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 ${
                        selected ? 'border-2 bg-black text-white dark:bg-white dark:text-black' : 'bg-white text-black dark:bg-black dark:text-white'
                      }`}
                    >
                      <span className="block text-[15px] font-black">{t.name}</span>
                      <span className="block text-[11px] font-mono uppercase tracking-widest">{t.headingFont} / {t.bodyFont}</span>
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
          {state.themes
            .filter((t) => !DEFAULT_THEMES.some((dt) => dt.id === t.id))
            .map((t) => {
              const selected = activeTheme.id === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => handleSelectTheme(t.id)}
                  className={`rounded-none border border-black dark:border-white p-3 text-left transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 ${
                    selected ? 'border-2 bg-black text-white dark:bg-white dark:text-black' : 'bg-white text-black dark:bg-black dark:text-white'
                  }`}
                >
                  <span className="block text-[15px] font-black">{t.name}</span>
                  <span className="block text-[11px] font-mono uppercase tracking-widest">{t.headingFont} / {t.bodyFont}</span>
                </button>
              );
            })}
          <Button
            type="button"
            variant="outline"
            aria-pressed={isCustomActive}
            onClick={handleSelectCustom}
            className="block h-auto w-full whitespace-normal rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-left text-black dark:text-white shadow-none transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2 disabled:opacity-40"
          >
            <span className="block text-[16px] font-bold text-black dark:text-white">
              Custom Theme
            </span>
            <span className="mt-1 block text-[13px] leading-snug text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
              Copy the current preset and customize every setting.
            </span>
          </Button>
        </div>
      </section>

      <FontManager />

      {/* ------------------------------------------------------------------ */}
      {/* 2. Custom theme builder */}
      {/* ------------------------------------------------------------------ */}
      <div className="flex flex-col gap-6"><section className="min-w-0">
        {!isCustomActive && (
          <div className="rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-[14px] leading-snug text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
            Select 'Custom Theme' to customize fonts, line spacing, margins, ornaments, and heading images.
          </div>
        )}
        {isCustomActive && (
        <>
        {/* Collapsible header */}
        <Button
          type="button"
          variant="secondary"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="flex h-auto w-full items-center justify-between gap-3 rounded-none border-0 bg-white dark:bg-black px-0 py-3 text-left text-black dark:text-white shadow-none transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2 disabled:opacity-40"
        >
          <span className="text-[16px] font-bold text-black dark:text-white">
            Customise this theme
          </span>
          <svg
            className={`h-4 w-4 shrink-0 text-black dark:text-white ${expanded ? 'rotate-180' : ''}`}
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M19 9l-7 7-7-7"
            />
          </svg>
        </Button>

        {expanded && (
          <div className="space-y-5 border-t border-black dark:border-white bg-white dark:bg-black py-4">
            <span className="block text-[11px] font-mono font-black tracking-widest text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] mb-2">// 01 · TYPOGRAPHY</span>
            {/* Body font */}
            <FontPicker
              label="Body font"
              type="body"
              value={activeTheme.bodyFont}
              onChange={(font) => update({ bodyFont: font })}
            />

            {/* Body font size */}
            <Row label="Body font size (px)">
              <input
                type="number"
                aria-label="Body font size"
                min={10}
                max={24}
                value={activeTheme.bodyFontSize}
                onChange={(e) => {
                  void hapticSelection();
                  update({ bodyFontSize: Number(e.target.value) });
                }}
                className="w-full rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-[16px] text-black dark:text-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40"
              />
            </Row>

            {/* Heading font */}
            <FontPicker
              label="Heading font"
              type="title"
              value={activeTheme.headingFont}
              onChange={(font) => update({ headingFont: font })}
            />

            {/* Heading font size */}
            <Row label="Heading font size (px)">
              <input
                type="number"
                min={14}
                max={48}
                value={activeTheme.headingFontSize}
                onChange={(e) => {
                  void hapticSelection();
                  update({ headingFontSize: Number(e.target.value) });
                }}
                className="w-full rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-[16px] text-black dark:text-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40"
              />
            </Row>

            {/* Line spacing */}
            <Row label={`Line spacing — ${activeTheme.lineSpacing.toFixed(2)}`}>
              <div className="flex items-stretch gap-2">
                <button
                  type="button"
                  aria-label="Decrease line spacing"
                  onClick={() => { void hapticTap(); stepSpacing(-0.1); }}
                  className="shrink-0 rounded-none border border-black dark:border-white bg-white dark:bg-black px-4 text-[15px] font-bold text-black dark:text-white transition-none hover:opacity-70 focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
                >
                  ◀
                </button>
                <input
                  type="text"
                  inputMode="decimal"
                  aria-label="Line spacing"
                  value={spacingText}
                  onFocus={() => {
                    spacingFocusedRef.current = true;
                  }}
                  onChange={(e) => setSpacingText(sanitizeSpacingText(e.target.value))}
                  onBlur={() => {
                    spacingFocusedRef.current = false;
                    commitSpacing(spacingText);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      commitSpacing(spacingText);
                    }
                  }}
                  className="w-full min-w-0 rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-center text-[16px] text-black dark:text-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
                />
                <button
                  type="button"
                  aria-label="Increase line spacing"
                  onClick={() => { void hapticTap(); stepSpacing(0.1); }}
                  className="shrink-0 rounded-none border border-black dark:border-white bg-white dark:bg-black px-4 text-[15px] font-bold text-black dark:text-white transition-none hover:opacity-70 focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
                >
                  ▶
                </button>
              </div>
              <div
                aria-label="Line spacing sample"
                className="rounded-none border border-black dark:border-white p-3"
                style={{
                  fontFamily: activeTheme.bodyFont,
                  fontSize: activeTheme.bodyFontSize,
                  lineHeight: activeTheme.lineSpacing,
                  color: activeTheme.textColor,
                  backgroundColor: activeTheme.backgroundColor,
                }}
              >
                {LOREM_SAMPLE}
              </div>
              <Button
                type="button"
                variant="outline"
                aria-expanded={showFullPage}
                onClick={() => setShowFullPage((v) => !v)}
                className="h-auto w-full rounded-none border border-black dark:border-white bg-white dark:bg-black px-4 py-3 text-[15px] font-bold text-black dark:text-white shadow-none transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2 disabled:opacity-40"
              >
                {showFullPage ? '[Minimize Preview]' : '[Expand Full Page Preview]'}
              </Button>
              {showFullPage && (
                <div
                  aria-label="Full page preview"
                  className="max-h-[70dvh] overflow-y-auto rounded-none border border-black dark:border-white p-4"
                  style={{
                    fontFamily: activeTheme.bodyFont,
                    fontSize: activeTheme.bodyFontSize,
                    lineHeight: activeTheme.lineSpacing,
                    color: activeTheme.textColor,
                    backgroundColor: activeTheme.backgroundColor,
                  }}
                >
                  {LOREM_PARAGRAPHS.map((paragraph, i) => (
                    <p
                      key={i}
                      style={{
                        textIndent: activeTheme.paragraphIndent ? '2em' : 0,
                        marginBottom: activeTheme.paragraphIndent ? 0 : '0.75em',
                      }}
                    >
                      {paragraph}
                    </p>
                  ))}
                </div>
              )}
            </Row>

            {/* Paragraph style */}
            <Row label="Paragraph style">
              <div className="grid grid-cols-2 border border-black dark:border-white">
                {[
                  { label: 'First-line Indent', value: true },
                  { label: 'Block Paragraphs', value: false },
                ].map((opt, i) => {
                  const active = activeTheme.paragraphIndent === opt.value;
                  return (
                    <button
                      key={String(opt.value)}
                      type="button"
                      aria-pressed={active}
                      onClick={() => { void hapticTap(); update({ paragraphIndent: opt.value }); }}
                      className={`flex items-center justify-center rounded-none px-2 py-2.5 text-[13px] font-bold transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 ${
                        i === 1 ? 'border-l border-black dark:border-white' : ''
                      } ${
                        active
                          ? 'bg-black text-white dark:bg-white dark:text-black'
                          : 'bg-white text-black dark:bg-black dark:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <MicroPreview label="Paragraph style">
                <div style={{ fontFamily: activeTheme.bodyFont, color: activeTheme.textColor }}>
                  <p
                    style={{
                      textIndent: activeTheme.paragraphIndent ? '2em' : 0,
                      marginBottom: activeTheme.paragraphIndent ? 0 : '0.75em',
                    }}
                  >
                    Lorem ipsum dolor sit amet, consectetur adipiscing elit.
                  </p>
                  <p style={{ textIndent: activeTheme.paragraphIndent ? '2em' : 0, marginBottom: 0 }}>
                    Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.
                  </p>
                </div>
              </MicroPreview>
            </Row>

            <div className="border-t-2 border-black dark:border-white pt-6 mt-6" />
            <span className="block text-[11px] font-mono font-black tracking-widest text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] mb-2">// 02 · CHAPTER HEADINGS</span>

            {/* Scene-break ornament */}
            <Row label="Scene-break ornament">
              <div className="mb-2 flex gap-2" role="group" aria-label="Scene-break type">
                <button
                  type="button"
                  aria-pressed={sceneBreakMode === 'text'}
                  onClick={handleSceneBreakModeText}
                  className={`rounded-none border border-black dark:border-white px-4 py-2 text-[15px] transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 ${
                    sceneBreakMode === 'text'
                      ? 'bg-black text-white dark:bg-white dark:text-black'
                      : 'bg-white text-black dark:bg-black dark:text-white'
                  }`}
                >
                  TEXT GLYPH
                </button>
                <button
                  type="button"
                  aria-pressed={sceneBreakMode === 'flourish'}
                  onClick={() => setSceneBreakPickerMode('flourish')}
                  className={`rounded-none border border-black dark:border-white px-4 py-2 text-[15px] transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 ${
                    sceneBreakMode === 'flourish'
                      ? 'bg-black text-white dark:bg-white dark:text-black'
                      : 'bg-white text-black dark:bg-black dark:text-white'
                  }`}
                >
                  FLOURISH
                </button>
                <button
                  type="button"
                  aria-pressed={sceneBreakMode === 'image'}
                  onClick={() => setSceneBreakPickerMode('image')}
                  className={`rounded-none border border-black dark:border-white px-4 py-2 text-[15px] transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 ${
                    sceneBreakMode === 'image'
                      ? 'bg-black text-white dark:bg-white dark:text-black'
                      : 'bg-white text-black dark:bg-black dark:text-white'
                  }`}
                >
                  CUSTOM IMAGE
                </button>
              </div>
              {sceneBreakMode === 'text' && (
                <>
              <div className="mb-2 flex flex-wrap gap-2">
                {['❦', '⁂', '★★★', '◆◆◆', '—', '* * *'].map((glyph) => (
                  <button
                    key={glyph}
                    type="button"
                    onClick={() => update({ sceneBreakOrnament: glyph })}
                    className={`rounded-none border border-black dark:border-white px-4 py-2 text-[15px] transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 ${
                      activeTheme.sceneBreakOrnament === glyph
                        ? 'bg-black text-white dark:bg-white dark:text-black'
                        : 'bg-white text-black dark:bg-black dark:text-white'
                    }`}
                  >
                    {glyph}
                  </button>
                ))}
              </div>
              <input
                type="text"
                value={activeTheme.sceneBreakOrnament}
                onChange={(e) =>
                  update({ sceneBreakOrnament: e.target.value })
                }
                className="w-full rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-[16px] text-black dark:text-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40"
              />
              <MicroPreview label="Scene-break ornament">
                <div style={{ fontFamily: activeTheme.bodyFont, color: activeTheme.textColor }}>
                  <p style={{ margin: 0 }}>
                    Lorem ipsum dolor sit amet, consectetur adipiscing elit.
                  </p>
                  <div style={{ textAlign: 'center', margin: '0.5em 0' }}>
                    {activeTheme.sceneBreakOrnament}
                  </div>
                  <p style={{ margin: 0 }}>
                    Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.
                  </p>
                </div>
              </MicroPreview>
                </>
              )}
              {sceneBreakMode === 'image' && (
                <>
                  {activeTheme.sceneBreakImageId ? (
                    <ChapterImageFigure
                      token={{ imageId: activeTheme.sceneBreakImageId, altText: 'Scene break ornament', alignment: 'center' }}
                      sceneBreak
                    />
                  ) : (
                    <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                      No image chosen yet — pick one below. The text ornament stays until an image is saved.
                    </p>
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={sceneBreakBusy}
                      onClick={() => sceneBreakFileRef.current?.click()}
                      className="min-h-[44px] rounded-none border border-black dark:border-white bg-black dark:bg-white px-4 py-2 text-[15px] text-white dark:text-black transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40"
                    >
                      {activeTheme.sceneBreakImageId ? 'Replace image' : 'Choose image'}
                    </button>
                  </div>
                  <p className="text-[13px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">
                    Renders 160 px wide in preview and ebook, 160 pt wide in print. For a crisp result upload at least 320 px wide — a bigger file won't make it bigger on the page.
                  </p>
                  <input
                    ref={sceneBreakFileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    aria-label="Scene-break image file"
                    className="hidden"
                    onChange={(e) => void handleSceneBreakFileChange(e)}
                  />
                  {sceneBreakError !== null && (
                    <p role="alert" className="text-[13px] text-red-700 dark:text-red-300">{sceneBreakError}</p>
                  )}
                </>
              )}
              {sceneBreakMode === 'flourish' && (
                <>
                  <div className="grid grid-cols-4 gap-2">
                    {FLOURISH_CATALOG.map(({ id, label }) => {
                      const selected = activeTheme.sceneBreakType === 'flourish' && activeTheme.sceneBreakFlourishId === id;
                      return (
                        <button
                          key={id}
                          type="button"
                          aria-label={label}
                          aria-pressed={selected}
                          onClick={() => update({ sceneBreakType: 'flourish', sceneBreakFlourishId: id })}
                          className={`rounded-none border border-black dark:border-white p-2 transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 ${
                            selected ? 'bg-black text-white dark:bg-white dark:text-black' : 'bg-white text-black dark:bg-black dark:text-white'
                          }`}
                        >
                          <FlourishSceneBreak id={id} color="currentColor" width={64} height={10} style={{ margin: 0 }} />
                        </button>
                      );
                    })}
                  </div>
                  <MicroPreview label="Flourish scene break">
                    <div style={{ fontFamily: activeTheme.bodyFont, color: activeTheme.textColor }}>
                      <p style={{ margin: 0 }}>Lorem ipsum dolor sit amet, consectetur adipiscing elit.</p>
                      {activeTheme.sceneBreakFlourishId !== undefined && (
                        <FlourishSceneBreak id={activeTheme.sceneBreakFlourishId} color={activeTheme.textColor} />
                      )}
                      <p style={{ margin: 0 }}>Sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.</p>
                    </div>
                  </MicroPreview>
                </>
              )}
            </Row>

            {/* Chapter number format */}
            <Row label="Chapter number format">
              <select
                value={activeTheme.chapterNumberFormat ?? 'words-title'}
                onChange={(e) =>
                  update({
                    chapterNumberFormat: e.target.value as NonNullable<
                      ThemeSettings['chapterNumberFormat']
                    >,
                  })
                }
                className="w-full rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-[16px] text-black dark:text-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40"
              >
                <option value="arabic">Chapter 1</option>
                <option value="words-upper">CHAPTER ONE</option>
                <option value="words-title">Chapter One</option>
                <option value="roman">Chapter I</option>
                <option value="title-only">Title only</option>
              </select>
            </Row>

            {/* Chapter heading alignment */}
            <Row label="Chapter heading alignment">
              <div className="grid grid-cols-3 border border-black dark:border-white">
                {([
                  { label: 'Left', value: 'left' },
                  { label: 'Centered', value: 'centered' },
                  { label: 'Ornate', value: 'ornate' },
                ] as const).map((opt, i) => {
                  const active = activeTheme.chapterHeadingStyle === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      aria-pressed={active}
                      onClick={() => { void hapticTap(); update({ chapterHeadingStyle: opt.value }); }}
                      className={`flex items-center justify-center rounded-none px-2 py-2.5 text-[13px] font-bold transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 ${
                        i > 0 ? 'border-l border-black dark:border-white' : ''
                      } ${
                        active
                          ? 'bg-black text-white dark:bg-white dark:text-black'
                          : 'bg-white text-black dark:bg-black dark:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
              <MicroPreview label="Chapter heading alignment">
                <div style={{ fontFamily: activeTheme.bodyFont, color: activeTheme.textColor }}>
                  {activeTheme.chapterHeadingStyle === 'ornate' && (
                    <div style={{ textAlign: 'center' }}>{activeTheme.sceneBreakOrnament}</div>
                  )}
                  <p
                    style={{
                      fontFamily: activeTheme.headingFont,
                      fontSize: activeTheme.headingFontSize,
                      lineHeight: 1.2,
                      textAlign: activeTheme.chapterHeadingStyle === 'left' ? 'left' : 'center',
                      fontStyle: activeTheme.chapterHeadingStyle === 'ornate' ? 'italic' : 'normal',
                      margin: 0,
                    }}
                  >
                    Chapter One
                  </p>
                  <p style={{ marginBottom: 0 }}>
                    Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor.
                  </p>
                </div>
              </MicroPreview>
            </Row>

            <div className="border-t-2 border-black dark:border-white pt-6 mt-6" />
            <span className="block text-[11px] font-mono font-black tracking-widest text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] mb-2">// 03 · RUNNING HEADS & CONTENTS</span>

            <Row label="Include a printed Contents page">
              <input
                type="checkbox"
                checked={activeTheme.includeVisualToc ?? true}
                onChange={(e) =>
                  update({ includeVisualToc: e.target.checked })
                }
                className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
              />
            </Row>
            <Row label="Table of contents — include">
              <div className="grid grid-cols-2 gap-2">
                <label className="flex items-center gap-2 text-[13px] text-black dark:text-white disabled:opacity-40">
                  <input
                    type="checkbox"
                    disabled={!(activeTheme.includeVisualToc ?? true)}
                    checked={activeTheme.tocIncludeParts ?? true}
                    onChange={(e) => update({ tocIncludeParts: e.target.checked })}
                    className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white transition-none disabled:opacity-40 focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
                  />
                  <span>Include Parts in TOC</span>
                </label>
                <label className="flex items-center gap-2 text-[13px] text-black dark:text-white disabled:opacity-40">
                  <input
                    type="checkbox"
                    disabled={!(activeTheme.includeVisualToc ?? true)}
                    checked={activeTheme.tocIncludeChapters ?? true}
                    onChange={(e) => update({ tocIncludeChapters: e.target.checked })}
                    className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white transition-none disabled:opacity-40 focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
                  />
                  <span>Include Chapters in TOC</span>
                </label>
                <label className="flex items-center gap-2 text-[13px] text-black dark:text-white disabled:opacity-40">
                  <input
                    type="checkbox"
                    disabled={!(activeTheme.includeVisualToc ?? true)}
                    checked={activeTheme.tocIncludeFrontMatter ?? true}
                    onChange={(e) => update({ tocIncludeFrontMatter: e.target.checked })}
                    className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white transition-none disabled:opacity-40 focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
                  />
                  <span>Include Front Matter in TOC</span>
                </label>
                <label className="flex items-center gap-2 text-[13px] text-black dark:text-white disabled:opacity-40">
                  <input
                    type="checkbox"
                    disabled={!(activeTheme.includeVisualToc ?? true)}
                    checked={activeTheme.tocIncludeBackMatter ?? true}
                    onChange={(e) => update({ tocIncludeBackMatter: e.target.checked })}
                    className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white transition-none disabled:opacity-40 focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
                  />
                  <span>Include Back Matter in TOC</span>
                </label>
                <label className="flex items-center gap-2 text-[13px] text-black dark:text-white disabled:opacity-40">
                  <input
                    type="checkbox"
                    disabled={!(activeTheme.includeVisualToc ?? true)}
                    checked={activeTheme.tocIncludeSubheadings ?? false}
                    onChange={(e) => update({ tocIncludeSubheadings: e.target.checked })}
                    className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white transition-none disabled:opacity-40 focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
                  />
                  <span>Include Subheadings (H2) in TOC</span>
                </label>
              </div>
            </Row>

            {/* Running header */}
            <Toggle
              label="Running header"
              checked={activeTheme.runningHeader}
              onChange={(v) => update({ runningHeader: v })}
            />

            {/* Page numbers */}
            <Toggle
              label="Page numbers"
              checked={activeTheme.pageNumbers}
              onChange={(v) => update({ pageNumbers: v })}
            />

            {/* Header style */}
            <Row label="Header style">
              <select
                value={activeTheme.headerStyle ?? 'mirrored'}
                onChange={(e) =>
                  update({
                    headerStyle: e.target.value as NonNullable<
                      ThemeSettings['headerStyle']
                    >,
                  })
                }
                className="w-full rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-[16px] text-black dark:text-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40"
              >
                <option value="mirrored">Mirrored (Author / Title)</option>
                <option value="centered">Centered Title</option>
                <option value="title-only">Title only</option>
                <option value="none">None</option>
              </select>
            </Row>

            <Toggle label="Running footer" checked={activeTheme.runningFooter} onChange={v => update({ runningFooter: v })} />

            <div className="border-t-2 border-black dark:border-white pt-6 mt-6" />
            <span className="block text-[11px] font-mono font-black tracking-widest text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] mb-2">// 04 · ADVANCED PRINT & GEOMETRY</span>

            {/* Advanced print & geometry drawer */}
            <div className="border border-black dark:border-white bg-white dark:bg-black">
              <button
                type="button"
                aria-expanded={showAdvanced}
                onClick={() => setShowAdvanced(v => !v)}
                className="flex w-full items-center justify-between rounded-none px-4 py-3 text-left text-[14px] font-bold text-black dark:text-white transition-none hover:opacity-60 focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
              >
                <span>Advanced Print & Geometry · Heading Image</span>
                <span className="text-[12px] font-mono font-bold">{showAdvanced ? '[-] HIDE' : '[+] SHOW (7)'}</span>
              </button>
              {showAdvanced && (
                <div className="border-t border-black dark:border-white p-4 space-y-5 bg-[#FAFAFA] dark:bg-[#0A0A0A]">
                  {/* Gutter margin */}
                  <Row label={`Gutter margin — ${activeTheme.gutterMargin ?? 0} pt`}>
                    <div className="flex items-stretch gap-2">
                      <button
                        type="button"
                        aria-label="Decrease gutter margin"
                        onClick={() => { void hapticTap(); stepGutter(-1); }}
                        className="shrink-0 rounded-none border border-black dark:border-white bg-white dark:bg-black px-4 text-[15px] font-bold text-black dark:text-white transition-none hover:opacity-70 focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
                      >
                        ◀
                      </button>
                      <input
                        type="text"
                        inputMode="numeric"
                        aria-label="Gutter margin"
                        value={gutterText}
                        onChange={(e) => setGutterText(sanitizeGutterText(e.target.value))}
                        onBlur={() => commitGutter(gutterText)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            commitGutter(gutterText);
                          }
                        }}
                        className="w-full min-w-0 rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-center text-[16px] text-black dark:text-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
                      />
                      <button
                        type="button"
                        aria-label="Increase gutter margin"
                        onClick={() => { void hapticTap(); stepGutter(1); }}
                        className="shrink-0 rounded-none border border-black dark:border-white bg-white dark:bg-black px-4 text-[15px] font-bold text-black dark:text-white transition-none hover:opacity-70 focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
                      >
                        ▶
                      </button>
                    </div>
                  </Row>

                  {/* Page number position */}
                  <Row label="Page number position">
                    <select
                      value={activeTheme.pageNumberPosition ?? 'outside'}
                      onChange={(e) =>
                        update({
                          pageNumberPosition: e.target.value as NonNullable<
                            ThemeSettings['pageNumberPosition']
                          >,
                        })
                      }
                      className="w-full rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-[16px] text-black dark:text-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40"
                    >
                      <option value="outside">Outside Margins</option>
                      <option value="centered">Centered</option>
                      <option value="bottom-right">Bottom Right</option>
                    </select>
                  </Row>

                  <Row label="Chapters start on right-hand pages">
                    <input
                      type="checkbox"
                      checked={activeTheme.rectoChapterStarts ?? false}
                      onChange={(e) =>
                        update({ rectoChapterStarts: e.target.checked })
                      }
                      className="h-5 w-5 rounded-none border border-black dark:border-white bg-white dark:bg-black accent-black dark:accent-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2"
                    />
                  </Row>

                  {/* Drop caps */}
                  <Toggle
                    label="Drop caps"
                    checked={activeTheme.dropCaps}
                    onChange={(v) => update({ dropCaps: v })}
                  />
                  <MicroPreview label="Drop caps">
                    <p style={{ fontFamily: activeTheme.bodyFont, color: activeTheme.textColor, margin: 0 }}>
                      {activeTheme.dropCaps ? (
                        <>
                          <span
                            style={{
                              fontSize: '2.6em',
                              float: 'left',
                              lineHeight: 1,
                              fontWeight: 'bold',
                              marginRight: 4,
                            }}
                          >
                            L
                          </span>
                          orem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.
                        </>
                      ) : (
                        'Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.'
                      )}
                    </p>
                  </MicroPreview>

                  {/* First-line small caps */}
                  <Toggle
                    label="First-line small caps"
                    checked={activeTheme.firstLineSmallCaps}
                    onChange={(v) => update({ firstLineSmallCaps: v })}
                  />

                  {/* Page margins */}
                  <div className="flex flex-col gap-5">
                    {(['marginTop', 'marginBottom', 'marginLeft', 'marginRight'] as const).map(key => <Row key={key} label={`${key.replace('margin', '')} margin (px)`}><input aria-label={`${key.replace('margin', '')} margin`} type="number" min={0} max={120} value={activeTheme[key]} onChange={e => update({ [key]: Math.max(0, Math.min(120, Number(e.target.value))) })} className="w-full rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-[16px] text-black dark:text-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40" /></Row>)}
                  </div>
                  <MicroPreview label="Margin widths">
                    <div
                      style={{
                        padding: `${activeTheme.marginTop * 0.25}px ${activeTheme.marginRight * 0.25}px ${activeTheme.marginBottom * 0.25}px ${activeTheme.marginLeft * 0.25}px`,
                        fontFamily: activeTheme.bodyFont,
                        color: activeTheme.textColor,
                      }}
                    >
                      Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.
                    </div>
                  </MicroPreview>

                  {/* JUSTIFY TEXT */}
                  <Row label="JUSTIFY TEXT">
                    <div className="grid grid-cols-2 border border-black dark:border-white">
                      {[
                        { label: 'JUSTIFIED', value: true },
                        { label: 'RAGGED RIGHT', value: false },
                      ].map((opt, i) => {
                        const active = (activeTheme.justifyText ?? true) === opt.value;
                        return (
                          <button
                            key={String(opt.value)}
                            type="button"
                            disabled={!isCustomActive}
                            aria-pressed={active}
                            onClick={() => { void hapticTap(); update({ justifyText: opt.value }); }}
                            className={`flex items-center justify-center rounded-none px-2 py-2.5 text-[13px] font-bold transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40 ${
                              i === 1 ? 'border-l border-black dark:border-white' : ''
                            } ${
                              active
                                ? 'bg-black text-white dark:bg-white dark:text-black'
                                : 'bg-white text-black dark:bg-black dark:text-white'
                            }`}
                          >
                            {opt.label}
                          </button>
                        );
                      })}
                    </div>
                  </Row>

                  {/* 03 · SUBHEADS */}
                  <span className="block text-[11px] font-mono font-black tracking-widest text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] mb-2">// 03 · SUBHEADS</span>
                  <div className="mb-2 flex gap-2" role="group" aria-label="Subhead style">
                    {([['left', 'LEFT'], ['centered', 'CENTER'], ['small-caps', 'SMALL CAPS']] as const).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        disabled={!isCustomActive}
                        aria-pressed={(activeTheme.subheadStyle ?? 'left') === value}
                        onClick={() => update({ subheadStyle: value })}
                        className={`rounded-none border border-black dark:border-white px-4 py-2 text-[15px] transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40 ${
                          (activeTheme.subheadStyle ?? 'left') === value ? 'bg-black text-white dark:bg-white dark:text-black' : 'bg-white text-black dark:bg-black dark:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>

                  {/* 04 · HEADING IMAGE */}
                  <span className="block text-[11px] font-mono font-black tracking-widest text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] mb-2">// 04 · HEADING IMAGE</span>
                  {activeTheme.chapterHeadingImageId !== undefined && (
                    <ChapterImageFigure
                      token={{ imageId: activeTheme.chapterHeadingImageId, altText: 'Chapter heading image', alignment: 'center' }}
                    />
                  )}
                  <div className="flex gap-2 mb-2">
                    <button
                      type="button"
                      disabled={!isCustomActive || headingImageBusy}
                      onClick={() => headingImageFileRef.current?.click()}
                      className="min-h-[44px] rounded-none border border-black dark:border-white bg-black dark:bg-white px-4 py-2 text-[15px] text-white dark:text-black transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40"
                    >
                      CHOOSE HEADING IMAGE (BANNER / SPOT ART)
                    </button>
                    <button
                      type="button"
                      disabled={!isCustomActive || headingImageBusy}
                      onClick={handleRemoveHeadingImage}
                      className="min-h-[44px] rounded-none border border-black dark:border-white bg-white dark:bg-black px-4 py-2 text-[15px] text-black dark:text-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40"
                    >
                      REMOVE
                    </button>
                  </div>
                  <input
                    ref={headingImageFileRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    aria-label="Heading image file"
                    className="hidden"
                    onChange={(e) => void handleHeadingImageFile(e)}
                  />
                  {headingImageError !== null && (
                    <p role="alert" className="text-[13px] text-red-700 dark:text-red-300">{headingImageError}</p>
                  )}
                  <Row label="Image placement">
                    <select
                      disabled={!isCustomActive}
                      value={activeTheme.chapterHeadingImagePlacement ?? 'above-number'}
                      onChange={(e) => update({ chapterHeadingImagePlacement: e.target.value as NonNullable<ThemeSettings['chapterHeadingImagePlacement']> })}
                      className="w-full rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-[16px] text-black dark:text-white transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40"
                    >
                      <option value="above-number">Above Number</option>
                      <option value="between-number-and-title">Between Number & Title</option>
                      <option value="below-title">Below Title</option>
                    </select>
                  </Row>
                  <div className="flex gap-2" role="group" aria-label="Heading image width">
                    {([['spot', 'Spot Art'], ['full', 'Full Width Banner']] as const).map(([w, label]) => (
                      <button
                        key={w}
                        type="button"
                        disabled={!isCustomActive}
                        aria-pressed={(activeTheme.chapterHeadingImageWidth ?? 'spot') === w}
                        onClick={() => update({ chapterHeadingImageWidth: w })}
                        className={`rounded-none border border-black dark:border-white px-4 py-2 text-[15px] transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40 ${
                          (activeTheme.chapterHeadingImageWidth ?? 'spot') === w ? 'bg-black text-white dark:bg-white dark:text-black' : 'bg-white text-black dark:bg-black dark:text-white'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="border-t-2 border-black dark:border-white pt-6 mt-6" />
            <span className="block text-[11px] font-mono font-black tracking-widest text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)] mb-2">// 05 · COLOURS</span>

            {/* Colors */}
            <div className="flex flex-col gap-5">
              <Row label="Text color">
                <input
                  type="color"
                  value={activeTheme.textColor}
                  onChange={(e) => update({ textColor: e.target.value })}
                  className="h-12 w-full cursor-pointer rounded-none border border-black dark:border-white bg-white dark:bg-black p-1 transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40"
                />
              </Row>
              <Row label="Background color">
                <input
                  type="color"
                  value={activeTheme.backgroundColor}
                  onChange={(e) => update({ backgroundColor: e.target.value })}
                  className="h-12 w-full cursor-pointer rounded-none border border-black dark:border-white bg-white dark:bg-black p-1 transition-none focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40"
                />
              </Row>
            </div>

            {/* Divider */}
            <div className="border-t-2 border-black dark:border-white pt-6 mt-6" />

            {/* Action buttons */}
            <div className="flex flex-col gap-3">
              {/* Save as custom */}
              {!savingName ? (
                <Button
                  type="button"
                  onClick={() => setSavingName(true)}
                  className="h-auto w-full rounded-none border border-black dark:border-white bg-black dark:bg-white px-4 py-3 text-[15px] font-bold text-white dark:text-black shadow-none transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2 disabled:opacity-40"
                >
                  Save as custom theme
                </Button>
              ) : (
                <div className="flex flex-col gap-3">
                  <input
                    type="text"
                    placeholder="Theme name…"
                    value={customName}
                    onChange={(e) => setCustomName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveCustom();
                      if (e.key === 'Escape') {
                        setSavingName(false);
                        setCustomName('');
                      }
                    }}
                    autoFocus
                    className="w-full rounded-none border border-black dark:border-white bg-white dark:bg-black p-4 text-[16px] text-black dark:text-white transition-none placeholder:text-[rgba(0,0,0,0.6)] dark:placeholder:text-[rgba(255,255,255,0.6)] focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2 disabled:opacity-40"
                  />
                  <Button
                    type="button"
                    onClick={handleSaveCustom}
                    className="h-auto w-full rounded-none border border-black dark:border-white bg-black dark:bg-white px-4 py-3 text-[15px] font-bold text-white dark:text-black shadow-none transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2 disabled:opacity-40"
                  >
                    Save
                  </Button>
                  <Button
                    type="button"
                    onClick={() => {
                      setSavingName(false);
                      setCustomName('');
                    }}
                    className="h-auto w-full rounded-none border border-black dark:border-white bg-white dark:bg-black px-4 py-3 text-[15px] font-bold text-black dark:text-white shadow-none transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2 disabled:opacity-40"
                  >
                    Cancel
                  </Button>
                </div>
              )}

              {!DEFAULT_THEMES.some(t => t.id === activeTheme.id) && <>
                <Button variant="outline" onClick={() => setRenamingTheme(true)} className="h-auto w-full rounded-none border border-black dark:border-white bg-white dark:bg-black px-4 py-3 text-[15px] font-bold text-black dark:text-white shadow-none transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2 disabled:opacity-40"><Pencil/>Rename</Button>
                <Button variant="outline" onClick={() => setDeletingTheme(true)} className="h-auto w-full rounded-none border border-black dark:border-white bg-white dark:bg-black px-4 py-3 text-[15px] font-bold text-black dark:text-white shadow-none transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2 disabled:opacity-40"><Trash2/>Delete</Button>
                {renamingTheme && (
                  <PromptPopover
                    title="Rename theme"
                    initialValue={activeTheme.name}
                    confirmLabel="Save"
                    onCancel={() => setRenamingTheme(false)}
                    onConfirm={(name) => {
                      setRenamingTheme(false);
                      if (name.trim()) update({ name: name.trim() });
                    }}
                  />
                )}
                {deletingTheme && (
                  <ConfirmPopover
                    title="Delete theme"
                    message={`Delete "${activeTheme.name}"?`}
                    confirmLabel="Delete"
                    onCancel={() => setDeletingTheme(false)}
                    onConfirm={() => {
                      setDeletingTheme(false);
                      dispatch({ type: 'DELETE_THEME', payload: { id: activeTheme.id } });
                    }}
                  />
                )}
              </>}
              {/* Reset to preset */}
              <Button
                type="button"
                onClick={handleResetToPreset}
                className="h-auto w-full rounded-none border border-black dark:border-white bg-white dark:bg-black px-4 py-3 text-[15px] font-bold text-black dark:text-white shadow-none transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2 disabled:opacity-40"
              >
                Reset to preset
              </Button>
            </div>
          </div>
        )}
        </>
        )}
      </section>
      <section className="min-w-0 space-y-3"><h2 className="text-[16px] font-bold text-black dark:text-white">Live preview · {activeTheme.name}</h2><DesignPreview theme={activeTheme} chapter={[...state.chapters].sort((a,b) => a.order-b.order)[0]} title={state.frontMatter.title} author={state.frontMatter.penName || state.frontMatter.author} /></section>
      </div></div></div>
  );
}