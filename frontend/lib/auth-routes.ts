export const PROTECTED_PREFIXES = [
  '/dashboard',
  '/watchlist',
  '/notifications',
  '/auctions/create',
  '/admin',
];

export const AUCTION_EDIT_PATTERN = /^\/auctions\/[^/]+\/edit(?:\/|$)/;

export const GUEST_ONLY_PATHS = ['/login', '/register'];

export function isProtectedPath(pathname: string): boolean {
  return (
    PROTECTED_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    ) || AUCTION_EDIT_PATTERN.test(pathname)
  );
}
