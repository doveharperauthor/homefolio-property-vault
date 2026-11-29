import { describe, expect, it, vi } from 'vitest';

vi.mock('jspdf', async () => {
  const { RecordingJsPDF } = await import('./helpers/recordingPdf');
  return { jsPDF: RecordingJsPDF };
});

import { jsPDF } from 'jspdf';
import { renderStyledParagraphs } from '../dovepress/export';
import type { RecordingJsPDF } from './helpers/recordingPdf';

type Opts = Parameters<typeof renderStyledParagraphs>[2];

function baseOpts(pageH = 648, doc?: ReturnType<typeof makeDoc>): Opts {
  return {
    x: 72, y: 72, maxWidth: 288, lineHeight: 12, pageH, margin: 72,
    bodyFont: 'Test', bodySize: 10, dropCaps: false,
    firstLineSmallCaps: false, paragraphIndent: false,
    sceneBreakOrnament: '***',
    finishPage: () => {},
    // The real app's newPage calls doc.addPage(); wire it so the recorder
    // tracks pages (a no-op newPage would leave every call on page 1).
    newPage: () => { if (doc) (doc as unknown as RecordingJsPDF).addPage(); },
  };
}

function makeDoc() {
  const doc = new jsPDF({ unit: 'pt', format: [432, 648] });
  return doc;
}

function recorder(doc: ReturnType<typeof makeDoc>): RecordingJsPDF {
  return doc as unknown as RecordingJsPDF;
}

const MARGIN_X = 72;
const BODY_RIGHT = 72 + 288 - 8;

const VERSE_TWO_LINES = [
  '```verse',
  'Roses are red in the garden',
  'Violets are blue by the gate',
  '```',
  '',
].join('\n');

const LONG_VERSE_LINE =
  'There is no reason this verse line should fit inside the narrow measure of a single row';

const CHAT = [
  '```chat',
  '< Are you coming tonight?',
  '> Yes, I will be there by eight.',
  '```',
  '',
].join('\n');

const QUOTE = [
  '> The quiet house remembers every footstep.',
  '> -- Jane Doe',
  '',
].join('\n');

function letterBody(lines: number): string {
  const body = Array.from(
    { length: lines },
    (_, i) => `This is body line number ${i + 1} of the letter.`,
  );
  return ['```letter', 'Dear Reader,', ...body, '```', ''].join('\n');
}

const MIXED = [
  '```verse',
  'Stanza line one here',
  'Stanza line two here',
  '```',
  '',
  'This is the plain paragraph that follows the stanza in the same flow.',
  '',
  '```chat',
  '< Incoming message from a friend',
  '> Outgoing reply to the friend',
  '```',
  '',
].join('\n');

describe('verse blocks', () => {
  it('centres every drawn stanza line on the same start x, right of the margin', () => {
    const doc = makeDoc();
    renderStyledParagraphs(doc, VERSE_TWO_LINES, baseOpts());
    const lines = recorder(doc).calls.text.filter((c) => /garden|gate/.test(c.text));

    expect(lines).toHaveLength(2);
    for (const line of lines) {
      expect(line.x).toBeGreaterThan(MARGIN_X);
    }
    expect(lines[0]?.x).toBeCloseTo(lines[1]?.x ?? 0, 5);
  });

  it('hangs a wrapped continuation 14pt right of the first line', () => {
    expect(LONG_VERSE_LINE.length).toBeGreaterThan(60);
    const doc = makeDoc();
    renderStyledParagraphs(doc, ['```verse', LONG_VERSE_LINE, '```', ''].join('\n'), baseOpts());

    const lines = recorder(doc).calls.text;
    expect(lines.length).toBeGreaterThanOrEqual(2);
    expect(lines[1]?.x).toBeCloseTo((lines[0]?.x ?? 0) + 14, 5);
  });

  it('breaks pages so that every drawn verse line fits its page', () => {
    const pageH = 200;
    const doc = makeDoc();
    const opts = baseOpts(pageH, doc);
    const stanza = Array.from({ length: 10 }, (_, i) => `Verse line number ${i + 1}`).join('\n');

    renderStyledParagraphs(doc, ['```verse', stanza, '```', ''].join('\n'), opts);
    const rec = recorder(doc);

    expect(rec.calls.addPage.length).toBeGreaterThanOrEqual(1);
    for (const call of rec.calls.text) {
      expect(call.y).toBeLessThanOrEqual(pageH - opts.margin);
    }
  });
});

