import React from 'react';
import { ShieldCheck, Edit3, Eye, ArrowRight, ShieldAlert } from 'lucide-react';
import { useAuth } from '../context/AuthContext';

export const RoleBanner: React.FC = () => {
  const { currentUser, role, switchRole, setShowRoleModal, demoUsersEnabled } = useAuth();

  if (role === 'Admin') return null;

  return (
    <div
      className={`border-b text-xs px-4 py-2 flex flex-wrap items-center justify-between gap-3 transition-colors ${role === 'Editor'
          ? 'bg-ink border-ink text-paper'
          : 'bg-accent border-accent text-paper'
        }`}
    >
      <div className="flex items-center gap-2">
        {role === 'Editor' ? (
          <Edit3 className="w-4 h-4 text-ink shrink-0" />
        ) : (
          <Eye className="w-4 h-4 text-accent shrink-0" />
        )}
        <div className="leading-tight">
          <span className="font-bold">{role} Role Active:</span>{' '}
          <span className="text-ink">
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

        {demoUsersEnabled ? (
          <button
            type="button"
            onClick={() => switchRole('Admin')}
            className={`flex items-center gap-1 font-semibold px-2.5 py-1 border text-xs transition-all cursor-pointer ${role === 'Editor'
                ? 'bg-ink hover:bg-accent text-paper border-ink'
                : 'bg-accent hover:bg-accent text-paper border-accent'
              }`}
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span>Switch to Admin</span>
          </button>
        ) : (
          // Without demo accounts there is no shortcut to a higher role: only
          // an Admin can grant one, from the Users tab.
          <span className="flex items-center gap-1.5 font-semibold text-[11px] opacity-90">
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Minta Admin menaikkan role Anda di tab Users</span>
          </span>
        )}
      </div>
    </div>
  );
};
