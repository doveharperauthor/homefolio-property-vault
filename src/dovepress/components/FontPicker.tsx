import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TITLE_FONT_RECOMMENDATIONS, BODY_FONT_RECOMMENDATIONS } from '../themes';
import { ALL_FONTS, getAllAvailableFonts, loadFont } from '../fontCatalog';
import { getCustomFontFamilies } from '../customFontCatalog';
import { useAppDispatch, useAppState } from '../store';
import { importFontFilesWithToasts } from './FontManager';

interface FontPickerProps { value: string; onChange: (font: string) => void; label: string; type: 'title' | 'body' }

export function FontPicker({ value, onChange, label, type }: FontPickerProps) {
  const state = useAppState();
  void state.customFontsVersion;
  const dispatch = useAppDispatch();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const id = useId();
  const recommendations = type === 'title' ? TITLE_FONT_RECOMMENDATIONS : BODY_FONT_RECOMMENDATIONS;
  useEffect(() => { void loadFont(value); }, [value]);
  useEffect(() => { if (open) getAllAvailableFonts().forEach((font) => { void loadFont(font); }); else setSearch(''); }, [open]);
  const matches = (font: string) => font.toLowerCase().includes(search.toLowerCase());
  const customFonts = getCustomFontFamilies().filter(matches);
  const groups = [
    ...(customFonts.length > 0 ? [{ label: 'Custom / Imported Fonts', fonts: customFonts }] : []),
    { label: 'Recommended fonts', fonts: recommendations.filter(matches) },
    { label: 'All fonts', fonts: ALL_FONTS.filter(font => !recommendations.includes(font) && matches(font)) },
  ];
  const select = (font: string) => { onChange(font); setOpen(false); };
  const importFiles = (input: HTMLInputElement) => {
    const files = input.files ? Array.from(input.files) : [];
    void importFontFilesWithToasts(files, dispatch).finally(() => { input.value = ''; });
  };
  return <div className="min-w-0">
    <label id={id} className="mb-2 block text-[15px] font-bold text-black dark:text-white">{label}</label>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button variant="outline" role="combobox" aria-expanded={open} aria-labelledby={id} className="h-auto w-full justify-between gap-3 rounded-none border border-black dark:border-white bg-white dark:bg-black px-4 py-3 text-[16px] font-normal text-black dark:text-white shadow-none transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2 disabled:opacity-40" style={{ fontFamily: `"${value}"` }}><span className="truncate">{value}</span><ChevronsUpDown className="shrink-0 text-black dark:text-white" /></Button></PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-64 max-w-[calc(100vw-32px)] animate-none rounded-none border border-black dark:border-white bg-white dark:bg-black p-0 text-black dark:text-white shadow-none transition-none">
        <div className="flex items-center gap-3 border-b border-black dark:border-white bg-white dark:bg-black p-4"><Search className="size-4 shrink-0 text-black dark:text-white"/><input aria-label={`Search ${label.toLowerCase()}s`} placeholder="Search fonts…" value={search} onChange={e => setSearch(e.target.value)} className="w-full min-w-0 bg-transparent text-[15px] text-black dark:text-white outline-none transition-none placeholder:text-[rgba(0,0,0,0.6)] dark:placeholder:text-[rgba(255,255,255,0.6)] focus:[outline:2px_solid_#000000] dark:focus:[outline:2px_solid_#FFFFFF] focus:outline-offset-2" onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); e.currentTarget.closest('[data-slot]')?.querySelector<HTMLButtonElement>('[role=option]')?.focus(); } }}/></div>
        <div className="border-b border-black dark:border-white bg-white dark:bg-black p-4">
          <button type="button" onClick={() => fileInputRef.current?.click()} className="w-full rounded-none border border-black dark:border-white bg-black dark:bg-white px-4 py-2 text-[15px] font-bold text-white dark:text-black transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-2">[+ Import New Font]</button>
          <input ref={fileInputRef} type="file" multiple accept=".ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2" aria-label="Import font files" className="hidden" onChange={e => importFiles(e.currentTarget)} />
        </div>
        <div role="listbox" aria-label={label} className="max-h-[min(360px,55vh)] overflow-y-auto bg-white dark:bg-black">
          {groups.map(group => group.fonts.length > 0 && <div key={group.label}><div className="sticky top-0 border-b border-black dark:border-white bg-white dark:bg-black px-4 py-2 text-[15px] font-bold text-black dark:text-white">{group.label}</div>{group.fonts.map(font => <Button key={font} variant="ghost" role="option" aria-selected={font === value} onClick={() => select(font)} className="h-11 w-full justify-between gap-3 rounded-none border-0 bg-white dark:bg-black px-4 text-lg font-normal text-black dark:text-white shadow-none transition-none hover:opacity-70 focus-visible:ring-0 focus-visible:[outline:2px_solid_#000000] dark:focus-visible:[outline:2px_solid_#FFFFFF] focus-visible:outline-offset-[-2px] disabled:opacity-40" style={{ fontFamily: `"${font}"` }} onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const options = Array.from(e.currentTarget.closest('[role=listbox]')?.querySelectorAll<HTMLButtonElement>('[role=option]') ?? []); options[options.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus(); } }}><span className="truncate">{font}</span>{font === value && <Check className="size-4 shrink-0 text-black dark:text-white"/>}</Button>)}</div>)}
          {groups.every(group => group.fonts.length === 0) && <p className="p-4 text-[15px] text-[rgba(0,0,0,0.6)] dark:text-[rgba(255,255,255,0.6)]">No fonts found.</p>}
        </div>
      </PopoverContent>
    </Popover>
  </div>;
}