describe('letter blocks', () => {
  it('draws the accent bar at x + 8 and the letter text at x + 18', () => {
    const doc = makeDoc();
    renderStyledParagraphs(doc, letterBody(4), baseOpts());
    const rec = recorder(doc);

    const bars = rec.calls.line.filter((l) => l.x1 === 80);
    expect(bars.length).toBeGreaterThanOrEqual(1);
    for (const bar of bars) {
      expect(bar.x2).toBe(80);
    }

    const body = rec.calls.text.find((c) => /Dear Reader/.test(c.text));
    expect(body).toBeDefined();
    expect(body?.x).toBe(90);
  });

  it('draws a bar segment on every page of a multi-page letter', () => {
    const doc = makeDoc();
    renderStyledParagraphs(doc, letterBody(30), baseOpts(200));
    const rec = recorder(doc);

    const bars = rec.calls.line.filter((l) => l.x1 === 80 && l.x2 === 80);
    expect(bars.length).toBeGreaterThanOrEqual(2);
  });
});

describe('chat blocks', () => {
  it('draws incoming bubbles as a left rect and outgoing bubbles flush right with white text', () => {
    const doc = makeDoc();
    renderStyledParagraphs(doc, CHAT, baseOpts());
    const rec = recorder(doc);

    const incomingRect = rec.calls.rect.find((r) => r.x === 80);
    expect(incomingRect).toBeDefined();
    const incomingText = rec.calls.text.find((c) => /coming tonight/.test(c.text));
    expect(incomingText).toBeDefined();
    expect(incomingText!.x).toBeGreaterThanOrEqual(80);
    expect(incomingText!.x).toBeLessThanOrEqual(80 + incomingRect!.w);

    const outgoingRect = rec.calls.rect.find((r) => Math.abs(r.x + r.w - BODY_RIGHT) < 0.001);
    expect(outgoingRect).toBeDefined();
    expect(
      rec.calls.setTextColor.some((c) => c[0] === 255 && c[1] === 255 && c[2] === 255),
    ).toBe(true);
  });

  it('moves a bubble that would overflow a small page onto the next page', () => {
    const doc = makeDoc();
    const longChat = [
      '```chat',
      '< Are you coming tonight?',
      '> Yes, I will be there by eight.',
      '< Perfect, see you then.',
      '> Bringing the red umbrella.',
      '< The fog is rolling in fast.',
      '> Almost there, two minutes.',
      '```',
      '',
    ].join('\n');
    renderStyledParagraphs(doc, longChat, baseOpts(200, doc));
    const rec = recorder(doc);

    expect(rec.calls.text.some((c) => c.page === 2)).toBe(true);
  });

  it('moves a bubble whole onto a fresh page when it fits there but not in the space left', () => {
    const doc = makeDoc();
    const chat = [
      '```chat',
      '< first one',
      '> ' + 'word '.repeat(18).trim(),
      '```',
      '',
    ].join('\n');
    renderStyledParagraphs(doc, chat, baseOpts(200, doc));
    const rec = recorder(doc);

    // One rect per bubble: the second bubble moved whole, it was not split.
    expect(rec.calls.rect.length).toBe(2);
    const firstText = rec.calls.text.find((c) => /first one/.test(c.text));
    expect(firstText?.page).toBe(1);
    const secondTexts = rec.calls.text.filter((c) => /word/.test(c.text));
    expect(secondTexts.length).toBeGreaterThanOrEqual(1);
    for (const call of secondTexts) {
      expect(call.page).toBe(2);
    }
  });

  it('splits an over-long bubble across pages instead of clipping it', () => {
    const doc = makeDoc();
    const words = Array.from({ length: 60 }, (_, i) => `w${String(i + 1).padStart(2, '0')}`).join(' ');
    const chat = ['```chat', `< ${words}`, '```', ''].join('\n');
    renderStyledParagraphs(doc, chat, baseOpts(200, doc));
    const rec = recorder(doc);

    // The bubble spans several pages: one rect chunk per page.
    expect(rec.calls.addPage.length).toBeGreaterThanOrEqual(2);
    expect(rec.calls.rect.length).toBeGreaterThanOrEqual(3);
    // Nothing is drawn past the bottom margin, box or text.
    for (const call of rec.calls.text) {
      expect(call.y).toBeLessThanOrEqual(200 - 72);
    }
    for (const rect of rec.calls.rect) {
      expect(rect.y + rect.h).toBeLessThanOrEqual(200 - 72);
    }
    // Every word of the message is drawn somewhere.
    const drawn = rec.drawn.map((d) => d.text).join(' ');
    for (let i = 1; i <= 60; i += 1) {
      expect(drawn).toContain(`w${String(i).padStart(2, '0')}`);
    }
  });

  it('does not loop or crash on a message of unbroken 60-char tokens', () => {
    const doc = makeDoc();
    const chat = [
      '```chat',
      `< ${'x'.repeat(60)} ${'y'.repeat(60)} ${'z'.repeat(60)} tail words here`,
      '```',
      '',
    ].join('\n');
    const endY = renderStyledParagraphs(doc, chat, baseOpts(200, doc));
    const rec = recorder(doc);

    expect(endY).toBeGreaterThan(72);
    expect(rec.calls.addPage.length).toBeGreaterThanOrEqual(1);
    expect(rec.calls.addPage.length).toBeLessThan(10);
    for (const call of rec.calls.text) {
      expect(call.y).toBeLessThanOrEqual(200 - 72);
    }
  });

  it('does not crash on an empty message and still draws the next one', () => {
    const doc = makeDoc();
    const chat = ['```chat', '< ', '> hello there', '```', ''].join('\n');
    const endY = renderStyledParagraphs(doc, chat, baseOpts());

    expect(endY).toBeGreaterThan(72);
    expect(recorder(doc).calls.text.some((c) => /hello there/.test(c.text))).toBe(true);
  });
});

