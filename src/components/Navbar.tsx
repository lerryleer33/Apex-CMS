import React, { useState } from 'react';
import { Plus, Lock, LogOut, ChevronDown } from 'lucide-react';
import { useAuth, PRESET_USERS } from '../context/AuthContext';
import { UserRole } from '../types';
import { ThemeToggle } from './ThemeToggle';

export type ActiveTab = 'content' | 'schema' | 'templates' | 'media' | 'seo' | 'api' | 'webhooks' | 'preview' | 'trash' | 'users' | 'settings';

interface NavbarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  onNewContent: () => void;
  onNewCollection: () => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  collectionsCount: number;
  itemsCount: number;
  webhooksCount?: number;
  mediaCount?: number;
  trashCount?: number;
}

const TABS: { key: ActiveTab; label: string }[] = [
  { key: 'content', label: 'Content' },
  { key: 'schema', label: 'Schema' },
  { key: 'templates', label: 'Blueprints' },
  { key: 'media', label: 'Media' },
  { key: 'seo', label: 'SEO' },
  { key: 'api', label: 'API' },
  { key: 'webhooks', label: 'Webhooks' }, { key: 'preview', label: 'Preview' },
  { key: 'trash', label: 'Trash' },
  // Admin-only; filtered out of the tab bar for everyone else below.
  { key: 'users', label: 'Users' },
  // Provider, model and API key for every AI feature. Admin-only because the
  // screen manages a billable credential.
  { key: 'settings', label: 'Settings' }
];

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  onNewContent,
  searchQuery,
  setSearchQuery,
  collectionsCount,
  itemsCount,
  webhooksCount = 0,
  mediaCount = 0,
  trashCount = 0
}) => {
  const {
    currentUser,
    role,
    permissions,
    setShowRoleModal,
    switchUser,
    teamUsers,
    teamLoaded,
    demoUsersEnabled,
    logout
  } = useAuth();
  const [showRoleDropdown, setShowRoleDropdown] = useState(false);

  const countFor = (key: ActiveTab): number | null => {
    switch (key) {
      case 'content': return itemsCount;
      case 'schema': return collectionsCount;
      case 'media': return mediaCount > 0 ? mediaCount : null;
      case 'webhooks': return webhooksCount > 0 ? webhooksCount : null;
      case 'trash': return trashCount && trashCount > 0 ? trashCount : null;
      default: return null;
    }
  };

  return (
    <header className="sticky top-0 z-40 bg-paper border-b border-ink">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Row 1: brand / user / action */}
        <div className="flex items-center justify-between gap-3 h-14">
          {/* Brand */}
          <button
            type="button"
            onClick={() => setActiveTab('content')}
            className="flex items-baseline gap-3 shrink-0 cursor-pointer"
          >
            <span className="font-serif text-xl tracking-tight text-ink">Apex</span>
            <span className="label-editorial hidden sm:inline">CMS — Studio</span>
          </button>

          {/* Global search */}
          <div className="flex-1 max-w-xs hidden md:block">
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search content…"
              className="input-editorial w-full"
            />
          </div>          <div className="flex items-center gap-3 shrink-0">
            <ThemeToggle />

            {/* User / role trigger */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowRoleDropdown(!showRoleDropdown)}
                className="flex items-center gap-2 py-1.5 pl-2 pr-1.5 border border-ink bg-paper hover:bg-paper transition-colors cursor-pointer"
                title="Account & team"
              >
                <span className="font-serif text-sm text-ink leading-none">
                  {currentUser.name.split(' ')[0]}
                </span>
                <span
                  className={`tag-editorial ${role === 'Admin' ? '' : role === 'Editor' ? 'tag-editorial-muted' : 'tag-editorial-accent'
                    }`}
                >
                  {role}
                </span>
                <ChevronDown className="w-3 h-3 text-ink-soft" />
              </button>

              {showRoleDropdown && (
                <div className="absolute right-0 mt-1.5 w-64 bg-paper border border-ink shadow-editorial z-50">
                  <div className="px-3 py-2.5 border-b border-rule">
                    <div className="label-editorial">Signed in</div>
                    <div className="text-xs font-semibold text-ink mt-0.5">{currentUser.name}</div>
                    <div className="font-mono text-[10px] text-ink-soft">{currentUser.email}</div>
                  </div>

                  {/* Real accounts. The roster endpoint is Admin-only, so nobody else is
 shown a list they cannot read. */}
                  {permissions.canManageCollections ? (
                    <div className="py-1 max-h-52 overflow-y-auto">
                      <div className="px-3 pt-1.5 pb-1 label-editorial">Team</div>
                      {!teamLoaded ? (
                        <div className="px-3 py-2 text-[11px] text-ink-faint">Memuat daftar user…</div>
                      ) : teamUsers.length === 0 ? (
                        <div className="px-3 py-2 text-[11px] text-ink-faint">Belum ada akun yang bisa ditampilkan</div>
                      ) : (
                        teamUsers.map((u) => {
                          const isSelf = u.id === currentUser.id;
                          return (
                            <button
                              key={u.id}
                              type="button"
                              onClick={() => {
                                setShowRoleDropdown(false);
                                setActiveTab('users');
                              }}
                              className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left cursor-pointer transition-colors ${isSelf ? 'bg-wash text-ink' : 'hover:bg-wash text-ink'
                                }`}
                              title={`Buka manajemen user — ${u.email}`}
                            >
                              <span className="text-xs font-medium truncate">
                                {u.name}
                                {isSelf && <span className="ml-1.5 tag-editorial">You</span>}
                              </span>
                              <span className="tag-editorial tag-editorial-muted">{u.role}</span>
                            </button>
                          );
                        })
                      )}
                    </div>
                  ) : (
                    <div className="px-3 py-2.5 border-b border-rule text-[11px] text-ink-faint">
                      Daftar user hanya terlihat oleh Admin.
                    </div>
                  )}

                  {/* Dev-only affordance: only offered when the server actually seeds these
 accounts, so a production deployment never advertises them. */}
                  {demoUsersEnabled && (
                    <div className="py-1 border-t border-rule">
                      <div className="px-3 pt-1.5 pb-1 label-editorial">Demo accounts — dev only</div>
                      {PRESET_USERS.map((u) => {
                        const isSelected = u.role === role;
                        return (
                          <button
                            key={u.id}
                            type="button"
                            onClick={() => {
                              void switchUser(u.id);
                              setShowRoleDropdown(false);
                            }}
                            className={`w-full flex items-center justify-between gap-2 px-3 py-2 text-left cursor-pointer transition-colors ${isSelected ? 'bg-ink text-paper' : 'hover:bg-wash text-ink'
                              }`}
                          >
                            <span className="text-xs font-medium truncate">{u.name}</span>
                            <span
                              className={`tag-editorial ${isSelected ? 'border-paper text-paper' : 'tag-editorial-muted'
                                }`}
                            >
                              {u.role}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  <div className="border-t border-rule py-1">
                    {permissions.canManageCollections && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowRoleDropdown(false);
                          setActiveTab('users');
                        }}
                        className="w-full px-3 py-1.5 text-left font-mono text-[10px] uppercase tracking-[0.15em] text-ink-soft hover:text-accent hover:bg-wash transition-colors cursor-pointer"
                      >
                        Manage users →
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowRoleDropdown(false);
                        setShowRoleModal(true);
                      }}
                      className="w-full px-3 py-1.5 text-left font-mono text-[10px] uppercase tracking-[0.15em] text-ink-soft hover:text-accent hover:bg-paper transition-colors cursor-pointer"
                    >
                      Permissions matrix →
                    </button>
                    <button
                      type="button"
                      onClick={logout}
                      className="w-full flex items-center gap-2 px-3 py-1.5 text-left font-mono text-[10px] uppercase tracking-[0.15em] text-accent hover:bg-accent hover:text-paper hover:text-paper transition-colors cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      Sign out
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Primary action */}
            {permissions.canWriteContent ? (
              <button
                onClick={onNewContent}
                className="btn-editorial flex items-center gap-1.5 bg-ink hover:bg-accent text-paper px-3.5 py-2 cursor-pointer shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">New</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowRoleModal(true)}
                className="btn-editorial flex items-center gap-1.5 border border-rule bg-paper text-ink-soft px-3 py-2 cursor-pointer shrink-0"
                title="Write actions restricted for Viewer role"
              >
                <Lock className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Viewer</span>
              </button>
            )}
          </div>
        </div>

        {/* Row 2: index-style tabs */}
        <nav className="flex items-center gap-5 overflow-x-auto scrollbar-none border-t border-rule">
          {TABS.filter((tab) => (tab.key !== 'users' && tab.key !== 'settings') || permissions.canManageCollections).map((tab) => {
            const count = countFor(tab.key);
            const isActive = activeTab === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => setActiveTab(tab.key)}
                aria-label={`Tab ${tab.label}`}
                className={`relative shrink-0 flex items-baseline gap-1.5 py-2.5 font-mono text-[11px] uppercase tracking-[0.15em] transition-colors cursor-pointer ${isActive ? 'text-ink' : 'text-ink-soft hover:text-accent'
                  }`}
              >
                <span className={isActive ? 'font-medium' : ''}>{tab.label}</span>
                {count !== null && (
                  <span className={`text-[9px] ${isActive ? 'text-accent' : 'text-ink-faint'}`}>{count}</span>
                )}
                {isActive && <span className="absolute -bottom-px left-0 right-0 h-0.5 bg-accent" />}
              </button>
            );
          })}
        </nav>
      </div>
    </header>
  );
};
