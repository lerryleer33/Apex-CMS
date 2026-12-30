import React, { createContext, useCallback, useContext, useState, useEffect, ReactNode } from 'react';
import { ManagedUser, UserProfile, UserRole, RolePermissions } from '../types';
import { PATHS, resolveRoute } from '../routes';

/** Deployment capabilities reported by GET /api/health (public endpoint). */
export interface DeploymentInfo {
  /** True when this server seeds the demo personas (SEED_DEMO_USERS is unset). */
  demoUsers: boolean;
  ai: boolean;
  schemaImport: boolean;
  /**
   * How password-reset links travel: 'resend' when the deployment has an email
   * provider, 'none' when they go to the server log. The recovery screen words
   * its steps from this instead of guessing.
   */
  mail: string;
  /** Social sign-in providers configured on this deployment. */
  oauth: { google: boolean; github: boolean };
}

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

export type AuthScreen =
  | 'landing'
  | 'docs'
  | 'login'
  | 'register'
  | 'forgot'
  | 'reset'
  | 'verify'
  | 'oauth'
  | 'authorize'
  | 'studio'
  | 'not-found';

/**
 * If the visitor arrived via a legacy path (e.g. /signin, /#/studio), rewrite
 * the URL to the canonical route so the address bar always shows the right path.
 */
