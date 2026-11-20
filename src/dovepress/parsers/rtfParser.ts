// Minimal RTF -> Markdown: CP1252 byte decode, group state stack, bold/italic markers.
export function parseRtfText(buffer: ArrayBuffer): string {
  const src = new TextDecoder('windows-1252').decode(new Uint8Array(buffer));
  let dec = new TextDecoder('windows-1252');
  let out = '', bold = false, italic = false, brk = false, depth = 0, skip = 0, i = 0;
  const stack: [boolean, boolean][] = [];
  const order: string[] = []; // open markers in opening order ('b' | 'i')
  const mark = (k: string) => (k === 'b' ? '**' : '*');
  const closeAll = () => { for (const k of [...order].reverse()) out += mark(k); };
  const put = (t: string) => {
    if (!t) return;
    if (brk) { out += '\n\n'; for (const k of order) out += mark(k); brk = false; }
    out += t;
  };
  const set = (nb: boolean, ni: boolean) => {
    for (const [k, on] of [['b', nb], ['i', ni]] as [string, boolean][]) {
      if ((k === 'b' ? bold : italic) === on) continue;
      if (k === 'b') bold = on; else italic = on;
      const at = order.indexOf(k); if (at >= 0) order.splice(at, 1);
      if (on) order.push(k);
      if (!brk) out += mark(k); // while a break is pending, markers reopen after it
    }
  };
  while (i < src.length) {
    const c = src.charAt(i);
    if (c === '{') { stack.push([bold, italic]); depth++; i++; continue; }
    if (c === '}') {
      const st = stack.pop(); depth--;
      if (skip && depth < skip) skip = 0;
      if (st && !skip) set(st[0], st[1]);
      i++; continue;
    }
    if (c !== '\\') { i++; if (!skip && c !== '\n' && c !== '\r') put(c); continue; }
    i++;
    const n = src.charAt(i);
    if (!/[a-zA-Z]/.test(n)) { // control symbol
      i++;
      if (skip) continue;
      if (n === "'") {
        const v = parseInt(src.slice(i, i + 2), 16); i += 2;
        if (!Number.isNaN(v)) put(dec.decode(new Uint8Array([v & 0xff])));
      } else if (n === '\\' || n === '{' || n === '}') put(n);
      else if (n === '~') put('\u00a0');
      else if (n === '*') skip = depth; // \* destination: drop rest of group
      continue; // \- and others emit nothing
    }
    let j = i; while (j < src.length && /[a-zA-Z]/.test(src.charAt(j))) j++;
    const w = src.slice(i, j); i = j;
    let num = '';
    if (src.charAt(i) === '-' || src.charAt(i) === '+') { num += src.charAt(i); i++; }
    while (src.charAt(i) >= '0' && src.charAt(i) <= '9') { num += src.charAt(i); i++; }
    if (src.charAt(i) === ' ') i++; // delimiter space is consumed
    if (skip) continue;
    const v = num === '' || num === '+' || num === '-' ? 1 : parseInt(num, 10);
    if (w === 'b') set(v !== 0, italic);
    else if (w === 'i') set(bold, v !== 0);
    else if (w === 'par' || w === 'line') {
      if (!brk && out.replace(/[*\s]/g, '')) { closeAll(); brk = true; }
    } else if (w === 'tab') put(' ');
    else if (w === 'u') {
      put(String.fromCodePoint(v < 0 ? v + 65536 : v));
      if (src.charAt(i) === '\\' && src.charAt(i + 1) === "'") i += 4;
      else if (i < src.length && !'{}\\'.includes(src.charAt(i))) i++;
    } else if (w === 'ansicpg') {
      dec = new TextDecoder(v === 28591 || v === 8859 ? 'iso-8859-1' : 'windows-1252');
    } else if (w === 'fonttbl' || w === 'colortbl' || w === 'stylesheet' || w === 'info') {
      skip = depth; // ignore destination and its contents
    }
  }
  if (!brk) closeAll();
  return out.replace(/\n{3,}/g, '\n\n').trim();
}