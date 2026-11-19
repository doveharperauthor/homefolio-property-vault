import { useEffect, useId, useState } from 'react';
import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TITLE_FONT_RECOMMENDATIONS, BODY_FONT_RECOMMENDATIONS } from '../themes';
import { ALL_FONTS, loadFont } from '../fontCatalog';

interface FontPickerProps { value: string; onChange: (font: string) => void; label: string; type: 'title' | 'body' }

const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black focus-visible:ring-0!';
const MUTED = 'text-[rgba(0,0,0,0.6)]';

export function FontPicker({ value, onChange, label, type }: FontPickerProps) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const id = useId();
  const recommendations = type === 'title' ? TITLE_FONT_RECOMMENDATIONS : BODY_FONT_RECOMMENDATIONS;
  useEffect(() => { loadFont(value); }, [value]);
  useEffect(() => { if (open) ALL_FONTS.forEach(loadFont); else setSearch(''); }, [open]);
  const matches = (font: string) => font.toLowerCase().includes(search.toLowerCase());
  const groups = [
    { label: 'Recommended fonts', fonts: recommendations.filter(matches) },
    { label: 'All fonts', fonts: ALL_FONTS.filter(font => !recommendations.includes(font) && matches(font)) },
  ];
  const select = (font: string) => { onChange(font); setOpen(false); };
  return <div className="min-w-0 flex flex-col gap-2">
    <label id={id} className="block text-[15px] font-bold text-black">{label}</label>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button variant="outline" role="combobox" aria-expanded={open} aria-labelledby={id} className={`w-full h-auto! justify-between gap-3 bg-white! text-black! border border-black! rounded-none! shadow-none! transition-none! px-4! py-4! text-[15px]! font-bold! hover:bg-white! hover:opacity-80 disabled:opacity-40 ${FOCUS}`} style={{ fontFamily: `"${value}"` }}><span className="truncate">{value}</span><ChevronsUpDown className="size-4 shrink-0" /></Button></PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-64 max-w-[calc(100vw-32px)] p-0 bg-white! text-black border border-black! rounded-none! shadow-none! animate-none! duration-0! data-[state=open]:animate-none! data-[state=closed]:animate-none!">
        <div className="flex items-center gap-3 border-b border-black p-4"><Search className={`size-4 shrink-0 ${MUTED}`}/><input aria-label={`Search ${label.toLowerCase()}s`} placeholder="Search fonts…" value={search} onChange={e => setSearch(e.target.value)} className="w-full min-w-0 bg-transparent text-[15px] text-black outline-none placeholder:text-[rgba(0,0,0,0.6)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-black" onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); e.currentTarget.closest('[data-slot]')?.querySelector<HTMLButtonElement>('[role=option]')?.focus(); } }}/></div>
        <div role="listbox" aria-label={label} className="max-h-[min(360px,55vh)] overflow-y-auto bg-white">
          {groups.map(group => group.fonts.length > 0 && <div key={group.label}><div className="sticky top-0 bg-white border-b border-black px-4 py-3 text-[15px] text-black font-bold">{group.label}</div>{group.fonts.map(font => <Button key={font} variant="ghost" role="option" aria-selected={font === value} onClick={() => select(font)} className={`w-full h-auto! min-h-11 justify-between gap-3 rounded-none! px-4! py-3! text-[16px]! font-normal! bg-white! text-black! shadow-none! transition-none! hover:bg-white! hover:opacity-70 disabled:opacity-40 ${FOCUS}`} style={{ fontFamily: `"${font}"` }} onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const options = Array.from(e.currentTarget.closest('[role=listbox]')?.querySelectorAll<HTMLButtonElement>('[role=option]') ?? []); options[options.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus(); } }}><span className="truncate">{font}</span>{font === value && <Check className="size-4 shrink-0"/>}</Button>)}</div>)}
          {groups.every(group => group.fonts.length === 0) && <p className={`p-4 text-[15px] ${MUTED}`}>No fonts found.</p>}
        </div>
      </PopoverContent>
    </Popover>
  </div>;
}