import { useEffect, useId, useState } from 'react';
import { Check, ChevronsUpDown, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { TITLE_FONT_RECOMMENDATIONS, BODY_FONT_RECOMMENDATIONS } from '../themes';
import { ALL_FONTS, loadFont } from '../fontCatalog';

interface FontPickerProps { value: string; onChange: (font: string) => void; label: string; type: 'title' | 'body' }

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
  return <div className="min-w-0">
    <label id={id} className="block text-xs font-medium text-muted-foreground mb-1">{label}</label>
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild><Button variant="outline" role="combobox" aria-expanded={open} aria-labelledby={id} className="w-full justify-between" style={{ fontFamily: `"${value}"` }}><span className="truncate">{value}</span><ChevronsUpDown /></Button></PopoverTrigger>
      <PopoverContent align="start" className="w-[var(--radix-popover-trigger-width)] min-w-64 max-w-[calc(100vw-32px)] p-0">
        <div className="flex items-center gap-2 border-b p-3"><Search className="size-4 text-muted-foreground shrink-0"/><input aria-label={`Search ${label.toLowerCase()}s`} placeholder="Search fonts…" value={search} onChange={e => setSearch(e.target.value)} className="w-full min-w-0 bg-transparent text-sm outline-none" onKeyDown={e => { if (e.key === 'ArrowDown') { e.preventDefault(); e.currentTarget.closest('[data-slot]')?.querySelector<HTMLButtonElement>('[role=option]')?.focus(); } }}/></div>
        <div role="listbox" aria-label={label} className="max-h-[min(360px,55vh)] overflow-y-auto">
          {groups.map(group => group.fonts.length > 0 && <div key={group.label}><div className="sticky top-0 bg-muted px-3 py-2 text-xs text-muted-foreground font-semibold">{group.label}</div>{group.fonts.map(font => <Button key={font} variant="ghost" role="option" aria-selected={font === value} onClick={() => select(font)} className="w-full h-11 justify-between rounded-none px-3 text-lg font-normal" style={{ fontFamily: `"${font}"` }} onKeyDown={e => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); const options = Array.from(e.currentTarget.closest('[role=listbox]')?.querySelectorAll<HTMLButtonElement>('[role=option]') ?? []); options[options.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus(); } }}><span className="truncate">{font}</span>{font === value && <Check className="size-4 shrink-0"/>}</Button>)}</div>)}
          {groups.every(group => group.fonts.length === 0) && <p className="p-4 text-sm text-muted-foreground">No fonts found.</p>}
        </div>
      </PopoverContent>
    </Popover>
  </div>;
}
