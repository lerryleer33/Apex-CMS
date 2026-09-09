import React, { useState } from 'react';
import {
  Layers,
  Database,
  Search,
  Sparkles,
  Code2,
  ExternalLink,
  Plus,
  Compass,
  CheckCircle2,
  FileText,
  Webhook,
  Image as ImageIcon,
  Shield,
  ShieldCheck,
  Edit3,
  Eye,
  ChevronDown,
  Lock,
  LayoutTemplate
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { UserRole } from '../types';

export type ActiveTab = 'content' | 'schema' | 'templates' | 'media' | 'seo' | 'api' | 'webhooks' | 'preview';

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
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  onNewContent,
  onNewCollection,
  searchQuery,
  setSearchQuery,
  collectionsCount,
  itemsCount,
  webhooksCount = 0,
  mediaCount = 0
}) => {
  const { currentUser, role, permissions, setShowRoleModal, switchRole, allUsers } = useAuth();
  const [showRoleDropdown, setShowRoleDropdown] = useState(false);

  const getRoleIcon = (r: UserRole) => {
    switch (r) {
      case 'Admin':
        return <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />;
      case 'Editor':
        return <Edit3 className="w-3.5 h-3.5 text-emerald-600" />;
      case 'Viewer':
        return <Eye className="w-3.5 h-3.5 text-amber-600" />;
    }
  };

  const getRoleBadgeClasses = (r: UserRole) => {
    switch (r) {
      case 'Admin':
        return 'bg-indigo-50 text-indigo-700 border-indigo-200';
      case 'Editor':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'Viewer':
        return 'bg-amber-50 text-amber-700 border-amber-200';
    }
  };

  return (
    <header className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-slate-200">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16 gap-4">
          {/* Logo & Brand */}
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-lg bg-indigo-600 flex items-center justify-center text-white shadow-xs">
              <Layers className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-bold text-slate-900 text-base tracking-tight">Apex CMS</span>
                <span className="text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                  Headless
                </span>
                <span className="text-[10px] uppercase font-bold tracking-wider px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-ping" />
                  SEO 100%
                </span>
              </div>
              <p className="text-[11px] text-slate-500 hidden sm:block">
                Modern Content Studio & REST API Delivery
              </p>
            </div>
          </div>

          {/* Search bar */}
          <div className="flex-1 max-w-xs relative hidden lg:block">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search items, slug, keyword..."
              className="w-full bg-slate-50 border border-slate-200 rounded-lg pl-9 pr-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-hidden focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
            />
          </div>

          {/* Navigation Pills */}
          <nav className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200 text-xs">
            <button
              onClick={() => setActiveTab('content')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                activeTab === 'content'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
              }`}
            >
              <FileText className="w-3.5 h-3.5 text-indigo-600" />
              <span>Content</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-200/70 text-slate-700">
                {itemsCount}
              </span>
            </button>

            <button
              onClick={() => setActiveTab('schema')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                activeTab === 'schema'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
              }`}
            >
              <Database className="w-3.5 h-3.5 text-indigo-600" />
              <span>Data Studio</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-200/70 text-slate-700">
                {collectionsCount}
              </span>
            </button>

            <button
              onClick={() => setActiveTab('templates')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                activeTab === 'templates'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
              }`}
            >
              <LayoutTemplate className="w-3.5 h-3.5 text-indigo-600" />
              <span>Blueprints</span>
              <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-indigo-50 text-indigo-700 font-bold border border-indigo-200">
                Library
              </span>
            </button>

            <button
              onClick={() => setActiveTab('media')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                activeTab === 'media'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
              }`}
            >
              <ImageIcon className="w-3.5 h-3.5 text-indigo-600" />
              <span>Media DAM</span>
              {mediaCount !== undefined && mediaCount > 0 && (
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-200/70 text-slate-700">
                  {mediaCount}
                </span>
              )}
            </button>

            <button
              onClick={() => setActiveTab('seo')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                activeTab === 'seo'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
              <span>SEO Hub</span>
            </button>

            <button
              onClick={() => setActiveTab('api')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                activeTab === 'api'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
              }`}
            >
              <Code2 className="w-3.5 h-3.5 text-amber-600" />
              <span>REST API</span>
            </button>

            <button
              onClick={() => setActiveTab('webhooks')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                activeTab === 'webhooks'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
              }`}
            >
              <Webhook className="w-3.5 h-3.5 text-rose-500" />
              <span>Webhooks</span>
              {webhooksCount > 0 && (
                <span className="text-[10px] px-1.5 py-0.2 rounded-full bg-slate-200/70 text-slate-700">
                  {webhooksCount}
                </span>
              )}
            </button>

            <button
              onClick={() => setActiveTab('preview')}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium transition-all cursor-pointer ${
                activeTab === 'preview'
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-200/50'
              }`}
            >
              <Compass className="w-3.5 h-3.5 text-blue-600" />
              <span>Live Site</span>
            </button>
          </nav>

          {/* Right Section: Role Persona Switcher & Actions */}
          <div className="flex items-center gap-3">
            {/* User Role Persona Trigger */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setShowRoleDropdown(!showRoleDropdown)}
                className="flex items-center gap-2 p-1.5 sm:px-2.5 sm:py-1.5 rounded-xl border border-slate-200 hover:border-slate-300 bg-white hover:bg-slate-50 transition-all text-xs cursor-pointer shadow-2xs"
                title="Switch User & Role"
              >
                <div
                  className={`w-6 h-6 rounded-full flex items-center justify-center font-bold text-[10px] ${
                    role === 'Admin'
                      ? 'bg-indigo-600 text-white'
                      : role === 'Editor'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-amber-600 text-white'
                  }`}
                >
                  {currentUser.avatar}
                </div>
                <div className="hidden sm:flex flex-col text-left">
                  <span className="font-semibold text-slate-800 text-[11px] leading-tight">
                    {currentUser.name.split(' ')[0]}
                  </span>
                  <span className="text-[9px] text-slate-400">{currentUser.title.split(' ')[0]}</span>
                </div>
                <span
                  className={`text-[10px] font-bold px-1.5 py-0.5 rounded-md border flex items-center gap-1 ${getRoleBadgeClasses(
                    role
                  )}`}
                >
                  {getRoleIcon(role)}
                  <span>{role}</span>
                </span>
                <ChevronDown className="w-3 h-3 text-slate-400" />
              </button>

              {/* Fast dropdown */}
              {showRoleDropdown && (
                <div className="absolute right-0 mt-1.5 w-64 bg-white rounded-xl border border-slate-200 shadow-xl p-2 z-50 animate-in fade-in-50 duration-100">
                  <div className="px-2 py-1.5 border-b border-slate-100 mb-1">
                    <div className="text-[10px] uppercase font-bold text-slate-400">Select Role Persona</div>
                    <div className="text-xs font-semibold text-slate-800">{currentUser.name}</div>
                  </div>

                  <div className="space-y-1">
                    {allUsers.map((u) => {
                      const isSelected = u.role === role;
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => {
                            switchRole(u.role);
                            setShowRoleDropdown(false);
                          }}
                          className={`w-full flex items-center justify-between p-2 rounded-lg text-xs transition-colors cursor-pointer text-left ${
                            isSelected
                              ? 'bg-indigo-50/70 text-indigo-950 font-semibold'
                              : 'hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          <div className="flex items-center gap-2">
                            <div
                              className={`w-5 h-5 rounded-full flex items-center justify-center font-bold text-[9px] ${
                                u.role === 'Admin'
                                  ? 'bg-indigo-600 text-white'
                                  : u.role === 'Editor'
                                  ? 'bg-emerald-600 text-white'
                                  : 'bg-amber-600 text-white'
                              }`}
                            >
                              {u.avatar}
                            </div>
                            <div>
                              <div className="font-semibold text-slate-900 text-xs">{u.name}</div>
                              <div className="text-[10px] text-slate-400">{u.role}</div>
                            </div>
                          </div>
                          {isSelected && (
                            <span className="text-[10px] font-bold text-indigo-600 bg-indigo-100 px-1.5 py-0.5 rounded">
                              Active
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="pt-2 border-t border-slate-100 mt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setShowRoleDropdown(false);
                        setShowRoleModal(true);
                      }}
                      className="w-full py-1.5 text-center text-xs font-semibold text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
                    >
                      View Permissions Matrix →
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Action button */}
            {permissions.canWriteContent ? (
              <button
                onClick={onNewContent}
                className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer"
              >
                <Plus className="w-4 h-4" />
                <span className="hidden sm:inline">New Content</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setShowRoleModal(true)}
                className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-500 px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 cursor-pointer"
                title="Write actions restricted for Viewer role"
              >
                <Lock className="w-3.5 h-3.5 text-slate-400" />
                <span className="hidden sm:inline">Viewer (Read-Only)</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </header>
  );
};
