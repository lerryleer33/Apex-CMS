import React from 'react';
import { X, Check, Minus, FileText, Sparkles, Database, Webhook, Eye } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { UserRole } from '../types';

export const RoleModal: React.FC = () => {
    const { showRoleModal, setShowRoleModal, role, currentUser } = useAuth();

    if (!showRoleModal) return null;

    const permissionsList = [
        {
            feature: 'Content Authoring',
            desc: 'Create, edit, and update content documents',
            icon: <FileText className="w-3.5 h-3.5" />,
            admin: true,
            editor: true,
            viewer: false
        },
        {
            feature: 'Content Deletion',
            desc: 'Permanently remove content documents',
            icon: <FileText className="w-3.5 h-3.5" />,
            admin: true,
            editor: true,
            viewer: false
        },
        {
            feature: 'AI SEO Optimizer',
            desc: 'Generate metadata, SERP titles, and JSON-LD',
            icon: <Sparkles className="w-3.5 h-3.5" />,
            admin: true,
            editor: true,
            viewer: false
        },
        {
            feature: 'Collection Schema Builder',
            desc: 'Create and modify collection schemas and fields',
            icon: <Database className="w-3.5 h-3.5" />,
            admin: true,
            editor: false,
            viewer: false
        },
        {
            feature: 'Delete Collections',
            desc: 'Delete entire collection models and schema definitions',
            icon: <Database className="w-3.5 h-3.5" />,
            admin: true,
            editor: false,
            viewer: false
        },
        {
            feature: 'Webhook Management',
            desc: 'Register endpoints, send test pings, pause or delete webhooks',
            icon: <Webhook className="w-3.5 h-3.5" />,
            admin: true,
            editor: false,
            viewer: false
        },
        {
            feature: 'View & Simulator Preview',
            desc: 'Browse collections, read documents, inspect API endpoints',
            icon: <Eye className="w-3.5 h-3.5" />,
            admin: true,
            editor: true,
            viewer: true
        }
    ];

    const cell = (allowed: boolean) =>
        allowed ? (
            <Check className="w-3.5 h-3.5 text-ink mx-auto" strokeWidth={2.5} />
        ) : (
            <Minus className="w-3.5 h-3.5 text-ink-faint mx-auto" />
        );

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/70 p-4">
            <div className="bg-paper border border-ink shadow-editorial-lg max-w-2xl w-full max-h-[90vh] overflow-y-auto studio-scroll">
                {/* Header */}
                <div className="px-5 py-4 border-b border-ink flex items-center justify-between sticky top-0 bg-paper">
                    <div>
                        <div className="label-editorial">RBAC</div>
                        <h2 className="font-serif text-2xl tracking-tight text-ink mt-0.5">Permissions matrix</h2>
                    </div>
                    <button
                        onClick={() => setShowRoleModal(false)}
                        className="p-1.5 border border-ink bg-paper hover:bg-accent hover:text-paper hover:border-accent text-ink transition-colors cursor-pointer"
                        aria-label="Close"
                    >
                        <X className="w-4 h-4" />
                    </button>
                </div>

                {/* Current role strip */}
                <div className="px-5 py-3 border-b border-rule bg-paper flex items-center justify-between">
                    <span className="font-mono text-[10px] uppercase tracking-[0.15em] text-ink-soft">
                        Active: <span className="text-ink font-medium">{currentUser.name}</span>
                    </span>
                    <span className="tag-editorial">{role}</span>
                </div>

                {/* Matrix */}
                <table className="w-full text-left border-collapse">
                    <thead>
                        <tr className="border-b border-ink">
                            <th className="px-5 py-2.5 label-editorial font-normal">Capability</th>
                            <th className="px-3 py-2.5 font-mono text-[10px] uppercase tracking-[0.15em] text-accent text-center w-20">
                                Admin
                            </th>
                            <th className="px-3 py-2.5 font-mono text-[10px] uppercase tracking-[0.15em] text-ink-soft text-center w-20">
                                Editor
                            </th>
                            <th className="px-3 py-2.5 font-mono text-[10px] uppercase tracking-[0.15em] text-ink-soft text-center w-20">
                                Viewer
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {permissionsList.map((row) => (
                            <tr key={row.feature} className="border-b border-rule hover:bg-paper transition-colors">
                                <td className="px-5 py-3">
                                    <div className="flex items-start gap-2.5">
                                        <span className="text-accent mt-0.5">{row.icon}</span>
                                        <div>
                                            <div className="text-xs font-semibold text-ink">{row.feature}</div>
                                            <div className="text-[10px] text-ink-soft mt-0.5">{row.desc}</div>
                                        </div>
                                    </div>
                                </td>
                                <td className="py-3 text-center">{cell(row.admin)}</td>
                                <td className="py-3 text-center">{cell(row.editor)}</td>
                                <td className="py-3 text-center">{cell(row.viewer)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>

                {/* Footer */}
                <div className="px-5 py-3 border-t border-ink bg-paper flex items-center justify-between">
                    <span className="font-mono text-[9px] uppercase tracking-[0.18em] text-ink-soft">
                        UI + server enforcement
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
