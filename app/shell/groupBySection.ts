import type { Route } from '../routes';

export interface NavGroup {
  readonly section: string | null;
  readonly routes: readonly Route[];
}

/** Consecutive routes sharing a section form one group, in table order. */
export function groupBySection(routes: readonly Route[]): readonly NavGroup[] {
  return routes.reduce<NavGroup[]>((groups, route) => {
    const last = groups.at(-1);
    if (last?.section === route.section) {
      return [...groups.slice(0, -1), { section: last.section, routes: [...last.routes, route] }];
    }
    return [...groups, { section: route.section, routes: [route] }];
  }, []);
}
