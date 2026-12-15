/**
 * Escape `%`, `_`, and `\` before wrapping a user-supplied string in SQL LIKE/ILIKE wildcards.
 */
export function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}
