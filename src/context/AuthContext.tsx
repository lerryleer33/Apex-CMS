import React, { createContext, useContext, useState, useEffect, ReactNode } from 'react';
import { UserProfile, UserRole, RolePermissions } from '../types';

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

interface AuthContextType {
  currentUser: UserProfile;
  role: UserRole;
  permissions: RolePermissions;
  allUsers: UserProfile[];
  switchUser: (userId: string) => void;
  switchRole: (role: UserRole) => void;
  showRoleModal: boolean;
  setShowRoleModal: (show: boolean) => void;
  actionBlockedReason: (action: 'delete_collection' | 'manage_webhooks' | 'write_content' | 'manage_schema') => string | null;
  authFetch: (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const STORAGE_KEY = 'apex_cms_auth_user_id';

export const AuthProvider: React.FC<{ children: ReactNode }> = ({ children }) => {
  const [currentUser, setCurrentUser] = useState<UserProfile>(() => {
    try {
      const savedId = localStorage.getItem(STORAGE_KEY);
      const found = PRESET_USERS.find(u => u.id === savedId);
      if (found) return found;
    } catch (e) {
      console.warn('Could not read auth user from localStorage', e);
    }
    return PRESET_USERS[0]; // default to Admin
  });

  const [showRoleModal, setShowRoleModal] = useState(false);

  // Sync role to localStorage
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, currentUser.id);
    } catch (e) {
      console.warn('Could not save auth user to localStorage', e);
    }
  }, [currentUser]);

  // Helper fetch that appends auth role headers cleanly without mutating window.fetch
  const authFetch = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const headers = new Headers(init?.headers || {});
    if (!headers.has('x-user-role')) {
      headers.set('x-user-role', currentUser.role);
    }
    if (!headers.has('x-user-name')) {
      headers.set('x-user-name', currentUser.name);
    }
    return fetch(input, {
      ...init,
      headers
    });
  };

  const switchUser = (userId: string) => {
    const user = PRESET_USERS.find(u => u.id === userId);
    if (user) {
      setCurrentUser(user);
    }
  };

  const switchRole = (newRole: UserRole) => {
    const userWithRole = PRESET_USERS.find(u => u.role === newRole);
    if (userWithRole) {
      setCurrentUser(userWithRole);
    } else {
      setCurrentUser(prev => ({ ...prev, role: newRole }));
    }
  };

  const permissions = ROLE_PERMISSIONS[currentUser.role];

  const actionBlockedReason = (
    action: 'delete_collection' | 'manage_webhooks' | 'write_content' | 'manage_schema'
  ): string | null => {
    if (action === 'delete_collection' || action === 'manage_schema') {
      if (currentUser.role !== 'Admin') {
        return `Action restricted: Only users with the 'Admin' role can delete or modify collection schemas. Currently active as '${currentUser.role}'.`;
      }
    }
    if (action === 'manage_webhooks') {
      if (currentUser.role !== 'Admin') {
        return `Action restricted: Only users with the 'Admin' role can register, edit, or test webhooks. Currently active as '${currentUser.role}'.`;
      }
    }
    if (action === 'write_content') {
      if (currentUser.role === 'Viewer') {
        return `Action restricted: Viewers have read-only permissions. Switch to 'Editor' or 'Admin' to create, edit, or delete content.`;
      }
    }
    return null;
  };

  return (
    <AuthContext.Provider
      value={{
        currentUser,
        role: currentUser.role,
        permissions,
        allUsers: PRESET_USERS,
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
