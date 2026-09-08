import React from 'react';
import {
  Shield,
  ShieldCheck,
  Edit3,
  Eye,
  Check,
  X,
  XCircle,
  User,
  Sparkles,
  Lock,
  FileText,
  Webhook,
  Database
} from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { UserRole } from '../types';

export const RoleModal: React.FC = () => {
  const { showRoleModal, setShowRoleModal, role, switchRole, allUsers, currentUser } = useAuth();

  if (!showRoleModal) return null;

  const permissionsList = [
    {
      feature: 'Content Authoring',
      desc: 'Create, edit, and update content documents',
      icon: <FileText className="w-4 h-4 text-indigo-600" />,
      admin: true,
      editor: true,
      viewer: false
    },
    {
      feature: 'Content Deletion',
      desc: 'Permanently remove content documents',
      icon: <FileText className="w-4 h-4 text-rose-500" />,
      admin: true,
      editor: true,
      viewer: false
    },
    {
      feature: 'AI SEO Optimizer',
      desc: 'Generate metadata, SERP titles, and JSON-LD with Gemini',
      icon: <Sparkles className="w-4 h-4 text-amber-500" />,
      admin: true,
      editor: true,
      viewer: false
    },
    {
      feature: 'Collection Schema Builder',
      desc: 'Create and modify collection schemas and fields',
      icon: <Database className="w-4 h-4 text-indigo-600" />,
      admin: true,
      editor: false,
      viewer: false
    },
    {
      feature: 'Delete Collections',
      desc: 'Delete entire collection models and schema definitions',
      icon: <Database className="w-4 h-4 text-rose-600" />,
      admin: true,
      editor: false,
      viewer: false
    },
    {
      feature: 'Webhook Management',
      desc: 'Register endpoints, send test pings, pause or delete webhooks',
      icon: <Webhook className="w-4 h-4 text-indigo-600" />,
      admin: true,
      editor: false,
      viewer: false
    },
    {
      feature: 'View & Simulator Preview',
      desc: 'Browse collections, read documents, inspect API endpoints',
      icon: <Eye className="w-4 h-4 text-emerald-600" />,
      admin: true,
      editor: true,
      viewer: true
    }
  ];

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-xs animate-in fade-in duration-200">
      <div className="bg-white rounded-2xl border border-slate-200 shadow-2xl max-w-2xl w-full max-h-[90vh] overflow-y-auto">
        {/* Header */}
        <div className="p-6 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-indigo-600">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Role-Based Access Control (RBAC)
              </h2>
              <p className="text-xs text-slate-500">
                Switch between simulation personas to test permission boundaries and API security
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setShowRoleModal(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Personas Switcher */}
        <div className="p-6 space-y-6">
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-slate-400 block mb-3">
              Select Persona Role
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {allUsers.map((u) => {
                const isCurrent = u.role === role;
                return (
                  <button
                    key={u.id}
                    type="button"
                    onClick={() => switchRole(u.role)}
                    className={`p-3 rounded-xl border text-left transition-all cursor-pointer relative ${
                      isCurrent
                        ? 'border-indigo-600 bg-indigo-50/50 shadow-xs ring-2 ring-indigo-500/10'
                        : 'border-slate-200 hover:border-slate-300 bg-white'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-2">
                      <div
                        className={`w-7 h-7 rounded-full flex items-center justify-center font-bold text-xs ${
                          u.role === 'Admin'
                            ? 'bg-indigo-600 text-white'
                            : u.role === 'Editor'
                            ? 'bg-emerald-600 text-white'
                            : 'bg-amber-600 text-white'
                        }`}
                      >
                        {u.avatar}
                      </div>
                      {isCurrent && (
                        <span className="text-[10px] font-bold text-indigo-700 bg-indigo-100 px-2 py-0.5 rounded-full">
                          Active
                        </span>
                      )}
                    </div>
                    <div className="font-bold text-xs text-slate-900">{u.name}</div>
                    <div className="text-[11px] font-semibold text-indigo-600 mt-0.5">{u.role}</div>
                    <p className="text-[10px] text-slate-500 mt-1.5 line-clamp-2 leading-relaxed">
                      {u.title}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Permissions Matrix */}
          <div>
            <label className="text-xs font-bold uppercase tracking-wider text-slate-400 block mb-3">
              Permissions Matrix
            </label>
            <div className="border border-slate-200 rounded-xl overflow-hidden shadow-xs">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200">
                    <th className="p-3 font-bold text-slate-600">Capability</th>
                    <th className="p-3 text-center font-bold text-indigo-700">Admin</th>
                    <th className="p-3 text-center font-bold text-emerald-700">Editor</th>
                    <th className="p-3 text-center font-bold text-amber-700">Viewer</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {permissionsList.map((row, idx) => (
                    <tr key={idx} className="hover:bg-slate-50/50 transition-colors">
                      <td className="p-3">
                        <div className="flex items-center gap-2">
                          {row.icon}
                          <div>
                            <div className="font-semibold text-slate-900">{row.feature}</div>
                            <div className="text-[11px] text-slate-400">{row.desc}</div>
                          </div>
                        </div>
                      </td>
                      <td className="p-3 text-center">
                        {row.admin ? (
                          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-100 text-emerald-700">
                            <Check className="w-3.5 h-3.5" />
                          </span>
                        ) : (
                          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-100 text-slate-400">
                            <X className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-center">
                        {row.editor ? (
                          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-100 text-emerald-700">
                            <Check className="w-3.5 h-3.5" />
                          </span>
                        ) : (
                          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-100 text-slate-400">
                            <X className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-center">
                        {row.viewer ? (
                          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-emerald-100 text-emerald-700">
                            <Check className="w-3.5 h-3.5" />
                          </span>
                        ) : (
                          <span className="inline-flex items-center justify-center w-5 h-5 rounded-full bg-slate-100 text-slate-400">
                            <X className="w-3.5 h-3.5" />
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="p-5 border-t border-slate-100 bg-slate-50 flex items-center justify-between rounded-b-2xl">
          <div className="text-xs text-slate-500">
            Currently active: <strong className="text-slate-800">{currentUser.name} ({role})</strong>
          </div>
          <button
            type="button"
            onClick={() => setShowRoleModal(false)}
            className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg shadow-xs transition-colors cursor-pointer"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
