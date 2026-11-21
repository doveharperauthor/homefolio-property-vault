import { describe, it, expect } from 'vitest';
import {
  validateIsbn,
  formatIsbn,
  generateCopyrightMarkdown,
  type CopyrightConfig,
} from '../dovepress/copyrightGenerator';

const RIGHTS = 'All rights reserved.';
const MORAL =
  'The author asserts the moral right to be identified as the author of this work.';
const AI =
  'No part of this publication may be used for training artificial intelligence systems without the express written permission of the copyright holder.';
const FICTION =
  "This is a work of fiction. Names, characters, places, and incidents are either products of the author's imagination or used fictitiously. Any resemblance to actual persons, living or dead, or actual events is purely coincidental.";

function baseConfig(overrides: Partial<CopyrightConfig> = {}): CopyrightConfig {
  const base: CopyrightConfig = {
    year: 2026,
    authorName: 'Dove Harper',
    edition: 'First',
    imprintName: 'tiltedhAlo',
    publisherLocation: 'Oeiras, Portugal',
    websiteUrl: 'https://doveharperauthor.com',
    isbns: {
      ebook: '978-3-16-148410-0',
      paperback: '978-1-2345-6789-7',
      hardcover: '978-0-306-40615-7',
      audiobook: '979-1-2345-6789-6',
    },
    disclaimers: {
      fiction: true,
      moralRights: true,
      aiTrainingProhibited: true,
      allRightsReserved: true,
    },
    credits: { coverDesigner: 'Jane Doe', editor: 'John Smith' },
  };
  return {
    ...base,
    ...overrides,
    isbns: { ...base.isbns, ...(overrides.isbns ?? {}) },
    disclaimers: { ...base.disclaimers, ...(overrides.disclaimers ?? {}) },
    credits: { ...base.credits, ...(overrides.credits ?? {}) },
  };
}

const blankOptionals = (): CopyrightConfig =>
  baseConfig({
    edition: '',
    imprintName: '',
    publisherLocation: '',
    websiteUrl: '',
    isbns: { ebook: '', paperback: '', hardcover: '', audiobook: '' },
    credits: { coverDesigner: '', editor: '', interiorFormatting: '' },
  });

const countOf = (haystack: string, needle: string): number =>
  haystack.split(needle).length - 1;

describe('validateIsbn', () => {
  it('accepts valid ISBN-13 values with and without separators', () => {
    expect(validateIsbn('978-3-16-148410-0')).toBe(true);
    expect(validateIsbn('9783161484100')).toBe(true);
    expect(validateIsbn('978 3 16 148410 0')).toBe(true);
  });

  it('accepts valid ISBN-10 values including a trailing X', () => {
    expect(validateIsbn('0-306-40615-2')).toBe(true);
    expect(validateIsbn('0-8044-2957-X')).toBe(true);
  });

  it('accepts empty and whitespace-only values', () => {
    expect(validateIsbn('')).toBe(true);
    expect(validateIsbn('   ')).toBe(true);
  });

  it('rejects bad checksums, wrong lengths and stray letters', () => {
    expect(validateIsbn('978-3-16-148410-1')).toBe(false);
    expect(validateIsbn('0-306-40615-3')).toBe(false);
    expect(validateIsbn('12345')).toBe(false);
    expect(validateIsbn('978-3-16-14841A-0')).toBe(false);
  });
});

describe('formatIsbn', () => {
  it('hyphenates a 13-digit ISBN as 3-1-4-4-1 regardless of input separators', () => {
    expect(formatIsbn('978 3-16-148410-0')).toBe('978-3-1614-8410-0');
    expect(formatIsbn('9783161484100')).toBe('978-3-1614-8410-0');
    expect(formatIsbn('9791234567896')).toBe('979-1-2345-6789-6');
  });

  it('strips separators from a 10-digit ISBN without hyphenating', () => {
    expect(formatIsbn('0-306-40615-2')).toBe('0306406152');
    expect(formatIsbn('0 8044 2957 X')).toBe('080442957X');
  });

  it('leaves other lengths as the stripped string', () => {
    expect(formatIsbn('12-345')).toBe('12345');
    expect(formatIsbn('')).toBe('');
  });

  it('is stable when applied twice', () => {
    for (const raw of ['978 3-16-148410-0', '0-306-40615-2', '9791234567896']) {
      const once = formatIsbn(raw);
      expect(formatIsbn(once)).toBe(once);
    }
  });
});

