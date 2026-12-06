import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

const STATIC_OR_INTERNAL_PREFIXES = ['/_next', '/api', '/opengraph-image', '/twitter-image'];
const HAS_FILE_EXTENSION = /\.[a-zA-Z0-9]+$/;

/**
 * Normalizes mixed-case or uppercase page URLs to canonical lowercase routes
 * (HTTP 308) for Google SEO, while preserving case-sensitive query parameters.
 */
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    STATIC_OR_INTERNAL_PREFIXES.some((prefix) => pathname.startsWith(prefix)) ||
    HAS_FILE_EXTENSION.test(pathname)
  ) {
    return NextResponse.next();
  }

  const lowerPathname = pathname.toLowerCase();
  if (pathname !== lowerPathname) {
    const redirectUrl = request.nextUrl.clone();
    redirectUrl.pathname = lowerPathname;
    return NextResponse.redirect(redirectUrl, 308);
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'],
};
