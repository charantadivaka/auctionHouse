import { NextRequest, NextResponse } from 'next/server';
import { GUEST_ONLY_PATHS, isProtectedPath } from '@/lib/auth-routes';

interface DecodedTokenPayload {
  sub?: string;
  role?: string;
  type?: string;
  exp?: number;
}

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

function buildRedirectUrl(request: NextRequest, pathAndQuery: string): URL {
  const rawProto = request.headers.get('x-forwarded-proto')?.split(',')[0]?.trim().toLowerCase();
  const protocol =
    rawProto === 'https' || rawProto === 'http'
      ? rawProto
      : request.nextUrl.protocol.replace(':', '') || 'http';

  const rawHost = (request.headers.get('x-forwarded-host') || request.headers.get('host') || '')
    .split(',')[0]
    .trim();
  const isSafeHost =
    /^[a-z0-9.-]+(?::\d{1,5})?$/i.test(rawHost) ||
    /^\[[0-9a-f:]+\](?::\d{1,5})?$/i.test(rawHost);

  if (rawHost && isSafeHost) {
    return new URL(pathAndQuery, `${protocol}://${rawHost}`);
  }
  return new URL(pathAndQuery, request.url);
}

export function middleware(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const token = request.cookies.get('token')?.value;
  const refreshToken = request.cookies.get('refreshToken')?.value;
  const hasSessionHint = request.cookies.get('auth_session')?.value === '1';

  const payload = token ? decodeJwtPayload(token) : null;
  const hasAccessStructure = Boolean(payload?.sub && payload?.type === 'access');
  const isUnexpired = Boolean(
    hasAccessStructure && (!payload?.exp || payload.exp * 1000 > Date.now()),
  );

  if (isProtectedPath(pathname)) {
    if (!hasAccessStructure && !refreshToken && !hasSessionHint) {
      const loginUrl = buildRedirectUrl(request, '/login');
      loginUrl.searchParams.set('redirect', `${pathname}${search}`);
      return NextResponse.redirect(loginUrl);
    }

    if ((pathname === '/admin' || pathname.startsWith('/admin/')) && hasAccessStructure && payload?.role !== 'admin') {
      return NextResponse.redirect(buildRedirectUrl(request, '/'));
    }

    return NextResponse.next();
  }

  if (
    GUEST_ONLY_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`)) &&
    isUnexpired &&
    !request.nextUrl.searchParams.has('error')
  ) {
    return NextResponse.redirect(buildRedirectUrl(request, '/dashboard'));
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|_next/static|_next/image|favicon.ico|.*\\..*).*)'],
};
