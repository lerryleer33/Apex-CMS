import type { AuthScreen } from './context/AuthContext';

/**
 * Canonical SPA routes. Add new routes here so the resolver,
 * pushState navigation, and popstate handling all stay in sync.
 */
export type AppRoute = AuthScreen | 'not-found';

/** Canonical path for each route. */
export const PATHS: Record<AppRoute, string> = {
  landing: '/',
  docs: '/docs',
  login: '/login',
  register: '/register',
  // Password recovery: /forgot-password asks for a single-use link, and
  // /reset-password?token=... spends it. The token rides in the query string,
  // which the resolver deliberately ignores.
  forgot: '/forgot-password',
  reset: '/reset-password',
  verify: '/verify-email',
  // OAuth callback: the provider redirects here, then the SPA exchanges the
  // one-time code in the URL fragment for a session.
  oauth: '/oauth/callback',
  authorize: '/oauth/authorize',
  studio: '/studio',
  'not-found': '/404'
};

/**
 * Legacy/deprecated paths that map to canonical routes.
 * Visitors hitting these are gracefully redirected.
 */
const LEGACY_ROUTES: { pattern: RegExp; to: AppRoute }[] = [
  // Old hash-based entry points
  { pattern: /^\/#\/login\/?$/, to: 'login' },
  { pattern: /^\/#\/register\/?$/, to: 'register' },
  { pattern: /^\/#\/studio\/?$/, to: 'studio' },
  // Alternative spellings / old flat paths
  { pattern: /^\/signin\/?$/, to: 'login' },
  { pattern: /^\/sign-in\/?$/, to: 'login' },
  { pattern: /^\/signup\/?$/, to: 'register' },
  { pattern: /^\/sign-up\/?$/, to: 'register' },
  { pattern: /^\/registration\/?$/, to: 'register' },
  { pattern: /^\/forgot\/?$/, to: 'forgot' },
  { pattern: /^\/password\/forgot\/?$/, to: 'forgot' },
  { pattern: /^\/reset\/?$/, to: 'reset' },
  { pattern: /^\/password\/reset\/?$/, to: 'reset' },
  { pattern: /^\/password-reset\/?$/, to: 'reset' },
  { pattern: /^\/dashboard\/?$/, to: 'studio' },
  { pattern: /^\/admin\/?$/, to: 'studio' },
  { pattern: /^\/cms\/?$/, to: 'studio' },
  { pattern: /^\/home\/?$/, to: 'landing' },
  { pattern: /^\/welcome\/?$/, to: 'landing' }
];

/** Resolve a URL pathname (plus optional hash) to an app route. */
export function resolveRoute(pathname: string, hash = ''): AppRoute {
  const path = pathname.replace(/\/+$/, '') || '/';

  if (/^\/docs(?:\/[a-z0-9-]+)?$/.test(path)) return 'docs';

  switch (path) {
    case '/':
      return 'landing';
    case '/login':
      return 'login';
    case '/register':
      return 'register';
    case '/forgot-password':
      return 'forgot';
    case '/reset-password':
      return 'reset';
    case '/verify-email':
      return 'verify';
    case '/oauth/callback':
      return 'oauth';
    case '/oauth/authorize':
      return 'authorize';
    case '/studio':
      return 'studio';
  }

  // Legacy hash routes, e.g. "/#/login"
  if (hash) {
    for (const legacy of LEGACY_ROUTES) {
      if (legacy.pattern.test(pathname + hash)) {
        return legacy.to;
      }
    }
  }

  // Legacy flat paths
  for (const legacy of LEGACY_ROUTES) {
    if (legacy.pattern.test(path)) {
      return legacy.to;
    }
  }

  return 'not-found';
}
