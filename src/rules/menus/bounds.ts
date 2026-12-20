// Bounds on untrusted YAML. js-yaml shares the value behind an alias, so a few lines of anchors can
// stand for a tree with billions of nodes; walking such a value (compare, print) would hang the page.
import { isMap } from '../ores/values';

/** Most values a menu block may hold before the screen refuses to walk it. */
export const MAX_MENU_NODES = 20000;

/** Whether walking `v` visits at most `limit` values (aliases counted each time they are met). */
export function withinNodes(v: unknown, limit: number = MAX_MENU_NODES): boolean {
  let budget = limit;
  const stack: unknown[] = [v];
  while (stack.length > 0) {
    const cur = stack.pop();
    if (--budget < 0) return false;
    if (Array.isArray(cur)) for (const x of cur as readonly unknown[]) stack.push(x);
    else if (isMap(cur)) for (const k of Object.keys(cur)) stack.push(cur[k]);
  }
  return true;
}