const canonicalizeLegacyPath = (screen: AuthScreen) => {
  const canonical = PATHS[screen];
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
  /**
   * Real accounts from GET /api/auth/users. Admin-only data: it stays empty
   * for every other role, and the UI must not pretend otherwise.
   */
  teamUsers: ManagedUser[];
  /** True once the roster read has settled, so an empty list is not mistaken for "loading". */
  teamLoaded: boolean;
  /** Re-read the team roster (no-op for non-Admins). */
  refreshTeam: () => Promise<void>;
  /**
   * Demo affordances (persona switching, pre-filled demo credentials) are only
   * meaningful when the server actually seeds those accounts. Unknown until
   * /api/health answers, and treated as false meanwhile so a production
   * deployment never briefly advertises credentials it does not have.
   */
  demoUsersEnabled: boolean;
  deployment: DeploymentInfo | null;
  isAuthenticated: boolean;
  authScreen: AuthScreen;
  /** Navigate the SPA to the given screen (updates the URL, no page reload). */
  setAuthScreen: (screen: AuthScreen) => void;
  login: (email: string, password: string, totpCode?: string) => Promise<{ success: boolean; message: string; code?: string }>;
  applySessionToken: (token: string, user: UserProfile) => void;
  register: (name: string, email: string, password: string, inviteToken?: string) => Promise<{ success: boolean; message: string; requiresVerification?: boolean }>;
  /** Spend the one-time code from the OAuth callback for a session. */
  completeOAuth: (code: string) => Promise<{ success: boolean; message: string }>;
  verifyEmail: (token: string) => Promise<{ success: boolean; message: string }>;
  resendVerification: (email: string) => Promise<{ success: boolean; message: string }>;
  /**
   * Ask the server for a single-use password-reset link. Answers the same way
   * whether or not the account exists (no user enumeration), and never returns
   * the token itself — it is emailed, or written to the server log when the
   * deployment has no mail provider.
   */
  requestPasswordReset: (email: string) => Promise<{ success: boolean; message: string }>;
  /** Spend a reset token and set a new password. The token works once. */
  resetPassword: (token: string, newPassword: string) => Promise<{ success: boolean; message: string }>;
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
    // The OAuth callback keeps its #code=... fragment until the page exchanges it.
    if (screen !== 'landing' && screen !== 'docs' && screen !== 'not-found' && screen !== 'oauth' && screen !== 'authorize') {
      canonicalizeLegacyPath(screen);
    }
    return screen;
  });

  // Keep the URL in sync with the current screen (pushState SPA navigation).
  const setAuthScreen = (screen: AuthScreen) => {
    setAuthScreenState(screen);
    const target = PATHS[screen];
    if (window.location.pathname !== target) {
      // Leaving the OAuth callback replaces it so Back cannot land on the
      // spent-code screen again.
      if (window.location.pathname === PATHS.oauth) {
        window.history.replaceState({}, '', target);
      } else {
        window.history.pushState({}, '', target);
      }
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
  const [deployment, setDeployment] = useState<DeploymentInfo | null>(null);
  const [teamUsers, setTeamUsers] = useState<ManagedUser[]>([]);
  const [teamLoaded, setTeamLoaded] = useState(false);

  // Deployment capabilities: public, no token needed. The demo-user flag is
  // what lets the UI stop advertising accounts a deployment never creates.
  useEffect(() => {
    let cancelled = false;
    fetch('/api/health')
      .then((res) => res.json())
      .then((body) => {
        if (cancelled || !body?.capabilities) return;
        const rawOAuth = body.capabilities.oauth;
        setDeployment({
          demoUsers: body.capabilities.demoUsers === true,
          ai: body.capabilities.aiOptimization === true,
          schemaImport: body.capabilities.schemaImport === true,
          mail: typeof body.capabilities.mail === 'string' ? body.capabilities.mail : 'none',
          oauth: {
            google: rawOAuth?.google === true,
            github: rawOAuth?.github === true
          }
        });
      })
      .catch(() => {
        // Capabilities stay unknown; every demo affordance stays hidden.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  /**
   * Team roster. Uses a plain fetch (not authFetch) so a failed roster read
   * never signs the user out — the roster is informational.
   */
  const refreshTeam = useCallback(async () => {
    const token = session?.token;
    const role = session?.user.role;
    if (!token || role !== 'Admin') {
      setTeamUsers([]);
      setTeamLoaded(true);
      return;
    }
    try {
      const res = await fetch('/api/auth/users', { headers: { Authorization: `Bearer ${token}` } });
      if (!res.ok) {
        setTeamUsers([]);
        return;
      }
      const body = await res.json();
      setTeamUsers(body?.success && Array.isArray(body.data) ? (body.data as ManagedUser[]) : []);
    } catch {
      setTeamUsers([]);
    } finally {
      setTeamLoaded(true);
    }
  }, [session?.token, session?.user.role]);

  useEffect(() => {
    void refreshTeam();
  }, [refreshTeam]);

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
  const login = async (email: string, password: string, totpCode?: string): Promise<{ success: boolean; message: string; code?: string }> => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      return { success: false, message: 'Please enter both email and password.' };
    }
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail, password, totpCode: totpCode || undefined })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, message: data.error || 'Incorrect email or password.', code: data.code };
      }
      applySession({ token: data.data.token, user: data.data.user });
      return { success: true, message: `Welcome back, ${data.data.user.name.split(' ')[0]}!` };
    } catch {
      return { success: false, message: 'Could not reach the authentication server. Is the API running?' };
    }
  };

  /**
   * Real auth: POST /api/auth/register. Akun baru dibuat di workspace terpisah
   * dan wajib verifikasi email sebelum dapat masuk.
   */
  const register = async (
    name: string,
    email: string,
    password: string,
    inviteToken?: string
  ): Promise<{ success: boolean; message: string; requiresVerification?: boolean }> => {
    try {
      const res = await fetch('/api/auth/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: name.trim(), email: email.trim().toLowerCase(), password, inviteToken: inviteToken || undefined })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, message: data.error || 'Registration failed. Please try again.' };
      }
      if (data.data?.requiresVerification) {
        return {
          success: true,
          requiresVerification: true,
          message: data.data.message || 'Account created. Check your email for a verification link.'
        };
      }
      applySession({ token: data.data.token, user: data.data.user });
      return { success: true, message: `Account created. Welcome aboard, ${data.data.user.name.split(' ')[0]}!` };
    } catch {
      return { success: false, message: 'Could not reach the authentication server. Is the API running?' };
    }
  };

  /** Real auth: exchange the one-time OAuth handoff code for a session JWT. */
  const completeOAuth = async (code: string): Promise<{ success: boolean; message: string }> => {
    const trimmed = code.trim();
    if (!trimmed) {
      return { success: false, message: 'Missing sign-in code. Please start again.' };
    }
    try {
      const res = await fetch('/api/auth/oauth/exchange', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code: trimmed })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, message: data.error || 'Could not complete sign-in. Please try again.' };
      }
      applySession({ token: data.data.token, user: data.data.user });
      return { success: true, message: `Welcome back, ${data.data.user.name.split(' ')[0]}!` };
    } catch {
      return { success: false, message: 'Could not reach the authentication server. Is the API running?' };
    }
  };

  const verifyEmail = async (token: string): Promise<{ success: boolean; message: string }> => {
    const trimmed = token.trim();
    if (!trimmed) {
      return { success: false, message: 'Verification token is required.' };
    }
    try {
      const res = await fetch('/api/auth/verify-email', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: trimmed })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, message: data.error || 'Verification failed.' };
      }
      applySession({ token: data.data.token, user: data.data.user });
      return { success: true, message: 'Email verified. Welcome to your studio workspace!' };
    } catch {
      return { success: false, message: 'Could not reach the authentication server. Is the API running?' };
    }
  };

  const resendVerification = async (email: string): Promise<{ success: boolean; message: string }> => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      return { success: false, message: 'Please enter your email address first.' };
    }
    try {
      const res = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, message: data.error || 'Could not resend verification email.' };
      }
      return { success: true, message: data.data?.message || 'Verification link sent.' };
    } catch {
      return { success: false, message: 'Could not reach the authentication server. Is the API running?' };
    }
  };

  /** Real auth: POST /api/auth/forgot-password. */
  const requestPasswordReset = async (email: string): Promise<{ success: boolean; message: string }> => {
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail) {
      return { success: false, message: 'Please enter the email you signed up with.' };
    }
    try {
      const res = await fetch('/api/auth/forgot-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: normalizedEmail })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, message: data.error || 'Could not start the reset. Please try again.' };
      }
      return {
        success: true,
        message: data.data?.message || 'If that email has an account, a reset link has been issued.'
      };
    } catch {
      return { success: false, message: 'Could not reach the authentication server. Is the API running?' };
    }
  };

  /** Real auth: POST /api/auth/reset-password. */
  const resetPassword = async (
    token: string,
    newPassword: string
  ): Promise<{ success: boolean; message: string }> => {
    const trimmedToken = token.trim();
    if (!trimmedToken) {
      return { success: false, message: 'Open the reset link again, or paste its token below.' };
    }
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: trimmedToken, newPassword })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, message: data.error || 'Could not reset the password.' };
      }
      return { success: true, message: data.data?.message || 'Password updated.' };
    } catch {
      return { success: false, message: 'Could not reach the authentication server. Is the API running?' };
    }
  };

  const logout = () => {
    saveSession(null);
    setSession(null);
    setAuthScreen('landing');
  };

  const demoUsersEnabled = deployment?.demoUsers === true;

  /**
   * Demo persona quick-switch: signs in as the matching persona via the real
   * API (all demo accounts share the password `demo1234`).
   *
   * Refuses to even try when the deployment does not seed those accounts —
   * a hardcoded password against production is not a login path.
   */
  const switchUser = async (userId: string) => {
    if (!demoUsersEnabled) {
      console.warn('Persona switching is off: this deployment does not seed demo users.');
      return;
    }
    const persona = PRESET_USERS.find((u) => u.id === userId);
    if (!persona) return;
    const result = await login(persona.email, 'demo1234');
    if (!result.success) {
      console.warn('Demo switch failed:', result.message);
    }
  };

  const switchRole = async (newRole: UserRole) => {
    if (!demoUsersEnabled) return;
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
        teamUsers,
        teamLoaded,
        refreshTeam,
        demoUsersEnabled,
        deployment,
        isAuthenticated: currentUser !== null,
        authScreen,
        setAuthScreen,
        login,
        applySessionToken: (token: string, user: UserProfile) => applySession({ token, user }),
        register,
        completeOAuth,
        verifyEmail,
        resendVerification,
        requestPasswordReset,
        resetPassword,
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
