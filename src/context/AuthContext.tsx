import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { UserProfile, UserRole, RolePermissions } from '../types';
import { resolveRoute } from '../routes';

export const PRESET_USERS: UserProfile[] = [
  {
    id: 'user_admin_alex',
    name: 'Alex Rivera',
    email: 'alex.rivera@cms-studio.io',
    role: 'Admin',
    avatar: 'AR',
    title: 'Lead Systems Architect',
    bio: 'Unrestricted administrative access: collection schemas, webhook routing, and full content deletion.'
  },
  {
    id: 'user_editor_elena',
    name: 'Elena Rostova',
    email: 'elena.rostova@cms-studio.io',
    role: 'Editor',
    avatar: 'ER',
    title: 'Senior Content Strategist',
    bio: 'Authoring & SEO access: can draft, publish, and delete content. Cannot delete collections or configure webhooks.'
  },
  {
    id: 'user_viewer_marcus',
    name: 'Marcus Chen',
    email: 'marcus.chen@cms-studio.io',
    role: 'Viewer',
    avatar: 'MC',
    title: 'Auditor & Stakeholder',
    bio: 'Read-only access: can preview the website simulator and inspect content schemas without write permissions.'
  }
];

export const ROLE_PERMISSIONS: Record<UserRole, RolePermissions> = {
  Admin: {
    canManageCollections: true,
    canDeleteCollections: true,
    canManageWebhooks: true,
    canWriteContent: true,
    canDeleteContent: true,
    canUseAiOptimization: true,
    isReadOnly: false
  },
  Editor: {
    canManageCollections: false,
    canDeleteCollections: false,
    canManageWebhooks: false,
    canWriteContent: true,
    canDeleteContent: true,
    canUseAiOptimization: true,
    isReadOnly: false
  },
  Viewer: {
    canManageCollections: false,
    canDeleteCollections: false,
    canManageWebhooks: false,
    canWriteContent: false,
    canDeleteContent: false,
    canUseAiOptimization: false,
    isReadOnly: true
  }
};

export type AuthScreen = 'landing' | 'login' | 'register' | 'studio' | 'not-found';

/** Map an auth screen to its URL path. */
const pathForScreen = (screen: AuthScreen): string =>
  screen === 'login'
    ? '/login'
    : screen === 'register'
      ? '/register'
      : screen === 'studio'
        ? '/studio'
        : screen === 'not-found'
          ? '/404'
          : '/';

/**
 * If the visitor arrived via a legacy path (e.g. /signin, /#/studio), rewrite
 * the URL to the canonical route so the address bar always shows the right path.
 */
const canonicalizeLegacyPath = (screen: AuthScreen) => {
  const canonical = pathForScreen(screen);
  if (screen !== 'landing' && window.location.pathname + window.location.hash !== canonical) {
    window.history.replaceState({}, '', canonical);
  }
};

/**
 * A signed-in session backed by the server: a JWT plus the verified user.
 */
interface ServerSession {
  token: string;
  user: UserProfile;
}

interface AuthContextType {
  /** Always non-null when the studio UI is mounted (App gates on isAuthenticated). */
  currentUser: UserProfile;
  role: UserRole;
  permissions: RolePermissions;
  allUsers: UserProfile[];
  isAuthenticated: boolean;
  authScreen: AuthScreen;
  /** Navigate the SPA to the given screen (updates the URL, no page reload). */
  setAuthScreen: (screen: AuthScreen) => void;
  login: (email: string, password: string) => Promise<{ success: boolean; message: string }>;
  register: (name: string, email: string, password: string) => Promise<{ success: boolean; message: string }>;
  logout: () => void;
  switchUser: (userId: string) => Promise<void>;
  switchRole: (role: UserRole) => Promise<void>;
  showRoleModal: boolean;
  setShowRoleModal: (show: boolean) => void;
  actionBlockedReason: (action: 'delete_collection' | 'manage_webhooks' | 'write_content' | 'manage_schema') => string | null;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const TOKEN_KEY = 'apex_cms_token';
const USER_KEY = 'apex_cms_user';

const saveSession = (session: ServerSession | null) => {
  try {
    if (session) {
      localStorage.setItem(TOKEN_KEY, session.token);
      localStorage.setItem(USER_KEY, JSON.stringify(session.user));
    } else {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(USER_KEY);
    }
  } catch (e) {
    console.warn('Could not persist session', e);
  }
};

const loadSession = (): ServerSession | null => {
  try {
    const token = localStorage.getItem(TOKEN_KEY);
    const rawUser = localStorage.getItem(USER_KEY);
    if (token && rawUser) {
      return { token, user: JSON.parse(rawUser) as UserProfile };
    }
  } catch (e) {
    console.warn('Could not read session from localStorage', e);
  }
  return null;
};

const initialsOf = (name: string): string =>
  name
    .trim()
    .split(/\s+/)
    .map((w) => w[0])
    .slice(0, 2)
    .join('')
    .toUpperCase() || 'U';

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  // Server-backed session: JWT + verified user. Restored before first paint
  // so a page reload keeps you signed in.
  const [session, setSession] = useState<ServerSession | null>(loadSession);
  const currentUser = session?.user ?? null;

