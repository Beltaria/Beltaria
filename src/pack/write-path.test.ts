import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { parseWritePath } from './write-path';

describe('parseWritePath', () => {
  it.each([
    ['', /Empty/],
    ['/etc/x', /start with "\/"/],
    ['a\\b', /backslash/],
    ['../x', /"\.\." segment/],
    ['a/../../x', /"\.\." segment/],
    ['C:/x', /drive letter/],
    ['c:x', /drive letter/],
    ['a/b\u0000.yml', /control character/],
    ['a\nb', /control character/],
    ['a\u007f', /control character/],
    ['a//b', /empty segment/],
    ['a/', /empty segment/],
    ['./a', /"\." segment/],
    ['a/./b', /"\." segment/],
  ])('refuses %j', (path, reason) => {
    const r = parseWritePath(path);
    expect(r.ok).toBe(false);
    expect(!r.ok && r.problem).toMatch(reason);
  });

  it.each(['pack-src/pack.json', 'a', 'a/..b/c', '...', 'é/日本.yml', 'ab:c'])('accepts %j', (path) => {
    const r = parseWritePath(path);
    expect(r.ok).toBe(true);
    expect(r.ok && r.segments.join('/')).toBe(path);
  });

  it('an accepted path only has plain segments (property)', async () => {
    const unit = fc.constantFrom('a', 'Z', '.', '/', '\\', ':', '\u0000', '\n', 'é', ' ');
    await fc.assert(
      fc.property(fc.string({ unit, maxLength: 12 }), (path) => {
        const r = parseWritePath(path);
        if (!r.ok) return;
        for (const s of r.segments) {
          expect(s).not.toBe('');
          expect(s).not.toBe('.');
          expect(s).not.toBe('..');
        }
        // eslint-disable-next-line no-control-regex
        expect(path).not.toMatch(/^[A-Za-z]:|\\|^\/|[\u0000-\u001f]/);
      }),
    );
  });
});
