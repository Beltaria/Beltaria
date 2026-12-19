/** "0 élément", "1 élément", "564 éléments": French keeps 0 and 1 singular. */
export const countLabel = (n: number): string => `${String(n)} ${n > 1 ? 'éléments' : 'élément'}`;