  const [authScreen, setAuthScreenState] = useState<AuthScreen>(() => {
    const screen = resolveRoute(window.location.pathname, window.location.hash);
    // Gracefully rewrite legacy paths (e.g. /signin -> /login) in the address bar.
    if (screen !== 'landing' && screen !== 'not-found') {
      canonicalizeLegacyPath(screen);
    }
    return screen;
  });

  // Keep the URL in sync with the current screen (pushState SPA navigation).
  const setAuthScreen = (screen: AuthScreen) => {
    setAuthScreenState(screen);
    const target = pathForScreen(screen);
    if (window.location.pathname !== target) {
      window.history.pushState({}, '', target);
    }
  };

  // React to browser back/forward navigation.
  useEffect(() => {
    const onPopState = () => {
      setAuthScreenState(resolveRoute(window.location.pathname, window.location.hash));
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const [showRoleModal, setShowRoleModal] = useState(false);

  /** Apply a server session (login/register) and persist it. */
  const applySession = (next: ServerSession) => {
    saveSession(next);
    setSession(next);
  };

  /**
   * Fetch wrapper that attaches the Bearer token. On a 401 from the API the
   * session is considered expired and is cleared (landing page is shown).
   */
  const authFetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers || {});
    if (session?.token && !headers.has('Authorization')) {
      headers.set('Authorization', `Bearer ${session.token}`);
    }
    const res = await fetch(input, { ...init, headers });
    if (res.status === 401 && session) {
      saveSession(null);
      setSession(null);
    }
    return res;
  };

  /** Real auth: POST /api/auth/login with bcrypt-verified credentials. */
  const login = async (email: string, password: string): Promise<{ success: boolean; message: string }> => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      return { success: false, message: 'Please enter both email and password.' };
    }
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail, password })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, message: data.error || 'Incorrect email or password.' };
      }
      applySession({ token: data.data.token, user: data.data.user });
      return { success: true, message: `Welcome back, ${data.data.user.name.split(' ')[0]}!` };
    } catch {
      return { success: false, message: 'Could not reach the authentication server. Is the API running?' };
    }
  };

  /**
   * Real auth: POST /api/auth/register. The server assigns the role
   * (first account becomes Admin, everyone else Viewer) — the client never
   * sends one.
   */
  const register = async (
    name: string,
    email: string,
    password: string
  ): Promise<{ success: boolean; message: string }> => {
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim().toLowerCase(), password })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, message: data.error || 'Registration failed. Please try again.' };
      }
      applySession({ token: data.data.token, user: data.data.user });
      const assignedRole = data.data.user.role as UserRole;
      const roleNote =
        assignedRole === 'Admin'
          ? ' As the first account, you were granted Admin.'
          : ' Your account starts as a Viewer — an Admin can upgrade it.';
      return { success: true, message: `Account created. Welcome aboard, ${data.data.user.name.split(' ')[0]}!${roleNote}` };
    } catch {
      return { success: false, message: 'Could not reach the authentication server. Is the API running?' };
    }
  };

  const logout = () => {
    saveSession(null);
    setSession(null);
    setAuthScreen('landing');
  };

  /**
   * Demo persona quick-switch: signs in as the matching persona via the real
   * API (all demo accounts share the password `demo1234`).
   */
  const switchUser = async (userId: string) => {
    const persona = PRESET_USERS.find((u) => u.id === userId);
    if (!persona) return;
    const result = await login(persona.email, 'demo1234');
    if (!result.success) {
      console.warn('Demo switch failed:', result.message);
    }
  };

  const switchRole = async (newRole: UserRole) => {
    const persona = PRESET_USERS.find((u) => u.role === newRole);
    if (persona) {
      await switchUser(persona.id);
    }
  };

  const permissions = ROLE_PERMISSIONS[currentUser?.role ?? 'Viewer'];

  const actionBlockedReason = (
    action: 'delete_collection' | 'manage_webhooks' | 'write_content' | 'manage_schema'
  ): string | null => {
    if (action === 'delete_collection' || action === 'manage_schema') {
      if (currentUser?.role !== 'Admin') {
        return `Action restricted: Only users with the 'Admin' role can delete or modify collection schemas. Currently active as '${currentUser?.role ?? 'Guest'}'.`;
      }
    }
    if (action === 'manage_webhooks') {
      if (currentUser?.role !== 'Admin') {
        return `Action restricted: Only users with the 'Admin' role can register, edit, or test webhooks. Currently active as '${currentUser?.role ?? 'Guest'}'.`;
      }
    }
    if (action === 'write_content') {
      if (currentUser?.role === 'Viewer') {
        return `Action restricted: Viewers have read-only permissions. Switch to 'Editor' or 'Admin' to create, edit, or delete content.`;
      }
    }
    return null;
  };

  return (
    <AuthContext.Provider
      value={{
        role: currentUser?.role ?? 'Viewer',
        permissions,
        // Safe: the studio UI is only mounted when isAuthenticated is true.
        currentUser: (currentUser ?? PRESET_USERS[0]) as UserProfile,
        allUsers: [...PRESET_USERS],
        isAuthenticated: currentUser !== null,
        authScreen,
        setAuthScreen,
        login,
        register,
        logout,
        switchUser,
        switchRole,
        showRoleModal,
        setShowRoleModal,
        actionBlockedReason,
        authFetch
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = (): AuthContextType => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};
