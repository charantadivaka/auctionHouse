import { NextRequest, NextResponse } from 'next/server';

interface DecodedTokenPayload {
  sub?: string;
  role?: string;
  type?: string;
  exp?: number;
}

const PROTECTED_PREFIXES = ['/dashboard', '/watchlist', '/notifications', '/auctions/create', '/admin'];
const AUCTION_EDIT_PATTERN = /^\/auctions\/[^/]+\/edit(?:\/|$)/;
const GUEST_ONLY_PATHS = ['/login', '/register'];

function decodeJwtPayload(token: string): DecodedTokenPayload | null {
  try {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const base64Url = parts[1];
    const base64 = base64Url.replace(/-/g, '+').replace(/_/g, '/');
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), '=');
    const json = atob(padded);
    return JSON.parse(json) as DecodedTokenPayload;
  } catch {
    return null;
  }
}

function isProtectedPath(pathname: string): boolean {
  return (
    PROTECTED_PREFIXES.some(
      (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
    ) || AUCTION_EDIT_PATTERN.test(pathname)
  );
}

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const token = request.cookies.get('token')?.value;
  const refreshToken = request.cookies.get('refreshToken')?.value;

  const payload = token ? decodeJwtPayload(token) : null;
  const hasAccessStructure = Boolean(payload?.sub && payload?.type === 'access');
  const isUnexpired = Boolean(
    hasAccessStructure && (!payload?.exp || payload.exp * 1000 > Date.now()),
  );

  if (isProtectedPath(pathname)) {
    if (!hasAccessStructure && !refreshToken) {
      const loginUrl = new URL('/login', request.url);
      loginUrl.searchParams.set('redirect', `${pathname}${search}`);
      return NextResponse.redirect(loginUrl);
    }

    if ((pathname === '/admin' || pathname.startsWith('/admin/')) && hasAccessStructure && payload?.role !== 'admin') {
      return NextResponse.redirect(new URL('/', request.url));
    }

    return NextResponse.next();
  }

  if (
    GUEST_ONLY_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`)) &&
    isUnexpired &&
    !request.nextUrl.searchParams.has('error')
  ) {
    return NextResponse.redirect(new URL('/dashboard', request.url));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)'],
};