describe('generateCopyrightMarkdown', () => {
  it('produces the exact full copyright page', () => {
    const output = generateCopyrightMarkdown('Blood Nectar', baseConfig());
    expect(output).toBe(
      `Blood Nectar
Copyright © 2026 by Dove Harper
All rights reserved.
The author asserts the moral right to be identified as the author of this work.
No part of this publication may be used for training artificial intelligence systems without the express written permission of the copyright holder.
This is a work of fiction. Names, characters, places, and incidents are either products of the author's imagination or used fictitiously. Any resemblance to actual persons, living or dead, or actual events is purely coincidental.
First edition
Published by tiltedhAlo, Oeiras, Portugal
https://doveharperauthor.com
eBook ISBN: 978-3-1614-8410-0
Paperback ISBN: 978-1-2345-6789-7
Hardcover ISBN: 978-0-3064-0615-7
Audiobook ISBN: 979-1-2345-6789-6
Cover design by Jane Doe
Edited by John Smith
Interior formatting by DovePress`,
    );
  });

  it('omits every notice when all disclaimers are disabled', () => {
    const output = generateCopyrightMarkdown(
      'Blood Nectar',
      baseConfig({
        disclaimers: {
          fiction: false,
          moralRights: false,
          aiTrainingProhibited: false,
          allRightsReserved: false,
        },
      }),
    );
    expect(output).not.toContain(RIGHTS);
    expect(output).not.toContain(MORAL);
    expect(output).not.toContain(AI);
    expect(output).not.toContain(FICTION);
    expect(output.split('\n')).toEqual([
      'Blood Nectar',
      'Copyright © 2026 by Dove Harper',
      'First edition',
      'Published by tiltedhAlo, Oeiras, Portugal',
      'https://doveharperauthor.com',
      'eBook ISBN: 978-3-1614-8410-0',
      'Paperback ISBN: 978-1-2345-6789-7',
      'Hardcover ISBN: 978-0-3064-0615-7',
      'Audiobook ISBN: 979-1-2345-6789-6',
      'Cover design by Jane Doe',
      'Edited by John Smith',
      'Interior formatting by DovePress',
    ]);
  });

  it('uses each exact ISBN label exactly once', () => {
    const output = generateCopyrightMarkdown('Blood Nectar', baseConfig());
    expect(countOf(output, 'eBook ISBN:')).toBe(1);
    expect(countOf(output, 'Paperback ISBN:')).toBe(1);
    expect(countOf(output, 'Hardcover ISBN:')).toBe(1);
    expect(countOf(output, 'Audiobook ISBN:')).toBe(1);
  });

  it('emits no labels or empty lines when optional fields are empty', () => {
    const output = generateCopyrightMarkdown('Blood Nectar', blankOptionals());
    expect(output).not.toContain('ISBN:');
    expect(output).not.toContain('Published by');
    expect(output).not.toContain('https://');
    for (const line of output.split('\n')) {
      expect(line.trim().length).toBeGreaterThan(0);
    }
  });

  it('never leaks undefined/null, blank lines or a trailing newline', () => {
    const output = generateCopyrightMarkdown('Blood Nectar', blankOptionals());
    expect(output).not.toContain('undefined');
    expect(output).not.toContain('null');
    expect(output).not.toContain('\n\n');
    expect(output.endsWith('\n')).toBe(false);
    expect(output.split('\n')).toEqual([
      'Blood Nectar',
      'Copyright © 2026 by Dove Harper',
      RIGHTS,
      MORAL,
      AI,
      FICTION,
      'Interior formatting by DovePress',
    ]);
  });

  it('handles edition suffixes and a blank edition', () => {
    const first = generateCopyrightMarkdown('T', baseConfig({ edition: 'First' }));
    expect(first.split('\n')).toContain('First edition');

    const second = generateCopyrightMarkdown(
      'T',
      baseConfig({ edition: 'Second edition' }),
    );
    expect(second.split('\n')).toContain('Second edition');
    expect(second).not.toContain('Second edition edition');

    const none = generateCopyrightMarkdown('T', baseConfig({ edition: '   ' }));
    expect(none.split('\n').some((l) => /edition/i.test(l))).toBe(false);
  });

  it('falls back for blank title and author', () => {
    const output = generateCopyrightMarkdown('   ', baseConfig({ authorName: '   ' }));
    const lines = output.split('\n');
    expect(lines[0]).toBe('Untitled');
    expect(lines[1]).toBe('Copyright © 2026 by The Author');
  });

  it('honours an interior formatting override and defaults when blank', () => {
    const custom = generateCopyrightMarkdown(
      'T',
      baseConfig({ credits: { interiorFormatting: 'Acme Press' } }),
    );
    expect(custom.split('\n')).toContain('Interior formatting by Acme Press');
    expect(custom.split('\n').at(-1)).toBe('Interior formatting by Acme Press');

    const blank = generateCopyrightMarkdown(
      'T',
      baseConfig({ credits: { interiorFormatting: '   ' } }),
    );
    expect(blank.split('\n').at(-1)).toBe('Interior formatting by DovePress');
    expect(blank).not.toContain('Acme Press');
  });

  it('keeps ISBN lines in fixed order and skips unset formats', () => {
    const output = generateCopyrightMarkdown(
      'T',
      baseConfig({ isbns: { ebook: '', hardcover: '' } }),
    );
    expect(output).toContain('Paperback ISBN: 978-1-2345-6789-7');
    expect(output).toContain('Audiobook ISBN: 979-1-2345-6789-6');
    expect(output).not.toContain('eBook ISBN:');
    expect(output).not.toContain('Hardcover ISBN:');
    expect(output.indexOf('Paperback ISBN:')).toBeLessThan(
      output.indexOf('Audiobook ISBN:'),
    );
  });
});
