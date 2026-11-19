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
      className={`group relative block h-auto p-0 whitespace-normal w-full text-left rounded-lg border-2 transition-all focus:outline-none focus:ring-2 focus:ring-ring ${
        active
          ? 'border-border shadow-md'
          : 'border-border hover:border-border hover:shadow-sm'
      }`}
    >
      {active && (
        <span className="absolute top-2 right-2 text-xs bg-primary text-primary-foreground px-2 py-0.5 rounded-full font-medium">
          Active
        </span>
      )}

      {/* Visual preview */}
      <div
        className="rounded-t-lg px-4 pt-4 pb-3 overflow-hidden"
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

      {/* Card footer */}
      <div className="px-4 py-3 border-t border-border bg-background rounded-b-lg">
        <p className="text-sm font-semibold text-foreground">{theme.name}</p>
        <p className="text-xs text-muted-foreground mt-0.5 leading-snug">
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
    <label className="flex items-center justify-between cursor-pointer">
      <span className="text-sm text-foreground">{label}</span>
      <Switch aria-label={label} checked={checked} onCheckedChange={onChange} />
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
    <div className="flex flex-col gap-1">
      <label className="text-xs font-medium text-muted-foreground">{label}</label>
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
    <div className="h-full overflow-y-auto p-5"><div className="max-w-6xl mx-auto space-y-6">
      {/* ------------------------------------------------------------------ */}
      {/* 1. Theme selector */}
      {/* ------------------------------------------------------------------ */}
      <section>
        <h2 className="text-lg font-semibold text-foreground mb-4">
          Choose a theme
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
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

      {/* ------------------------------------------------------------------ */}
      {/* 2. Custom theme builder */}
      {/* ------------------------------------------------------------------ */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] gap-6 items-start"><section className="min-w-0">
        {/* Collapsible header */}
        <Button
          type="button"
          variant="secondary"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="w-full h-auto flex items-center justify-between px-5 py-4 bg-muted hover:bg-muted transition-colors text-left focus:outline-none focus:ring-2 focus:ring-inset focus:ring-ring"
        >
          <span className="text-sm font-semibold text-foreground">
            Customise this theme
          </span>
          <svg
            className={`w-4 h-4 text-muted-foreground transition-transform ${expanded ? 'rotate-180' : ''}`}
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
          <div className="px-5 py-5 space-y-5 bg-background">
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
                className="w-24 px-3 py-1.5 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring"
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
                className="w-24 px-3 py-1.5 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring"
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
                className="w-full accent-primary"
              />
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>1.2</span>
                <span>2.5</span>
              </div>
            </Row>

            {/* Paragraph style */}
            <Row label="Paragraph style">
              <div className="flex flex-wrap gap-4">
                {[
                  { label: 'First-line indent', value: true },
                  { label: 'Space between paragraphs', value: false },
                ].map((opt) => (
                  <label
                    key={String(opt.value)}
                    className="flex items-center gap-2 cursor-pointer text-sm text-foreground"
                  >
                    <input
                      type="radio"
                      name="paragraphIndent"
                      checked={activeTheme.paragraphIndent === opt.value}
                      onChange={() => update({ paragraphIndent: opt.value })}
                      className="accent-primary"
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
                className="w-40 px-3 py-1.5 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring"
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
                className="w-48 px-3 py-1.5 border border-border rounded-md text-sm bg-background focus:outline-none focus:ring-2 focus:ring-ring"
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
            <div className="grid grid-cols-2 gap-3">
              {(['marginTop', 'marginBottom', 'marginLeft', 'marginRight'] as const).map(key => <Row key={key} label={`${key.replace('margin', '')} margin (px)`}><input aria-label={`${key.replace('margin', '')} margin`} type="number" min={0} max={120} value={activeTheme[key]} onChange={e => update({ [key]: Math.max(0, Math.min(120, Number(e.target.value))) })} className="w-full border rounded-md px-3 py-2 text-sm" /></Row>)}
            </div>
            {/* Colors */}
            <div className="flex gap-6 flex-wrap">
              <Row label="Text color">
                <input
                  type="color"
                  value={activeTheme.textColor}
                  onChange={(e) => update({ textColor: e.target.value })}
                  className="h-9 w-16 cursor-pointer rounded border border-border"
                />
              </Row>
              <Row label="Background color">
                <input
                  type="color"
                  value={activeTheme.backgroundColor}
                  onChange={(e) => update({ backgroundColor: e.target.value })}
                  className="h-9 w-16 cursor-pointer rounded border border-border"
                />
              </Row>
            </div>

            {/* Divider */}
            <hr className="border-border" />

            {/* Action buttons */}
            <div className="flex flex-wrap gap-3 items-start">
              {/* Save as custom */}
              {!savingName ? (
                <Button
                  type="button"
                  onClick={() => setSavingName(true)}
                  className="px-4 py-2 text-sm bg-primary text-primary-foreground rounded-lg hover:bg-primary transition-colors focus:outline-none focus:ring-2 focus:ring-ring"
                >
                  Save as custom theme
                </Button>
              ) : (
                <div className="flex items-center gap-2 flex-wrap">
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
                    className="px-3 py-1.5 border border-border rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                  />
                  <Button
                    type="button"
                    onClick={handleSaveCustom}
                    className="px-3 py-1.5 text-sm bg-primary text-primary-foreground rounded-lg hover:bg-primary transition-colors"
                  >
                    Save
                  </Button>
                  <Button
                    type="button"
                    onClick={() => {
                      setSavingName(false);
                      setCustomName('');
                    }}
                    className="px-3 py-1.5 text-sm bg-muted text-muted-foreground rounded-lg hover:bg-muted transition-colors"
                  >
                    Cancel
                  </Button>
                </div>
              )}

              {!DEFAULT_THEMES.some(t => t.id === activeTheme.id) && <>
                <Button variant="outline" onClick={() => { const name = window.prompt('Rename theme', activeTheme.name); if (name?.trim()) update({ name: name.trim() }); }}><Pencil/>Rename</Button>
                <Button variant="outline" onClick={() => { if (window.confirm(`Delete “${activeTheme.name}”?`)) dispatch({ type: 'DELETE_THEME', payload: { id: activeTheme.id } }); }}><Trash2/>Delete</Button>
              </>}
              {/* Reset to preset */}
              <Button
                type="button"
                onClick={handleResetToPreset}
                className="px-4 py-2 text-sm bg-muted text-foreground rounded-lg hover:bg-muted transition-colors focus:outline-none focus:ring-2 focus:ring-ring"
              >
                Reset to preset
              </Button>
            </div>
          </div>
        )}
      </section>
      <section className="min-w-0 lg:sticky lg:top-0 space-y-3"><h2 className="text-sm font-semibold text-foreground">Live preview · {activeTheme.name}</h2><DesignPreview theme={activeTheme} chapter={[...state.chapters].sort((a,b) => a.order-b.order)[0]} title={state.frontMatter.title} author={state.frontMatter.penName || state.frontMatter.author} /></section>
      </div></div></div>
  );
}
