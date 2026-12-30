import { isAdminUser } from '@/lib/admin-user';
import { type NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@supabase/ssr';
import { getSupabaseAnonKey, getSupabaseUrl } from '@/lib/supabase/env';
import { formWidgetsEnabled } from '@/lib/form-widgets-enabled';
import { hasRouteAdminGuard } from '@/lib/admin-route-policy';

/** Embed script + bootstrap data — no session required. */
function isPublicEmbedPath(pathname: string, method: string): boolean {
  const upperMethod = method.toUpperCase();
  return (
    pathname === '/widget-manifest.json' ||
    pathname.startsWith('/api/embeds/widget/')
  ) && ['GET', 'HEAD', 'OPTIONS'].includes(upperMethod);
}

/** Client/embed critical alert intake (rate-limited in the route). */
function isPublicAlertPath(pathname: string, method: string): boolean {
  return pathname === '/api/v1/alerts' && ['POST', 'OPTIONS'].includes(method.toUpperCase());
}

/** Embed load timing beacon (rate-limited + host allowlisted in the route). */
function isPublicWidgetTimingPath(pathname: string, method: string): boolean {
  return pathname === '/api/v1/widget-timing' && method.toUpperCase() === 'POST';
}

/** Local Playwright harness — only when ENABLE_E2E_HARNESS=true. */
function isE2eHarnessPath(pathname: string): boolean {
  return (
    process.env.ENABLE_E2E_HARNESS === 'true' &&
    (pathname === '/e2e/harness' || pathname.startsWith('/e2e/harness/'))
  );
}

/**
 * Cross-origin widget data APIs: only GET/OPTIONS are public (domain allowlist
 * enforced in the route). Mutations on the same paths require admin auth.
 */
function isPublicEmbedDataApi(pathname: string, method: string): boolean {
  const m = method.toUpperCase();
  if (m !== 'GET' && m !== 'OPTIONS' && m !== 'HEAD') return false;

  return (
    pathname === '/api/v1/review-images' ||
    /^\/api\/v1\/widgets\/[^/]+$/.test(pathname) ||
    /^\/api\/v1\/widgets\/[^/]+\/reviews$/.test(pathname) ||
    /^\/api\/v1\/before-after-widgets\/[^/]+$/.test(pathname) ||
    (formWidgetsEnabled() && /^\/api\/v1\/form-widgets\/[^/]+$/.test(pathname)) ||
    (formWidgetsEnabled() && /^\/api\/forms\/[^/]+\/submit$/.test(pathname))
  );
}

/**
 * Public form-submission intake (POST only). Origin allowlist and rate
 * limiting are enforced inside the route.
 */
function isPublicFormSubmit(pathname: string, method: string): boolean {
  return (
    formWidgetsEnabled() && method.toUpperCase() === 'POST' &&
    /^\/api\/forms\/[^/]+\/submit$/.test(pathname)
  );
}

export async function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const method = request.method;

  const formSubmit = /^\/api\/forms\/[^/]+\/submit$/.test(pathname);
  const publicFormRead = /^\/api\/v1\/form-widgets\/[^/]+$/.test(pathname) &&
    request.nextUrl.searchParams.get('view') !== 'admin' &&
    ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
  if (!formWidgetsEnabled() && (formSubmit || publicFormRead)) {
    return NextResponse.json({ error: 'Not found' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  // Public embed reads must not pay the session refresh/auth setup cost. The
  // route handlers still perform origin admission and method validation.
  if (
    // Provider POSTs authenticate via the raw-body GHL signature in the handler.
    (pathname === '/api/integrations/ghl/webhooks' && method.toUpperCase() === 'POST') ||
    (pathname === '/api/form-delivery/process' && method.toUpperCase() === 'POST') ||
    (process.env.VERCEL_ENV === 'preview' && process.env.BBS_CACHE_PROBE === 'true' && pathname === '/api/embeds/widget/cache-probe/data.js' && method === 'POST') ||
    isPublicEmbedPath(pathname, method) ||
    (isPublicEmbedDataApi(pathname, method) && !(
      /^\/api\/v1\/form-widgets\/[^/]+$/.test(pathname) && request.nextUrl.searchParams.get('view') === 'admin'
    )) ||
    isPublicFormSubmit(pathname, method) ||
    isPublicAlertPath(pathname, method) ||
    isPublicWidgetTimingPath(pathname, method) ||
    isE2eHarnessPath(pathname)
  ) {
    return NextResponse.next({ request });
  }

  // These exact handlers call requireAdmin themselves, including session refresh.
  // Unknown routes/methods retain the fallback check below.
  if (hasRouteAdminGuard(pathname, method)) {
    const response = NextResponse.next({ request });
    response.headers.set('Cache-Control', 'private, no-store');
    return response;
  }

  let response = NextResponse.next({ request });
  function withSession(target: NextResponse) {
    response.cookies.getAll().forEach(cookie => target.cookies.set(cookie));
    for (const name of ['Cache-Control', 'Expires', 'Pragma']) {
      const value = response.headers.get(name);
      if (value) target.headers.set(name, value);
    }
    target.headers.set('Cache-Control', 'private, no-store');
    return target;
  }

  const supabase = createServerClient(getSupabaseUrl(), getSupabaseAnonKey(), {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet, headers) {
        cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
        Object.entries(headers).forEach(([name, value]) => response.headers.set(name, value));
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const isAuthenticated = isAdminUser(user);

  if (pathname === '/login' && isAuthenticated) {
    return withSession(NextResponse.redirect(new URL('/', request.url)));
  }

  if (pathname === '/login') {
    return response;
  }

  // Admin APIs: 401 JSON (do not redirect fetch callers to HTML login).
  if (pathname.startsWith('/api/')) {
    if (!isAuthenticated) {
      return withSession(NextResponse.json({ error: user ? 'Forbidden' : 'Unauthorized' }, { status: user ? 403 : 401 }));
    }
    return response;
  }

  if (!isAuthenticated) {
    const loginUrl = new URL('/login', request.url);
    return withSession(NextResponse.redirect(loginUrl));
  }

  return response;
}

export const config = {
  matcher: [
    '/((?!api/embeds/widget\\.js$|form-widget\\.js$|widget\\.js$|widget\\.[a-f0-9]{16}\\.js$|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
  ],
};
