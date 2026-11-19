import { useState, useRef, useEffect, useCallback } from 'react';
import {
  TITLE_FONT_RECOMMENDATIONS,
  BODY_FONT_RECOMMENDATIONS,
} from '../themes';

interface FontPickerProps {
  value: string;
  onChange: (font: string) => void;
  label: string;
  type: 'title' | 'body';
}

const ALL_GOOGLE_FONTS: string[] = [
  'Abril Fatface',
  'Alegreya',
  'Alegreya Sans',
  'Arvo',
  'Bitter',
  'Cabin',
  'Cinzel',
  'Cormorant Garamond',
  'Crimson Text',
  'DM Serif Display',
  'EB Garamond',
  'Fjalla One',
  'Frank Ruhl Libre',
  'Fraunces',
  'GFS Didot',
  'Gentium Book Basic',
  'IBM Plex Serif',
  'Inconsolata',
  'Josefin Sans',
  'Karla',
  'Lato',
  'Libre Baskerville',
  'Libre Franklin',
  'Lora',
  'Merriweather',
  'Montserrat',
  'Neuton',
  'Noto Serif',
  'Open Sans',
  'Oswald',
  'PT Serif',
  'Philosopher',
  'Playfair Display',
  'Poppins',
  'Raleway',
  'Roboto',
  'Roboto Slab',
  'Rufina',
  'Source Serif 4',
  'Spectral',
  'Tinos',
  'Unna',
  'Vollkorn',
  'Yeseva One',
  'Zilla Slab',
];

const loadedFonts = new Set<string>();

function loadGoogleFont(font: string): void {
  if (loadedFonts.has(font)) return;
  loadedFonts.add(font);
  const family = font.replace(/ /g, '+');
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = `https://fonts.googleapis.com/css2?family=${family}:wght@400;700&display=swap`;
  document.head.appendChild(link);
}

export function FontPicker({ value, onChange, label, type }: FontPickerProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  const recommendations =
    type === 'title' ? TITLE_FONT_RECOMMENDATIONS : BODY_FONT_RECOMMENDATIONS;

  const handleSelect = useCallback(
    (font: string) => {
      loadGoogleFont(font);
      onChange(font);
      setOpen(false);
    },
    [onChange]
  );

  useEffect(() => {
    if (!open) return;
    function handleClickOutside(e: MouseEvent) {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [open]);

  return (
    <div className="relative" ref={containerRef}>
      <label className="block text-xs font-medium text-gray-500 mb-1">
        {label}
      </label>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full flex items-center justify-between px-3 py-2 bg-white border border-gray-300 rounded-md text-sm text-gray-800 hover:border-gray-400 focus:outline-none focus:ring-2 focus:ring-indigo-300"
        style={{ fontFamily: value }}
      >
        <span>{value}</span>
        <svg
          className={`w-4 h-4 text-gray-400 transition-transform ${open ? 'rotate-180' : ''}`}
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

      {open && (
        <div className="absolute z-50 mt-1 w-full max-h-72 overflow-y-auto bg-white border border-gray-200 rounded-md shadow-lg">
          {/* Recommended fonts */}
          <div className="px-3 py-1.5 text-xs font-semibold text-gray-400 bg-gray-50 sticky top-0 border-b border-gray-100">
            — Recommended fonts —
          </div>
          {recommendations.map((font) => (
            <button
              key={font}
              type="button"
              onClick={() => handleSelect(font)}
              className={`w-full text-left px-3 py-2 text-sm hover:bg-indigo-50 hover:text-indigo-700 transition-colors ${
                font === value ? 'bg-indigo-50 text-indigo-700 font-medium' : 'text-gray-800'
              }`}
              style={{ fontFamily: font }}
            >
              {font}
            </button>
          ))}

          {/* Divider */}
          <div className="px-3 py-1.5 text-xs font-semibold text-gray-400 bg-gray-50 sticky border-y border-gray-100">
            — All Google Fonts (common) —
          </div>

          {/* All fonts */}
          {ALL_GOOGLE_FONTS.map((font) => (
            <button
              key={font}
              type="button"
              onClick={() => handleSelect(font)}
              className={`w-full text-left px-3 py-2 text-sm hover:bg-indigo-50 hover:text-indigo-700 transition-colors ${
                font === value ? 'bg-indigo-50 text-indigo-700 font-medium' : 'text-gray-800'
              }`}
              style={{ fontFamily: font }}
            >
              {font}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
