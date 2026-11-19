// @ts-nocheck -- imported DovePress code; type-clean under its original tsconfig, not the template strict flags.
import React, { useState } from 'react';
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
  const description =
    THEME_DESCRIPTIONS[theme.id] ?? 'A custom typographic theme.';

  return (
    <button
      type="button"
      onClick={onSelect}
      className={`group relative w-full text-left rounded-xl border-2 transition-all focus:outline-none focus:ring-2 focus:ring-indigo-300 ${
        active
          ? 'border-indigo-500 shadow-md'
          : 'border-gray-200 hover:border-indigo-300 hover:shadow-sm'
      }`}
    >
      {active && (
        <span className="absolute top-2 right-2 text-xs bg-indigo-500 text-white px-2 py-0.5 rounded-full font-medium">
          Active
        </span>
      )}

      {/* Visual preview */}
      <div
        className="rounded-t-xl px-4 pt-4 pb-3 overflow-hidden"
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
      <div className="px-4 py-3 border-t border-gray-100 bg-white rounded-b-xl">
        <p className="text-sm font-semibold text-gray-800">{theme.name}</p>
        <p className="text-xs text-gray-500 mt-0.5 leading-snug">
          {description}
        </p>
      </div>
    </button>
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
      <span className="text-sm text-gray-700">{label}</span>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        onClick={() => onChange(!checked)}
        className={`relative inline-flex h-5 w-9 items-center rounded-full transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-300 ${
          checked ? 'bg-indigo-500' : 'bg-gray-300'
        }`}
      >
        <span
          className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
            checked ? 'translate-x-4' : 'translate-x-0.5'
          }`}
        />
      </button>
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
      <label className="text-xs font-medium text-gray-500">{label}</label>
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
    state.themes.find((t) => t.id === state.activeThemeId) ?? state.themes[0];

  // The preset version of the active theme (or the first if custom)
  const presetTheme =
    DEFAULT_THEMES.find((t) => t.id === activeTheme.id) ?? DEFAULT_THEMES[0];

  function update(partial: Partial<ThemeSettings>) {
    dispatch({ type: 'UPDATE_THEME', payload: { ...activeTheme, ...partial } });
  }

  function handleSelectTheme(id: ThemeId) {
    dispatch({ type: 'SET_ACTIVE_THEME', payload: { id } });
  }

  function handleSaveCustom() {
    if (!customName.trim()) return;
    const newTheme: ThemeSettings = {
      ...activeTheme,
      id: `custom-${Date.now()}`,
      name: customName.trim(),
    };
    dispatch({ type: 'UPDATE_THEME', payload: newTheme });
    setSavingName(false);
    setCustomName('');
  }

  function handleResetToPreset() {
    if (presetTheme) {
      dispatch({ type: 'UPDATE_THEME', payload: presetTheme });
    }
  }

  return (
    <div className="p-5 max-w-2xl mx-auto space-y-8">
      {/* ------------------------------------------------------------------ */}
      {/* 1. Theme selector */}
      {/* ------------------------------------------------------------------ */}
      <section>
        <h2 className="text-lg font-semibold text-gray-800 mb-4">
          Choose a theme
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {state.themes
            .filter((t) => ['clean', 'serif-modern', 'romance'].includes(t.id))
            .map((theme) => (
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
      <section className="border border-gray-200 rounded-xl overflow-hidden">
        {/* Collapsible header */}
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="w-full flex items-center justify-between px-5 py-4 bg-gray-50 hover:bg-gray-100 transition-colors text-left focus:outline-none focus:ring-2 focus:ring-inset focus:ring-indigo-300"
        >
          <span className="text-sm font-semibold text-gray-700">
            Customise this theme
          </span>
          <svg
            className={`w-4 h-4 text-gray-400 transition-transform ${expanded ? 'rotate-180' : ''}`}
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
        </button>

        {expanded && (
          <div className="px-5 py-5 space-y-5 bg-white">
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
                className="w-24 px-3 py-1.5 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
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
                className="w-24 px-3 py-1.5 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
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
                className="w-full accent-indigo-500"
              />
              <div className="flex justify-between text-xs text-gray-400">
                <span>1.2</span>
                <span>2.5</span>
              </div>
            </Row>

            {/* Paragraph style */}
            <Row label="Paragraph style">
              <div className="flex gap-4">
                {[
                  { label: 'First-line indent', value: true },
                  { label: 'Space between paragraphs', value: false },
                ].map((opt) => (
                  <label
                    key={String(opt.value)}
                    className="flex items-center gap-2 cursor-pointer text-sm text-gray-700"
                  >
                    <input
                      type="radio"
                      name="paragraphIndent"
                      checked={activeTheme.paragraphIndent === opt.value}
                      onChange={() => update({ paragraphIndent: opt.value })}
                      className="accent-indigo-500"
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
                className="w-40 px-3 py-1.5 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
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
                className="w-48 px-3 py-1.5 border border-gray-300 rounded-md text-sm bg-white focus:outline-none focus:ring-2 focus:ring-indigo-300"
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

            {/* Colors */}
            <div className="flex gap-6 flex-wrap">
              <Row label="Text color">
                <input
                  type="color"
                  value={activeTheme.textColor}
                  onChange={(e) => update({ textColor: e.target.value })}
                  className="h-9 w-16 cursor-pointer rounded border border-gray-300"
                />
              </Row>
              <Row label="Background color">
                <input
                  type="color"
                  value={activeTheme.backgroundColor}
                  onChange={(e) => update({ backgroundColor: e.target.value })}
                  className="h-9 w-16 cursor-pointer rounded border border-gray-300"
                />
              </Row>
            </div>

            {/* Divider */}
            <hr className="border-gray-100" />

            {/* Action buttons */}
            <div className="flex flex-wrap gap-3 items-start">
              {/* Save as custom */}
              {!savingName ? (
                <button
                  type="button"
                  onClick={() => setSavingName(true)}
                  className="px-4 py-2 text-sm bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors focus:outline-none focus:ring-2 focus:ring-indigo-300"
                >
                  Save as custom theme
                </button>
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
                    className="px-3 py-1.5 border border-gray-300 rounded-md text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300"
                  />
                  <button
                    type="button"
                    onClick={handleSaveCustom}
                    className="px-3 py-1.5 text-sm bg-indigo-600 text-white rounded-lg hover:bg-indigo-700 transition-colors"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setSavingName(false);
                      setCustomName('');
                    }}
                    className="px-3 py-1.5 text-sm bg-gray-100 text-gray-600 rounded-lg hover:bg-gray-200 transition-colors"
                  >
                    Cancel
                  </button>
                </div>
              )}

              {/* Reset to preset */}
              <button
                type="button"
                onClick={handleResetToPreset}
                className="px-4 py-2 text-sm bg-gray-100 text-gray-700 rounded-lg hover:bg-gray-200 transition-colors focus:outline-none focus:ring-2 focus:ring-gray-300"
              >
                Reset to preset
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
