import React, { useState, useEffect } from 'react';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Pencil, Trash2 } from 'lucide-react';
import { DesignPreview } from '../components/DesignPreview';
import { loadFont } from '../fontCatalog';
import { useAppState, useAppDispatch } from '../store';
import { DEFAULT_THEMES } from '../themes';
import { ThemeSettings, ThemeId } from '../types';
import { FontPicker } from '../components/FontPicker';

// ---------------------------------------------------------------------------
// Space Dog chrome primitives (black + white only, square, no motion)
// ---------------------------------------------------------------------------

const CARD = 'bg-white border border-black rounded-none shadow-none';
const MUTED = 'text-[rgba(0,0,0,0.6)]';
const LABEL = 'block text-[15px] font-bold text-black';
const INPUT =
  'w-full bg-white text-black border border-black rounded-none p-4 text-[15px] focus:outline-2 focus:outline-offset-2 focus:outline-black disabled:opacity-40';
const FOCUS =
  'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black focus-visible:ring-0!';
const BTN_BASE =
  'h-auto! rounded-none! shadow-none! transition-none! border border-black! px-4! py-4! text-[15px]! font-bold! disabled:opacity-40 ' +
  FOCUS;
const BTN_BLACK =
  BTN_BASE + ' w-full bg-black! text-white! hover:bg-black! hover:opacity-80';
const BTN_WHITE =
  BTN_BASE + ' w-full bg-white! text-black! hover:bg-white! hover:opacity-80';

// ---------------------------------------------------------------------------
// Theme preview card
// ---------------------------------------------------------------------------

interface ThemeCardProps {
  theme: ThemeSettings;
  active: boolean;
  onSelect: () => void;
}

const THEME_DESCRIPTIONS: Record<string, string> = {
  clean:
    'A crisp, modern layout with generous white space and a clean sans-serif heading.',
  'serif-modern':
    'A polished editorial look pairing bold serifs with refined typographic details.',
  romance:
    'Elegant and ornate, with flowing script accents and classic drop caps.',
};

