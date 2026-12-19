import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { entryNameProblem } from './entry-name';

describe('entryNameProblem', () => {
  it.each([
    ['', /Empty/],
    ['/etc/passwd', /start with "\/"/],
    ['a\\b', /backslash/],
    ['C:\\x', /backslash/],
    ['../x', /"\.\." segment/],
    ['a/../x', /"\.\." segment/],
    ['a/..', /"\.\." segment/],
  ])('refuses %j', (name, reason) => {
    expect(entryNameProblem(name)).toMatch(reason);
  });

  it.each(['a', 'a/b.png', 'dir/', 'a/..b/c', '...', 'é/日本'])('accepts %j', (name) => {
    expect(entryNameProblem(name)).toBeNull();
  });

  it('refuses any name holding a ".." segment, wherever it sits (property)', async () => {
    const seg = fc.string({ unit: fc.constantFrom(...'ab._-'.split('')), minLength: 1, maxLength: 4 });
    await fc.assert(
      fc.property(fc.array(seg, { maxLength: 4 }), fc.array(seg, { maxLength: 4 }), (before, after) => {
        expect(entryNameProblem([...before, '..', ...after].join('/'))).not.toBeNull();
      }),
    );
  });
});
