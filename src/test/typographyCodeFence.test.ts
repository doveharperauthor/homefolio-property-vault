import { describe, it, expect } from 'vitest';
import { cleanTypographicText } from '../dovepress/typographyCleaner';

describe('typography cleaner: code fences and inline code', () => {
  it('leaves a fenced code body byte-identical', () => {
    const input = ['```ruby', 'puts "hi" -- x...', 'a = 1-2', 'x  =  "y"', '```'].join('\n');
    const r = cleanTypographicText(input);
    expect(r.text).toBe(input);
    expect(r.changes).toBe(0);
  });

  it('leaves a bare ``` fence body unchanged', () => {
    const input = ['```', 'a -- "b"...', '1-2  3', '```'].join('\n');
    const r = cleanTypographicText(input);
    expect(r.text).toBe(input);
    expect(r.changes).toBe(0);
  });

  it('polishes prose before and after a code fence', () => {
    const before = 'He said "go"...';
    const after = 'She said "stop"...';
    const input = [before, '```js', 'var a = "x"...;', '```', after].join('\n');
    const r = cleanTypographicText(input);
    expect(r.text).toBe(
      ['He said “go”…', '```js', 'var a = "x"...;', '```', 'She said “stop”…'].join('\n'),
    );
    expect(r.changes).toBe(
      cleanTypographicText(before).changes + cleanTypographicText(after).changes,
    );
    expect(r.changes).toBeGreaterThan(0);
  });

  it('polishes the body of a verse fence', () => {
    const input = ['```verse', '"Roses," she said...', '```'].join('\n');
    const r = cleanTypographicText(input);
    expect(r.text).toBe(['```verse', '“Roses,” she said…', '```'].join('\n'));
    expect(r.changes).toBeGreaterThan(0);
  });

  it('polishes the body of a letter fence', () => {
    const input = ['```letter', 'Dear Sam,', 'It\'s "fine"', '```'].join('\n');
    const r = cleanTypographicText(input);
    expect(r.text).toBe(['```letter', 'Dear Sam,', 'It’s “fine”', '```'].join('\n'));
  });

  it('keeps a single-backtick inline span literal and polishes the prose around it', () => {
    const r = cleanTypographicText('Use `puts "hi"` to say "hello"...');
    expect(r.text).toBe('Use `puts "hi"` to say “hello”…');
    expect(r.changes).toBe(5);
  });

  it('keeps a double-backtick span containing a backtick literal', () => {
    const r = cleanTypographicText('See ``a `b` "c" -- d...`` then "e"');
    expect(r.text).toBe('See ``a `b` "c" -- d...`` then “e”');
    expect(r.changes).toBe(2);
  });

  it('keeps double spaces inside an inline span', () => {
    const r = cleanTypographicText('Run `a  b` now');
    expect(r.text).toBe('Run `a  b` now');
    expect(r.changes).toBe(0);
  });

  it('treats an unmatched backtick as literal text', () => {
    const r = cleanTypographicText('a ` b "c"');
    expect(r.text).toBe('a ` b “c”');
  });

  it('leaves the tail of an unclosed code fence untouched', () => {
    const input = ['Wait...', '```ruby', 'puts "a" -- b...', 'x = 1-2'].join('\n');
    const r = cleanTypographicText(input);
    expect(r.text).toBe(['Wait…', '```ruby', 'puts "a" -- b...', 'x = 1-2'].join('\n'));
    expect(r.changes).toBe(3);
  });

  it('leaves a fence opener with dashes in the info string unchanged', () => {
    const input = ['```c--x', 'a -- b', '```'].join('\n');
    const r = cleanTypographicText(input);
    expect(r.text).toBe(input);
    expect(r.changes).toBe(0);
  });

  it('requires a closer at least as long as the opener', () => {
    const input = ['````md', '```', '```verse', 'say "x"...', '````', 'After...'].join('\n');
    const r = cleanTypographicText(input);
    expect(r.text).toBe(['````md', '```', '```verse', 'say "x"...', '````', 'After…'].join('\n'));
    expect(r.changes).toBe(3);
  });

  it('does not switch to narrative when ```verse appears inside a code fence', () => {
    const input = ['```text', '```verse', '"quote"...', '```', 'ok'].join('\n');
    const r = cleanTypographicText(input);
    expect(r.text).toBe(input);
    expect(r.changes).toBe(0);
  });

  // Opus review (Round 29): renderer-parity regressions.
  it('does not polish code after an unclosed narrative opener (Opus finding 1)', () => {
    const input = ['```verse', '````ruby', 'puts "x"', '````', '```letter', 'Dear "Ann"', '```'].join('\n');
    const r = cleanTypographicText(input);
    expect(r.text).toBe(
      ['```verse', '````ruby', 'puts "x"', '````', '```letter', 'Dear “Ann”', '```'].join('\n'),
    );
    expect(r.changes).toBe(2);
  });

  it('adopts a longer fence run where the renderer abandons the first opener (Opus finding 2)', () => {
    const input = ['```text', '````ruby', 'puts "a"', '```', 'puts "b"', '````'].join('\n');
    const r = cleanTypographicText(input);
    expect(r.text).toBe(input);
    expect(r.changes).toBe(0);
  });

  it('does not throw on a literal placeholder inside a code span (Opus finding 3)', () => {
    const input = '`a\u00010\u0001b` and "c"';
    let r: ReturnType<typeof cleanTypographicText> | undefined;
    expect(() => {
      r = cleanTypographicText(input);
    }).not.toThrow();
    expect(r?.text).toBe('`a\u00010\u0001b` and “c”');
  });

  // Opus follow-up (Round 29): escaped-backtick parity with markdownInline scan().
  it('polishes prose between escaped backticks', () => {
    expect(cleanTypographicText("\\`don't\\`").text).toBe("\\`don’t\\`");
  });

  it('protects a real span that starts right after an escaped backtick', () => {
    const input = "\\```it's``";
    expect(cleanTypographicText(input).text).toBe(input);
  });

  it('treats a backtick after a double backslash as escaped (backslash is never escaped)', () => {
    expect(cleanTypographicText("\\\\`it's`").text).toBe("\\\\`it’s`");
  });

  it('still closes a span at a backtick after a backslash', () => {
    expect(cleanTypographicText("`C:\\` and it's").text).toBe("`C:\\` and it’s");
  });

  it('protects code ending in a backslash', () => {
    const input = "`don't\\`";
    expect(cleanTypographicText(input).text).toBe(input);
  });

  it('keeps unescaped spans protected (regression)', () => {
    const input = "`don't` and ``it's``";
    expect(cleanTypographicText(input).text).toBe(input);
  });
});
