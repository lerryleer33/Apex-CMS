import React from 'react';
import {
  Shield,
  ShieldCheck,
  Edit3,
  Eye,
  Check,
  X,
  Lock,
  CheckCircle2,
  XCircle,
  Sparkles,
  Webhook,
  Database,
  FileText
} from 'lucide-react';
import { useAuth, PRESET_USERS } from '../context/AuthContext';
import { UserRole } from '../types';

export const RoleSwitcherModal: React.FC = () => {
  const { currentUser, role, switchUser, showRoleModal, setShowRoleModal } = useAuth();

  if (!showRoleModal) return null;

  const roleMeta: Record<
    UserRole,
    {
      badgeBg: string;
      badgeText: string;
      badgeBorder: string;
      icon: React.ReactNode;
      label: string;
      summary: string;
      capabilities: { text: string; allowed: boolean }[];
    }
  > = {
    Admin: {
      badgeBg: 'bg-indigo-50',
      badgeText: 'text-indigo-700',
      badgeBorder: 'border-indigo-200',
      icon: <ShieldCheck className="w-5 h-5 text-indigo-600" />,
      label: 'Administrator',
      summary: 'Complete system control. Can modify schemas, delete collections, and configure webhooks.',
      capabilities: [
        { text: 'Create, edit & delete content items', allowed: true },
        { text: 'AI-assisted SEO & content generator', allowed: true },
        { text: 'Delete collections & modify schema models', allowed: true },
        { text: 'Configure webhooks & trigger test pings', allowed: true }
      ]
    },
    Editor: {
      badgeBg: 'bg-emerald-50',
      badgeText: 'text-emerald-700',
      badgeBorder: 'border-emerald-200',
      icon: <Edit3 className="w-5 h-5 text-emerald-600" />,
      label: 'Content Editor',
      summary: 'Publishing and authoring rights. Restricted from destroying collections or managing webhooks.',
      capabilities: [
        { text: 'Create, edit & delete content items', allowed: true },
        { text: 'AI-assisted SEO & content generator', allowed: true },
        { text: 'Delete collections & modify schema models', allowed: false },
        { text: 'Configure webhooks & trigger test pings', allowed: false }
      ]
    },
    Viewer: {
      badgeBg: 'bg-amber-50',
      badgeText: 'text-amber-700',
      badgeBorder: 'border-amber-200',
      icon: <Eye className="w-5 h-5 text-amber-600" />,
      label: 'Read-Only Viewer',
      summary: 'Safe preview access for stakeholders and auditors. All destructive and write actions are disabled.',
      capabilities: [
        { text: 'Create, edit & delete content items', allowed: false },
        { text: 'AI-assisted SEO & content generator', allowed: false },
        { text: 'Delete collections & modify schema models', allowed: false },
        { text: 'Configure webhooks & trigger test pings', allowed: false }
      ]
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
      <div className="bg-white rounded-2xl max-w-2xl w-full border border-slate-200 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        {/* Modal Header */}
        <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/50">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center">
              <Shield className="w-4 h-4" />
            </div>
            <div>
              <h3 className="font-bold text-slate-900 text-base">Authentication & Role Access Control</h3>
              <p className="text-xs text-slate-500">
                Switch user personas to test role-based permission enforcement in real-time.
              </p>
            </div>
          </div>
          <button
            onClick={() => setShowRoleModal(false)}
            className="p-1 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content: 3 Role Cards */}
        <div className="p-6 space-y-4 overflow-y-auto flex-1">
          <div className="text-xs text-slate-600 bg-slate-50 p-3 rounded-xl border border-slate-200 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <span className="font-semibold text-slate-700">Currently Active:</span>
              <span className="font-bold text-slate-900">{currentUser.name}</span>
              <span className="text-slate-400">•</span>
              <span className="text-slate-500">{currentUser.email}</span>
            </div>
            <span
              className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full border ${roleMeta[role].badgeBg} ${roleMeta[role].badgeText} ${roleMeta[role].badgeBorder}`}
            >
              {role}
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            {PRESET_USERS.map((user) => {
              const isSelected = user.id === currentUser.id;
              const meta = roleMeta[user.role];

              return (
                <div
                  key={user.id}
                  onClick={() => switchUser(user.id)}
                  className={`rounded-xl border p-4 flex flex-col justify-between transition-all cursor-pointer ${
                    isSelected
                      ? 'bg-indigo-50/40 border-indigo-500 ring-2 ring-indigo-500/20 shadow-xs'
                      : 'bg-white border-slate-200 hover:border-slate-300 hover:bg-slate-50/50'
                  }`}
                >
                  <div className="space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <div
                          className={`w-8 h-8 rounded-full flex items-center justify-center font-bold text-xs ${
                            user.role === 'Admin'
                              ? 'bg-indigo-600 text-white'
                              : user.role === 'Editor'
                              ? 'bg-emerald-600 text-white'
                              : 'bg-amber-600 text-white'
                          }`}
                        >
                          {user.avatar}
                        </div>
                        <div>
                          <div className="font-bold text-xs text-slate-900 leading-tight">
                            {user.name}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate max-w-[110px]">
                            {user.email}
                          </div>
                        </div>
                      </div>
                      {isSelected && (
                        <div className="w-5 h-5 rounded-full bg-indigo-600 text-white flex items-center justify-center">
                          <Check className="w-3 h-3 stroke-[3]" />
                        </div>
                      )}
                    </div>

                    <div className="pt-2 border-t border-slate-100">
                      <span
                        className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full border inline-flex items-center gap-1 ${meta.badgeBg} ${meta.badgeText} ${meta.badgeBorder}`}
                      >
                        {meta.label}
                      </span>
                      <p className="text-[11px] text-slate-500 mt-1.5 leading-relaxed min-h-[44px]">
                        {user.bio}
                      </p>
                    </div>

                    <div className="space-y-1.5 pt-2 border-t border-slate-100 text-[10px]">
                      {meta.capabilities.map((cap, idx) => (
                        <div key={idx} className="flex items-start gap-1.5">
                          {cap.allowed ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                          ) : (
                            <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                          )}
                          <span className={cap.allowed ? 'text-slate-700' : 'text-slate-400 line-through'}>
                            {cap.text}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      switchUser(user.id);
                    }}
                    className={`mt-4 w-full py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer text-center ${
                      isSelected
                        ? 'bg-indigo-600 text-white shadow-xs'
                        : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                    }`}
                  >
                    {isSelected ? 'Active Role' : `Switch to ${user.role}`}
                  </button>
                </div>
              );
            })}
          </div>
        </div>

        {/* Modal Footer */}
        <div className="px-6 py-3 border-t border-slate-100 bg-slate-50/50 flex items-center justify-between text-xs">
          <span className="text-slate-500">
            Permission restrictions are enforced across both the UI and server REST APIs.
          </span>
          <button
            onClick={() => setShowRoleModal(false)}
            className="px-4 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-lg font-semibold cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
