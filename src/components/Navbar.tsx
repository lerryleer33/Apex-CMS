import React, { useEffect, useRef, useState } from 'react';
import {
  Plus, BookOpen, LogOut, Menu, X, FileText, Database, LayoutTemplate,
  Image, Trash2, SearchCheck, Braces, Webhook, MonitorSmartphone,
  Users, Settings, Search, Inbox, MessageSquare, CalendarDays, BarChart3, ScrollText
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { ThemeToggle } from './ThemeToggle';
import { ApexMark } from './PublicHeader';

export type ActiveTab = 'content' | 'schema' | 'templates' | 'media' | 'seo' | 'api' | 'webhooks' | 'preview' | 'trash' | 'inbox' | 'comments' | 'calendar' | 'analytics' | 'users' | 'settings' | 'audit';

interface SidebarProps {
  activeTab: ActiveTab;
  setActiveTab: (tab: ActiveTab) => void;
  onNewContent: () => void;
  onSearch: () => void;
  showingLibrary: boolean;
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
    label: 'Workspace',
    tabs: [
      { key: 'content', label: 'Content', icon: <FileText className="w-4 h-4" /> },
      { key: 'media', label: 'Media', icon: <Image className="w-4 h-4" /> },
      { key: 'trash', label: 'Trash', icon: <Trash2 className="w-4 h-4" /> },
      { key: 'inbox', label: 'Inbox', icon: <Inbox className="w-4 h-4" /> },
      { key: 'comments', label: 'Comments', icon: <MessageSquare className="w-4 h-4" /> },
      { key: 'calendar', label: 'Calendar', icon: <CalendarDays className="w-4 h-4" /> },
      { key: 'analytics', label: 'Analytics', icon: <BarChart3 className="w-4 h-4" /> },
    ],
  },
  {
    label: 'Structure',
    tabs: [
      { key: 'schema', label: 'Schema', icon: <Database className="w-4 h-4" /> },
      { key: 'templates', label: 'Blueprints', icon: <LayoutTemplate className="w-4 h-4" /> },
    ],
  },
  {
    label: 'Delivery',
    tabs: [
      { key: 'seo', label: 'SEO', icon: <SearchCheck className="w-4 h-4" /> },
      { key: 'api', label: 'API & Keys', icon: <Braces className="w-4 h-4" /> },
      { key: 'webhooks', label: 'Webhooks', icon: <Webhook className="w-4 h-4" /> },
      { key: 'preview', label: 'Preview', icon: <MonitorSmartphone className="w-4 h-4" /> },
    ],
  },
  {
    label: 'Administration',
    tabs: [
      { key: 'users', label: 'Users', icon: <Users className="w-4 h-4" /> },
      { key: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
      { key: 'audit', label: 'Audit Log', icon: <ScrollText className="w-4 h-4" /> },
    ],
  },
];

export const Sidebar: React.FC<SidebarProps> = ({
  activeTab,
  setActiveTab,
  onNewContent,
  onSearch,
  showingLibrary,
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

  const openSearch = () => {
    // Close the modal before focusing the search field outside it.
    drawerRef.current?.close();
    setMobileOpen(false);
    onSearch();
  };

  const showPermissions = () => {
    setMobileOpen(false);
    setShowRoleModal(true);
  };

  const brand = (
    <button type="button" className="studio-brand" onClick={() => go('content')}>
      <ApexMark /> Apex CMS <span>Studio</span>
    </button>
  );

  const body = (withClose = false) => (
    <div className="studio-nav-body">
      {withClose && (
        <div className="studio-bar">
          {brand}
          <button type="button" onClick={() => setMobileOpen(false)} aria-label="Close navigation">
            <X size={19} />
          </button>
        </div>
      )}
      {!showingLibrary && (
        <div className="studio-shortcuts">
          <button type="button" onClick={openSearch}>
            <Search size={17} /> Search content
          </button>
          {permissions.canWriteContent && (
            <button type="button" onClick={() => { setMobileOpen(false); onNewContent(); }}>
              <Plus size={17} /> New entry
            </button>
          )}
        </div>
      )}
      <nav className="studio-nav studio-scroll" aria-label="Studio">
        {GROUPS.map((group) => {
          const tabs = group.tabs.filter(
            (tab) => ((tab.key !== 'users' && tab.key !== 'settings' && tab.key !== 'audit') || permissions.canManageCollections)
              && ((tab.key !== 'inbox' && tab.key !== 'comments' && tab.key !== 'analytics') || permissions.canWriteContent)
          );
          if (tabs.length === 0) return null;
          return (
            <div key={group.label}>
              <h2>{group.label}</h2>
              <div className="space-y-0.5">
                {tabs.map((tab) => {
                  const count = countFor(tab.key);
                  const isActive = activeTab === tab.key;
                  return (
                    <button
                      key={tab.key}
                      onClick={() => go(tab.key)}
                      aria-current={isActive ? 'page' : undefined}
                    >
                      {tab.icon}
                      <span className="flex-1">{tab.label}</span>
                      {count !== null && <span className="studio-count">{count}</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </nav>

      <a className="studio-docs" href="/docs" target="_blank" rel="noopener noreferrer">
        <BookOpen size={17} /> Documentation
      </a>
      <div className="studio-profile">
        <button type="button" onClick={showPermissions} title={currentUser.email} aria-label={`Permissions for ${currentUser.name}, ${role}`}>
          <span className="studio-avatar">{currentUser.avatar || currentUser.name.charAt(0)}</span>
          <span className="min-w-0">
            <span className="block truncate">{currentUser.name}</span>
            <span className="block font-normal text-ink-soft">{role} · Permissions</span>
          </span>
        </button>
        <button type="button" onClick={logout} aria-label="Sign out" title="Sign out"><LogOut size={17} /></button>
      </div>
    </div>
  );

  return (
    <>
      <header className="studio-bar studio-top">
        {brand}
        <ThemeToggle />
        <button
          type="button" className="lg:hidden" onClick={() => setMobileOpen(true)}
          aria-label="Open navigation" aria-expanded={mobileOpen} aria-controls="studio-drawer"
        >
          <Menu size={20} />
        </button>
      </header>
      <aside className="studio-rail hidden lg:block fixed inset-y-0 left-0 w-60 border-r border-rule z-30">
        {body()}
      </aside>

      {/* Mobile drawer */}
      <dialog ref={drawerRef} id="studio-drawer" aria-label="Studio navigation"
        className="fixed inset-y-0 left-0 m-0 h-dvh max-h-none w-80 max-w-[92vw] bg-paper text-ink border-r border-rule backdrop:bg-black/60"
        onClose={event => { if (!event.currentTarget.open) setMobileOpen(false); }}
        onClick={event => { if (event.target === event.currentTarget) setMobileOpen(false); }}>
        {mobileOpen && body(true)}
      </dialog>
    </>
  );
};
