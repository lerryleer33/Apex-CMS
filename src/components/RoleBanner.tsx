import React from 'react';
import { ShieldCheck, Edit3, Eye, ArrowRight, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export const RoleBanner: React.FC = () => {
  const { currentUser, role, switchRole, setShowRoleModal } = useAuth();

  if (role === 'Admin') return null;

  return (
    <div
      className={`border-b text-xs px-4 py-2 flex flex-wrap items-center justify-between gap-3 transition-colors ${
        role === 'Editor'
          ? 'bg-emerald-50/80 border-emerald-200 text-emerald-900'
          : 'bg-amber-50/80 border-amber-200 text-amber-900'
      }`}
    >
      <div className="flex items-center gap-2">
        {role === 'Editor' ? (
          <Edit3 className="w-4 h-4 text-emerald-600 shrink-0" />
        ) : (
          <Eye className="w-4 h-4 text-amber-600 shrink-0" />
        )}
        <div className="leading-tight">
          <span className="font-bold">{role} Role Active:</span>{' '}
          <span className="text-slate-700">
            {role === 'Editor'
              ? 'You can create, edit, and publish content items. Collection schema deletion and webhook configurations are restricted to Admin.'
              : 'CMS is in Read-Only mode. Content authoring, schema changes, and webhook actions are disabled.'}
          </span>
        </div>
      </div>

      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => setShowRoleModal(true)}
          className="text-xs underline hover:no-underline font-semibold cursor-pointer opacity-80 hover:opacity-100"
        >
          View Permissions
        </button>
        <button
          type="button"
          onClick={() => switchRole('Admin')}
          className={`flex items-center gap-1 font-semibold px-2.5 py-1 rounded-lg border text-xs shadow-2xs transition-all cursor-pointer ${
            role === 'Editor'
              ? 'bg-emerald-600 hover:bg-emerald-700 text-white border-emerald-700'
              : 'bg-amber-600 hover:bg-amber-700 text-white border-amber-700'
          }`}
        >
          <ShieldCheck className="w-3.5 h-3.5" />
          <span>Switch to Admin</span>
        </button>
      </div>
    </div>
  );
};
