import { describe, expect, it } from 'vitest';
import { HOME_PATH, ROUTES, findRoute, hrefOf } from './routes';
import { pathFromHash } from './useHashPath';
import { groupBySection } from './shell/groupBySection';
import { CONTENT_TYPES } from '../src/pack/layout';
import { countLabel } from './pack/format';

describe('route table', () => {
  it('has 14 entries with unique paths, the home first', () => {
    expect(ROUTES).toHaveLength(14);
    expect(new Set(ROUTES.map((r) => r.path)).size).toBe(ROUTES.length);
    expect(ROUTES[0]?.path).toBe(HOME_PATH);
  });

  it('links each legacy tool page exactly once', () => {
    const pages = ROUTES.flatMap((r) => r.legacy.map((t) => t.href));
    expect(new Set(pages).size).toBe(pages.length);
    expect(pages.every((p) => /^\.\.\/[\w-]+\.html$/.test(p))).toBe(true);
    expect(pages).toHaveLength(7);
    expect(pages).not.toContain('../glyph-checker.html');
    expect(pages).not.toContain('../rank-generator.html');
  });

  it('marks the built screens', () => {
    const built = ROUTES.filter((r) => r.built).map((r) => r.path);
    expect(built).toEqual(['/sprites', '/armor', '/ores', '/glyphs', '/sounds', '/menus', '/export']);
  });

  it('gives each content folder of the pack to exactly one screen', () => {
    const folders = ROUTES.flatMap((r) => (r.folder ? [r.folder] : []));
    expect([...folders].sort()).toEqual(CONTENT_TYPES.map((t) => t.folder).sort());
  });

  it('finds routes by path and builds their hash', () => {
    const items = findRoute('/items');
    expect(items?.label).toBe('Items');
    expect(items && hrefOf(items)).toBe('#/items');
    expect(findRoute('/nope')).toBeUndefined();
  });
});

describe('countLabel', () => {
  it.each([
    [0, '0 élément'],
    [1, '1 élément'],
    [2, '2 éléments'],
    [564, '564 éléments'],
    [1200, '1200 éléments'],
  ])('%d -> %j', (n, label) => {
    expect(countLabel(n)).toBe(label);
  });
});

describe('pathFromHash', () => {
  it.each([
    ['', '/'],
    ['#', '/'],
    ['#/', '/'],
    ['#/items', '/items'],
    ['#/unknown/deep', '/unknown/deep'],
  ])('%j -> %j', (hash, path) => {
    expect(pathFromHash(hash)).toBe(path);
  });
});

describe('groupBySection', () => {
  it('groups the navigation in table order: no section, Créer, Contenu, Sortie', () => {
    const groups = groupBySection(ROUTES);
    expect(groups.map((g) => g.section)).toEqual([null, 'Créer', 'Contenu', 'Sortie']);
    expect(groups.flatMap((g) => g.routes)).toEqual(ROUTES);
  });

  it('starts a new group when a section comes back after another one', () => {
    const [a, b] = ROUTES.slice(1, 3) as [typeof ROUTES[number], typeof ROUTES[number]];
    expect(groupBySection([a, b, a]).map((g) => g.routes.length)).toEqual([1, 1, 1]);
  });
});
