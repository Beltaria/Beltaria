import { describe, expect, it } from 'vitest';
import { HOME_PATH, ROUTES, findRoute, hrefOf } from './routes';
import { pathFromHash } from './useHashPath';
import { groupBySection } from './shell/groupBySection';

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
    expect(pages).toHaveLength(9);
  });

  it('finds routes by path and builds their hash', () => {
    const items = findRoute('/items');
    expect(items?.label).toBe('Items');
    expect(items && hrefOf(items)).toBe('#/items');
    expect(findRoute('/nope')).toBeUndefined();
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