describe('blockquote blocks', () => {
  it('draws the quote rule at x + 6, italic text and a right-aligned attribution', () => {
    const doc = makeDoc();
    renderStyledParagraphs(doc, QUOTE, baseOpts());
    const rec = recorder(doc);

    expect(rec.calls.line.some((l) => l.x1 === 78 && l.x2 === 78)).toBe(true);

    const quote = rec.calls.text.find((c) => /quiet house/.test(c.text));
    expect(quote).toBeDefined();
    const style =
      (quote as { fontStyle?: string }).fontStyle ??
      (quote as { style?: string }).style ??
      '';
    expect(style.toLowerCase()).toContain('italic');

    const attribution = rec.calls.text.find((c) => c.options?.align === 'right');
    expect(attribution).toBeDefined();
    expect(attribution!.text).toContain('Jane Doe');
    expect((attribution!.text.match(/\u2014/g) ?? []).length).toBe(1);
  });
});

describe('mixed content', () => {
  it('renders verse, paragraph and chat in one call and advances y', () => {
    const doc = makeDoc();
    const opts = baseOpts();
    const startY = opts.y;

    const endY = renderStyledParagraphs(doc, MIXED, opts);
    const rec = recorder(doc);

    expect(rec.calls.text.some((c) => /Stanza line one/.test(c.text))).toBe(true);
    // The paragraph tail draws word by word, so rejoin the drawn text.
    expect(rec.drawn.map((d) => d.text).join(' ')).toContain('plain paragraph');
    expect(rec.calls.rect.length).toBeGreaterThanOrEqual(1);
    expect(endY).toBeGreaterThan(startY);
  });
});

describe('scene-break blocks', () => {
  const BREAK_CONTENT = ['Opening paragraph.', '', '---', '', 'Closing paragraph.'].join('\n');

  it('prints the writer’s typed mark when no theme ornament is set', () => {
    const doc = makeDoc();
    renderStyledParagraphs(doc, BREAK_CONTENT, { ...baseOpts(), sceneBreakOrnament: '' });
    const rec = recorder(doc);

    expect(rec.calls.text.some((c) => c.text === '---')).toBe(true);
    expect(rec.calls.text.some((c) => c.text === '***')).toBe(false);
  });

  it('prints the theme ornament instead of the typed mark when one is set', () => {
    const doc = makeDoc();
    renderStyledParagraphs(doc, BREAK_CONTENT, { ...baseOpts(), sceneBreakOrnament: '◆' });
    const rec = recorder(doc);

    expect(rec.calls.text.some((c) => c.text === '◆')).toBe(true);
    expect(rec.calls.text.some((c) => c.text === '---')).toBe(false);
  });
});
