import { describe, expect, it } from 'vitest';
import { recognize } from './recognize';
import { PROJECT_BASE, treeSource } from './testing';

describe('recognize', () => {
  it('accepts a folder holding pack-src/pack.json, even without the yml files', async () => {
    expect(await recognize(treeSource([...PROJECT_BASE]))).toBeNull();
    expect(await recognize(treeSource(['pack-src/pack.json']))).toBeNull();
  });

  it('spots a picked pack-src folder, by its pack.json or by its name', async () => {
    expect(await recognize(treeSource(['pack.json'], 'whatever'))).toBe('pack-src');
    expect(await recognize(treeSource(['pack-src/items/a/texture.png'], 'pack-src'))).toBe('pack-src');
  });

  it('refuses an unrelated folder, and a pack-src without pack.json', async () => {
    expect(await recognize(treeSource([], 'Downloads'))).toBe('unrelated');
    expect(await recognize(treeSource(['pack-src/items/a/texture.png', 'src/main/resources/items.yml']))).toBe('unrelated');  });
});
