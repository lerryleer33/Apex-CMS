import { AuthScreen } from './context/AuthContext';

/**
 * Canonical SPA routes. Add new routes here so the resolver,
 * pushState navigation, and popstate handling all stay in sync.
 */
export type AppRoute = AuthScreen | 'not-found';

/** Canonical path for each route. */
export const PATHS: Record<AppRoute, string> = {
  landing: '/',
  login: '/login',
  register: '/register',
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
  { pattern: /^\/dashboard\/?$/, to: 'studio' },
  { pattern: /^\/admin\/?$/, to: 'studio' },
  { pattern: /^\/cms\/?$/, to: 'studio' },
  { pattern: /^\/home\/?$/, to: 'landing' },
  { pattern: /^\/welcome\/?$/, to: 'landing' }
];

/** Resolve a URL pathname (plus optional hash) to an app route. */
export function resolveRoute(pathname: string, hash = ''): AppRoute {
  const path = pathname.replace(/\/+$/, '') || '/';

  switch (path) {
    case '/':
      return 'landing';
    case '/login':
      return 'login';
    case '/register':
      return 'register';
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
