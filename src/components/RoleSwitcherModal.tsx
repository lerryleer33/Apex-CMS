import React from 'react';
import { X, Check, Minus } from 'lucide-react';
import { useAuth, PRESET_USERS } from '../context/AuthContext';
import { UserRole } from '../types';

const ROLE_META: Record<
    UserRole,
    { label: string; summary: string; capabilities: { text: string; allowed: boolean }[] }
> = {
    Admin: {
        label: 'Administrator',
        summary: 'Complete system control — schemas, collections, webhooks.',
        capabilities: [
            { text: 'Create, edit & delete content items', allowed: true },
            { text: 'AI-assisted SEO & content generator', allowed: true },
            { text: 'Delete collections & modify schemas', allowed: true },
            { text: 'Configure webhooks & trigger test pings', allowed: true }
        ]
    },
    Editor: {
        label: 'Content Editor',
        summary: 'Authoring and publishing rights, no destructive schema access.',
        capabilities: [
            { text: 'Create, edit & delete content items', allowed: true },
            { text: 'AI-assisted SEO & content generator', allowed: true },
            { text: 'Delete collections & modify schemas', allowed: false },
            { text: 'Configure webhooks & trigger test pings', allowed: false }
        ]
    },
    Viewer: {
        label: 'Read-Only Viewer',
        summary: 'Safe preview access for stakeholders and auditors.',
        capabilities: [
            { text: 'Create, edit & delete content items', allowed: false },
            { text: 'AI-assisted SEO & content generator', allowed: false },
            { text: 'Delete collections & modify schemas', allowed: false },
            { text: 'Configure webhooks & trigger test pings', allowed: false }
        ]
    }
};

export const RoleSwitcherModal: React.FC = () => {
    const { currentUser, role, switchUser, showRoleModal, setShowRoleModal } = useAuth();

    if (!showRoleModal) return null;

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/70 p-4">
            <div className="bg-paper border border-ink shadow-editorial-lg max-w-3xl w-full flex flex-col max-h-[90vh]">
                {/* Header */}
                <div className="px-5 py-4 border-b border-ink flex items-center justify-between">
                    <div>
                        <div className="label-editorial">Access Control</div>
                        <h3 className="font-serif text-2xl tracking-tight text-ink mt-0.5">Roles & personas</h3>
                    </div>
                    <button
                        onClick={() => setShowRoleModal(false)}
                        className="p-1.5 border border-ink bg-paper hover:bg-accent hover:text-paper hover:border-accent text-ink transition-colors cursor-pointer"
                        aria-label="Close"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                {/* Active user strip */}
                <div className="px-5 py-3 border-b border-rule bg-paper flex items-center justify-between gap-3">
                    <div className="min-w-0">
                        <span className="label-editorial">Active</span>
                        <span className="ml-3 text-xs font-semibold text-ink">{currentUser.name}</span>
                        <span className="ml-2 font-mono text-[10px] text-ink-soft truncate">{currentUser.email}</span>
                    </div>
                    <span className="tag-editorial">{role}</span>
                </div>

                {/* Role rows */}
                <div className="flex-1 overflow-y-auto studio-scroll">
                    {PRESET_USERS.map((user, idx) => {
                        const isSelected = user.id === currentUser.id;
                        const meta = ROLE_META[user.role];

                        return (
                            <div
                                key={user.id}
                                className={`grid grid-cols-1 md:grid-cols-[13rem_1fr] gap-0 border-b border-rule ${isSelected ? 'bg-paper' : ''
                                    }`}
                            >
                                {/* Persona cell */}
                                <button
                                    type="button"
                                    onClick={() => switchUser(user.id)}
                                    className={`text-left p-5 border-b md:border-b-0 md:border-r border-rule transition-colors cursor-pointer ${isSelected ? 'bg-ink text-paper' : 'hover:bg-paper'
                                        }`}
                                >
                                    <div className="flex items-center justify-between">
                                        <span className={`font-mono text-[10px] ${isSelected ? 'text-accent' : 'text-accent'}`}>
                                            {String(idx + 1).padStart(2, '0')}
                                        </span>
                                        {isSelected && <span className="tag-editorial border-paper text-paper">Active</span>}
                                    </div>
                                    <div className="font-serif text-xl tracking-tight mt-2">{user.name}</div>
                                    <div
                                        className={`font-mono text-[10px] mt-0.5 ${isSelected ? 'text-ink-faint' : 'text-ink-soft'}`}
                                    >
                                        {user.email}
                                    </div>
                                    <div
                                        className={`mt-3 text-[11px] leading-relaxed ${isSelected ? 'text-ink-faint' : 'text-ink-soft'
                                            }`}
                                    >
                                        {user.bio}
                                    </div>
                                    {!isSelected && (
                                        <div className="mt-3 font-mono text-[10px] uppercase tracking-[0.15em] text-accent">
                                            Switch to {user.role} →
                                        </div>
                                    )}
                                </button>

                                {/* Capabilities cell */}
                                <div className="p-5">
                                    <div className="flex items-baseline justify-between gap-3">
                                        <span className="font-serif text-lg tracking-tight">{meta.label}</span>
                                        <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-soft">
                                            {meta.capabilities.filter((c) => c.allowed).length}/{meta.capabilities.length} caps
                                        </span>
                                    </div>
                                    <div className="mt-3 border-t border-rule">
                                        {meta.capabilities.map((cap) => (
                                            <div
                                                key={cap.text}
                                                className="flex items-center gap-2.5 py-1.5 border-b border-rule last:border-b-0"
                                            >
                                                {cap.allowed ? (
                                                    <Check className="w-3.5 h-3.5 text-ink shrink-0" strokeWidth={2.5} />
                                                ) : (
                                                    <Minus className="w-3.5 h-3.5 text-accent shrink-0" />
                                                )}
                                                <span className={`text-[11px] ${cap.allowed ? 'text-ink' : 'text-ink-faint line-through'}`}>
                                                    {cap.text}
                                                </span>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>

                {/* Footer */}
                <div className="px-5 py-3 border-t border-ink bg-paper flex items-center justify-between gap-3">
                    <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-soft">
                        Enforced across UI & REST APIs
                    </span>
                    <button
                        onClick={() => setShowRoleModal(false)}
                        className="btn-editorial btn-primary-editorial px-5 py-2 cursor-pointer"
                    >
                        Done
                    </button>
                </div>
            </div>
        </div>
    );
};
