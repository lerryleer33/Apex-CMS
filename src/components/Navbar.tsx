import React, { useEffect, useRef, useState } from 'react';
import {
  Plus, Lock, LogOut, Menu, X, FileText, Database, LayoutTemplate,
  Image, Trash2, SearchCheck, Braces, Webhook, MonitorSmartphone,
  Users, Settings, Search, Inbox, MessageSquare, CalendarDays, BarChart3
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ThemeToggle } from './ThemeToggle';
import { ApexMark } from './PublicHeader';

export type ActiveTab = 'content' | 'schema' | 'templates' | 'media' | 'seo' | 'api' | 'webhooks' | 'preview' | 'trash' | 'inbox' | 'comments' | 'calendar' | 'analytics' | 'users' | 'settings';

interface SidebarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  onNewContent: () => void;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  collectionsCount: number;
  itemsCount: number;
  webhooksCount?: number;
  mediaCount?: number;
  trashCount?: number;
}

// One navigation, grouped by job. The old top bar mixed eleven tabs in a
// single scrolling row and repeated account actions in a dropdown; the
// sidebar keeps every destination visible with its count, and account
// actions live once, in the footer.
const GROUPS: { label: string; tabs: { key: ActiveTab; label: string; icon: React.ReactNode }[] }[] = [
  {
    label: 'Konten',
    tabs: [
      { key: 'content', label: 'Content', icon: <FileText className="w-4 h-4" /> },
      { key: 'media', label: 'Media', icon: <Image className="w-4 h-4" /> },
      { key: 'trash', label: 'Trash', icon: <Trash2 className="w-4 h-4" /> },
      { key: 'inbox', label: 'Inbox', icon: <Inbox className="w-4 h-4" /> },
      { key: 'comments', label: 'Komentar', icon: <MessageSquare className="w-4 h-4" /> },
      { key: 'calendar', label: 'Kalender', icon: <CalendarDays className="w-4 h-4" /> },
      { key: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-4 h-4" /> },
    ],
  },
  {
    label: 'Struktur',
    tabs: [
      { key: 'schema', label: 'Schema', icon: <Database className="w-4 h-4" /> },
      { key: 'templates', label: 'Blueprints', icon: <LayoutTemplate className="w-4 h-4" /> },
    ],
  },
  {
    label: 'Distribusi',
    tabs: [
      { key: 'seo', label: 'SEO', icon: <SearchCheck className="w-4 h-4" /> },
      { key: 'api', label: 'API & Keys', icon: <Braces className="w-4 h-4" /> },
      { key: 'webhooks', label: 'Webhooks', icon: <Webhook className="w-4 h-4" /> },
      { key: 'preview', label: 'Preview', icon: <MonitorSmartphone className="w-4 h-4" /> },
    ],
  },
  {
    label: 'Admin',
    tabs: [
      { key: 'users', label: 'Users', icon: <Users className="w-4 h-4" /> },
      { key: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
    ],
  },
];

export const Sidebar: React.FC<SidebarProps> = ({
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
  const { currentUser, role, permissions, setShowRoleModal, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const drawerRef = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const drawer = drawerRef.current;
    if (!drawer) return;
    if (!mobileOpen) {
      if (drawer.open) drawer.close();
      return;
    }

    if (!drawer.open) drawer.showModal();
    const desktop = window.matchMedia('(min-width: 64rem)');
    const onBreakpointChange = () => {
      if (desktop.matches) setMobileOpen(false);
    };
    desktop.addEventListener('change', onBreakpointChange);
    return () => desktop.removeEventListener('change', onBreakpointChange);
  }, [mobileOpen]);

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

  const go = (tab: ActiveTab) => {
    setActiveTab(tab);
    setMobileOpen(false);
  };

  const showPermissions = () => {
    setMobileOpen(false);
    setShowRoleModal(true);
  };

  const body = (withClose = false) => (
    <div className="flex flex-col h-full min-h-0">
      {/* Brand */}
      <div className="flex items-center gap-2.5 px-5 h-16 shrink-0 border-b border-rule">
        <button
          type="button"
          onClick={() => go('content')}
          className="flex items-center gap-2.5 text-left cursor-pointer flex-1 min-w-0"
        >
          <ApexMark />
          <span><span className="block text-sm font-semibold text-ink">Apex CMS</span><span className="label-editorial">Studio</span></span>
        </button>
        <ThemeToggle />
        {withClose && (
          <button type="button" onClick={() => setMobileOpen(false)} aria-label="Close navigation"
            className="grid min-h-11 min-w-11 place-items-center rounded-lg border border-rule text-ink cursor-pointer">
            <X size={17} aria-hidden="true" />
          </button>
        )}
      </div>

      {/* Search + primary action */}
      <div className="px-4 pt-4 space-y-2.5 shrink-0">
        <div className="relative">
          <Search className="w-3.5 h-3.5 text-ink-soft absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (e.target.value && activeTab !== 'content') setActiveTab('content');
            }}
            placeholder="Search content…"
            aria-label="Search content"
            className="input-editorial w-full"
            style={{ paddingLeft: 32 }}
          />
        </div>
        {permissions.canWriteContent ? (
          <button
            onClick={() => { setMobileOpen(false); onNewContent(); }}
            className="btn-editorial btn-primary-editorial w-full min-h-11 flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-2.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            New content
          </button>
        ) : (
          <button
            type="button"
            onClick={showPermissions}
            className="btn-editorial w-full flex items-center justify-center gap-1.5 border border-rule bg-paper text-ink-soft px-3 py-2.5 cursor-pointer"
            title="Write actions restricted for Viewer role"
          >
            <Lock className="w-3.5 h-3.5" />
            Viewer — read only
          </button>
        )}
      </div>

      {/* Navigation */}
      <nav className="flex-1 overflow-y-auto studio-scroll px-3 py-4 space-y-5" aria-label="Studio">
        {GROUPS.map((group) => {
          const tabs = group.tabs.filter(
            (tab) => ((tab.key !== 'users' && tab.key !== 'settings') || permissions.canManageCollections)
              && ((tab.key !== 'inbox' && tab.key !== 'comments' && tab.key !== 'analytics') || permissions.canWriteContent)
          );
          if (tabs.length === 0) return null;
          return (
            <div key={group.label}>
              <div className="label-editorial px-2 mb-1.5">{group.label}</div>
              <div className="space-y-0.5">
                {tabs.map((tab) => {
                  const count = countFor(tab.key);
                  const isActive = activeTab === tab.key;
                  return (
                    <button
                      key={tab.key}
                      onClick={() => go(tab.key)}
                      aria-current={isActive ? 'page' : undefined}
                      className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-[13px] text-left transition-colors cursor-pointer border-l-2 rounded-md ${
                        isActive
                          ? 'bg-action-wash text-ink font-semibold border-action'
                          : 'text-ink-soft hover:text-ink hover:bg-wash border-transparent'
                      }`}
                    >
                      <span className={isActive ? 'text-action' : 'text-ink-soft'}>{tab.icon}</span>
                      <span className="flex-1">{tab.label}</span>
                      {count !== null && (
                        <span className={`font-mono text-[10px] ${isActive ? 'text-action' : 'text-ink-faint'}`}>{count}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Account footer: the one place for identity, theme, sign out */}
      <div className="shrink-0 border-t border-rule px-4 py-3.5 space-y-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-8 h-8 shrink-0 bg-ink text-paper flex items-center justify-center font-serif text-sm">
            {currentUser.name.charAt(0).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-semibold text-ink truncate">{currentUser.name}</div>
            <div className="font-mono text-[10px] text-ink-soft truncate">{currentUser.email}</div>
          </div>
          <span className={`tag-editorial shrink-0 ${role === 'Admin' ? '' : role === 'Editor' ? 'tag-editorial-muted' : 'tag-editorial-accent'}`}>
            {role}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={showPermissions}
            className="font-mono text-[10px] uppercase tracking-[0.12em] text-ink-soft hover:text-accent border border-rule px-1 py-2 transition-colors cursor-pointer"
          >
            Permissions
          </button>
          <button
            type="button"
            onClick={logout}
            className="flex items-center justify-center gap-1.5 whitespace-nowrap font-mono text-[10px] uppercase tracking-[0.12em] text-accent hover:bg-accent hover:text-paper border border-rule px-1 py-2 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign out
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <>
      {/* Mobile top bar */}
      <header className="lg:hidden sticky top-0 z-40 bg-paper border-b border-ink flex items-center justify-between px-4 h-14">
        <button type="button" onClick={() => go('content')} className="flex items-center gap-2.5 cursor-pointer">
          <ApexMark />
          <span className="font-semibold text-ink">Apex CMS</span>
          <span className="label-editorial">Studio</span>
        </button>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            aria-label="Open navigation"
            aria-expanded={mobileOpen}
            aria-controls="studio-drawer"
            className="min-w-11 min-h-11 grid place-items-center rounded-lg border border-rule text-ink cursor-pointer"
          >
            <Menu className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Desktop sidebar */}
      <aside className="hidden lg:block fixed inset-y-0 left-0 w-60 bg-paper border-r border-rule z-40">
        {body()}
      </aside>

      {/* Mobile drawer */}
      <dialog ref={drawerRef} id="studio-drawer" aria-label="Studio navigation"
        className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-72 max-w-[85vw] bg-paper text-ink border-r border-rule backdrop:bg-black/60"
        onClose={() => setMobileOpen(false)}
        onClick={event => { if (event.target === event.currentTarget) setMobileOpen(false); }}>
        {mobileOpen && body(true)}
      </dialog>
    </>
  );
};