function ThemeCard({ theme, active, onSelect }: ThemeCardProps) {
  useEffect(() => { loadFont(theme.bodyFont); loadFont(theme.headingFont); }, [theme.bodyFont, theme.headingFont]);
  const description =
    THEME_DESCRIPTIONS[theme.id] ?? 'A custom typographic theme.';

  return (
    <Button
      type="button"
      onClick={onSelect}
      variant="outline"
      aria-pressed={active}
      className={`group relative flex! flex-col items-stretch gap-0 h-auto! w-full p-0! whitespace-normal text-left bg-white! text-black! border border-black! rounded-none! shadow-none! transition-none! hover:bg-white! hover:opacity-80 ${FOCUS}`}
    >
      {active && (
        <span className="absolute top-2 right-2 text-[15px] bg-black text-white border border-black px-2 py-1 rounded-none font-bold">
          Active
        </span>
      )}

      {/* Visual preview — BOOK page: keep the book theme's own colors/fonts */}
      <div
        className="rounded-none px-4 pt-4 pb-3 overflow-hidden"
        style={{
          backgroundColor: theme.backgroundColor,
          fontFamily: theme.bodyFont,
          color: theme.textColor,
          minHeight: 90,
        }}
      >
        <p
          className="font-bold mb-1 leading-tight"
          style={{
            fontFamily: theme.headingFont,
            fontSize: theme.headingFontSize * 0.55,
            color: theme.textColor,
            textAlign:
              theme.chapterHeadingStyle === 'centered' ? 'center' : 'left',
          }}
        >
          Chapter One
        </p>
        <p
          style={{
            fontFamily: theme.bodyFont,
            fontSize: theme.bodyFontSize * 0.72,
            lineHeight: theme.lineSpacing,
            color: theme.textColor,
          }}
        >
          The first paragraph of your story begins here, drawing the reader
          gently into your world…
        </p>
      </div>

      {/* Card footer — app chrome */}
      <div className="px-4 py-4 border-t border-black bg-white rounded-none text-left">
        <p className="text-[16px] font-bold text-black">{theme.name}</p>
        <p className={`text-[15px] mt-1 leading-snug ${MUTED}`}>
          {description}
        </p>
      </div>
    </Button>
  );
}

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
    <label className="flex items-center justify-between gap-4 cursor-pointer">
      <span className="text-[15px] font-bold text-black">{label}</span>
      <Switch
        aria-label={label}
        checked={checked}
        onCheckedChange={onChange}
        className="rounded-none! border border-black! shadow-none! transition-none! bg-white! data-[state=checked]:bg-black! data-[state=unchecked]:bg-white! [&>span]:rounded-none! [&>span]:shadow-none! [&>span]:transition-none! [&>span]:bg-black! data-[state=checked]:[&>span]:bg-white! focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black focus-visible:ring-0! disabled:opacity-40"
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
      <label className={LABEL}>{label}</label>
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

  const [expanded, setExpanded] = useState(false);
  const [savingName, setSavingName] = useState(false);
  const [customName, setCustomName] = useState('');

  const activeTheme =
    state.themes.find((t) => t.id === state.activeThemeId) ?? state.themes[0] ?? DEFAULT_THEMES[0];

  if (!activeTheme) return null;

  // The preset version of the active theme (or the first if custom)
  const presetTheme =
    DEFAULT_THEMES.find((t) => t.id === activeTheme.id) ?? DEFAULT_THEMES[0];

  function update(partial: Partial<ThemeSettings>) {
    if (!activeTheme) return;
    dispatch({ type: 'UPDATE_THEME', payload: { ...activeTheme, ...partial } });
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
    <div className="h-full overflow-y-auto bg-white p-4">
      <div className="max-w-[480px] mx-auto flex flex-col gap-6">
        {/* ---------------------------------------------------------------- */}
        {/* 1. Theme selector */}
        {/* ---------------------------------------------------------------- */}
        <section className="flex flex-col gap-4">
          <h2 className="text-[18px] font-bold text-black">
            Choose a theme
          </h2>
          <div className="flex flex-col gap-4">
            {state.themes.map((theme) => (
              <ThemeCard
                key={theme.id}
                theme={theme}
                active={theme.id === state.activeThemeId}
                onSelect={() => handleSelectTheme(theme.id)}
              />
            ))}
          </div>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* Active theme facts */}
        {/* ---------------------------------------------------------------- */}
        <section className={`${CARD} p-4 flex flex-col gap-2`}>
          <h2 className="text-[18px] font-bold text-black mb-1">Active theme</h2>
          <p className="text-[15px] text-black">Name: {activeTheme.name}</p>
          <p className="text-[15px] text-black">Body font: {activeTheme.bodyFont}</p>
          <p className="text-[15px] text-black">Heading font: {activeTheme.headingFont}</p>
          <p className="text-[15px] text-black">Body size: {activeTheme.bodyFontSize}px</p>
          <p className="text-[15px] text-black">Heading size: {activeTheme.headingFontSize}px</p>
          <p className="text-[15px] text-black">Line spacing: {activeTheme.lineSpacing.toFixed(2)}</p>
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* 2. Custom theme builder */}
        {/* ---------------------------------------------------------------- */}
        <section className="flex flex-col min-w-0">
          {/* Collapsible header */}
          <Button
            type="button"
            variant="secondary"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
            className={`w-full h-auto! flex! items-center justify-between gap-3 px-4! py-4! bg-white! text-black! border border-black! rounded-none! shadow-none! transition-none! text-left hover:bg-white! hover:opacity-80 ${FOCUS}`}
          >
            <span className="text-[18px] font-bold text-black">
              Customise this theme
            </span>
            <svg
              className={`w-4 h-4 text-black shrink-0 ${expanded ? 'rotate-180' : ''}`}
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
            <div className="border border-t-0 border-black bg-white p-4 flex flex-col gap-5">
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
                  min={10}
                  max={24}
                  value={activeTheme.bodyFontSize}
                  onChange={(e) =>
                    update({ bodyFontSize: Number(e.target.value) })
                  }
                  className={INPUT}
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
                  onChange={(e) =>
                    update({ headingFontSize: Number(e.target.value) })
                  }
                  className={INPUT}
                />
              </Row>

              {/* Line spacing */}
              <Row label={`Line spacing — ${activeTheme.lineSpacing.toFixed(2)}`}>
                <input
                  type="range"
                  min={1.2}
                  max={2.5}
                  step={0.05}
                  value={activeTheme.lineSpacing}
                  onChange={(e) =>
                    update({ lineSpacing: parseFloat(e.target.value) })
                  }
                  className="w-full accent-black focus:outline-2 focus:outline-offset-2 focus:outline-black disabled:opacity-40"
                />
                <div className={`flex justify-between text-[15px] ${MUTED}`}>
                  <span>1.2</span>
                  <span>2.5</span>
                </div>
              </Row>

              {/* Paragraph style */}
              <Row label="Paragraph style">
                <div className="flex flex-col gap-3">
                  {[
                    { label: 'First-line indent', value: true },
                    { label: 'Space between paragraphs', value: false },
                  ].map((opt) => (
                    <label
                      key={String(opt.value)}
                      className="flex items-center gap-3 cursor-pointer text-[15px] text-black"
                    >
                      <input
                        type="radio"
                        name="paragraphIndent"
                        checked={activeTheme.paragraphIndent === opt.value}
                        onChange={() => update({ paragraphIndent: opt.value })}
                        className="accent-black size-4 focus:outline-2 focus:outline-offset-2 focus:outline-black"
                      />
                      {opt.label}
                    </label>
                  ))}
                </div>
              </Row>

              {/* Drop caps */}
              <Toggle
                label="Drop caps"
                checked={activeTheme.dropCaps}
                onChange={(v) => update({ dropCaps: v })}
              />

              {/* Scene-break ornament */}
              <Row label="Scene-break ornament">
                <input
                  type="text"
                  value={activeTheme.sceneBreakOrnament}
                  onChange={(e) =>
                    update({ sceneBreakOrnament: e.target.value })
                  }
                  className={INPUT}
                />
              </Row>

              {/* Chapter heading alignment */}
              <Row label="Chapter heading alignment">
                <select
                  value={activeTheme.chapterHeadingStyle}
                  onChange={(e) =>
                    update({
                      chapterHeadingStyle: e.target.value as
                        | 'centered'
                        | 'left'
                        | 'ornate',
                    })
                  }
                  className={`${INPUT} appearance-auto`}
                >
                  <option value="centered">Centered</option>
                  <option value="left">Left</option>
                  <option value="ornate">Ornate</option>
                </select>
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

              {/* First-line small caps */}
              <Toggle
                label="First-line small caps"
                checked={activeTheme.firstLineSmallCaps}
                onChange={(v) => update({ firstLineSmallCaps: v })}
              />

              <Toggle label="Running footer" checked={activeTheme.runningFooter} onChange={v => update({ runningFooter: v })} />

              <div className="flex flex-col gap-5">
                {(['marginTop', 'marginBottom', 'marginLeft', 'marginRight'] as const).map(key => (
                  <Row key={key} label={`${key.replace('margin', '')} margin (px)`}>
                    <input
                      aria-label={`${key.replace('margin', '')} margin`}
                      type="number"
                      min={0}
                      max={120}
                      value={activeTheme[key]}
                      onChange={e => update({ [key]: Math.max(0, Math.min(120, Number(e.target.value))) })}
                      className={INPUT}
                    />
                  </Row>
                ))}
              </div>

              {/* Colors — book theme values, chrome stays black/white */}
              <div className="flex flex-col gap-5">
                <Row label="Text color">
                  <input
                    type="color"
                    value={activeTheme.textColor}
                    onChange={(e) => update({ textColor: e.target.value })}
                    className="h-12 w-full cursor-pointer bg-white border border-black rounded-none p-1 focus:outline-2 focus:outline-offset-2 focus:outline-black"
                  />
                </Row>
                <Row label="Background color">
                  <input
                    type="color"
                    value={activeTheme.backgroundColor}
                    onChange={(e) => update({ backgroundColor: e.target.value })}
                    className="h-12 w-full cursor-pointer bg-white border border-black rounded-none p-1 focus:outline-2 focus:outline-offset-2 focus:outline-black"
                  />
                </Row>
              </div>

              {/* Divider */}
              <hr className="border-black" />

              {/* Action buttons */}
              <div className="flex flex-col gap-3">
                {/* Save as custom */}
                {!savingName ? (
                  <Button
                    type="button"
                    onClick={() => setSavingName(true)}
                    className={BTN_BLACK}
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
                      className={`${INPUT} placeholder:text-[rgba(0,0,0,0.6)]`}
                    />
                    <Button
                      type="button"
                      onClick={handleSaveCustom}
                      className={BTN_BLACK}
                    >
                      Save
                    </Button>
                    <Button
                      type="button"
                      onClick={() => {
                        setSavingName(false);
                        setCustomName('');
                      }}
                      className={BTN_WHITE}
                    >
                      Cancel
                    </Button>
                  </div>
                )}

                {!DEFAULT_THEMES.some(t => t.id === activeTheme.id) && <>
                  <Button variant="outline" onClick={() => { const name = window.prompt('Rename theme', activeTheme.name); if (name?.trim()) update({ name: name.trim() }); }} className={`${BTN_WHITE} [&>svg]:size-4`}><Pencil/>Rename</Button>
                  <Button variant="outline" onClick={() => { if (window.confirm(`Delete “${activeTheme.name}”?`)) dispatch({ type: 'DELETE_THEME', payload: { id: activeTheme.id } }); }} className={`${BTN_WHITE} [&>svg]:size-4`}><Trash2/>Delete</Button>
                </>}

                {/* Reset to preset */}
                <Button
                  type="button"
                  onClick={handleResetToPreset}
                  className={BTN_WHITE}
                >
                  Reset to preset
                </Button>
              </div>
            </div>
          )}
        </section>

        {/* ---------------------------------------------------------------- */}
        {/* 3. Live preview */}
        {/* ---------------------------------------------------------------- */}
        <section className="min-w-0 flex flex-col gap-3">
          <h2 className="text-[18px] font-bold text-black">Live preview · {activeTheme.name}</h2>
          <DesignPreview theme={activeTheme} chapter={[...state.chapters].sort((a,b) => a.order-b.order)[0]} title={state.frontMatter.title} author={state.frontMatter.penName || state.frontMatter.author} />
        </section>
      </div>
    </div>
  );
}