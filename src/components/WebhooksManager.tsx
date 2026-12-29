import React, { useState, useEffect } from 'react';
import {
    Webhook,
    Plus,
    Send,
    CheckCircle2,
    XCircle,
    AlertCircle,
    Clock,
    ExternalLink,
    Shield,
    Key,
    Copy,
    Check,
    RefreshCw,
    Trash2,
    Edit2,
    Play,
    Layers,
    Terminal,
    FileCode,
    Sparkles,
    ArrowUpRight,
    Filter,
    Eye,
    EyeOff,
    Lock
} from 'lucide-react';
import { CollectionSchema, WebhookSubscription, WebhookDeliveryLog, WebhookEvent } from '../types';
import { useAuth } from '../context/AuthContext';

interface WebhooksManagerProps {
    collections: CollectionSchema[];
    onTriggerMockAction?: (type: 'create' | 'update' | 'delete') => void;
}

export const WebhooksManager: React.FC<WebhooksManagerProps> = ({ collections }) => {
    const { role, permissions, setShowRoleModal, authFetch } = useAuth();
    const [webhooks, setWebhooks] = useState<WebhookSubscription[]>([]);
    const [deliveries, setDeliveries] = useState<WebhookDeliveryLog[]>([]);
    const [loading, setLoading] = useState<boolean>(true);
    const [actionLoading, setActionLoading] = useState<string | null>(null);

    // Modals & UI States
    const [isModalOpen, setIsModalOpen] = useState<boolean>(false);
    const [editingWebhook, setEditingWebhook] = useState<WebhookSubscription | null>(null);
    const [inspectingDelivery, setInspectingDelivery] = useState<WebhookDeliveryLog | null>(null);
    const [activeSubTab, setActiveSubTab] = useState<'endpoints' | 'deliveries' | 'docs'>('endpoints');
    const [copiedId, setCopiedId] = useState<string | null>(null);
    const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});

    // Form State
    const [formName, setFormName] = useState('');
    const [formUrl, setFormUrl] = useState('');
    const [formEvents, setFormEvents] = useState<WebhookEvent[]>([
        'content.create',
        'content.update',
        'content.delete'
    ]);
    const [formCollections, setFormCollections] = useState<string[]>(['*']);
    const [formSecret, setFormSecret] = useState('');
    const [formEnabled, setFormEnabled] = useState(true);
    const [formError, setFormError] = useState('');

    // Fetch Webhooks and Deliveries
    const fetchData = async () => {
        try {
            const [whRes, delRes] = await Promise.all([
                authFetch('/api/webhooks'),
                authFetch('/api/webhooks/deliveries')
            ]);

            if (whRes.ok) {
                const whData = await whRes.json();
                if (whData.success) setWebhooks(whData.data);
            }
            if (delRes.ok) {
                const delData = await delRes.json();
                if (delData.success) setDeliveries(delData.data);
            }
        } catch (err) {
            console.error('Error fetching webhooks data:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
        const interval = setInterval(fetchData, 4000); // Polling for live delivery feedback
        return () => clearInterval(interval);
    }, []);

    // Copy helper
    const handleCopy = (text: string, id: string) => {
        navigator.clipboard.writeText(text);
        setCopiedId(id);
        setTimeout(() => setCopiedId(null), 2000);
    };

    // Toggle Secret visibility
    const toggleSecret = (id: string) => {
        setRevealedSecrets(prev => ({ ...prev, [id]: !prev[id] }));
    };

    // Open Create Modal
    const handleOpenCreate = () => {
        setEditingWebhook(null);
        setFormName('');
        setFormUrl('');
        setFormEvents(['content.create', 'content.update', 'content.delete']);
        setFormCollections(['*']);
        setFormSecret(`whsec_${Math.random().toString(36).substring(2, 10)}${Math.random().toString(36).substring(2, 10)}`);
        setFormEnabled(true);
        setFormError('');
        setIsModalOpen(true);
    };

    // Open Edit Modal
    const handleOpenEdit = (wh: WebhookSubscription) => {
        setEditingWebhook(wh);
        setFormName(wh.name);
        setFormUrl(wh.url);
        setFormEvents([...wh.events]);
        setFormCollections([...wh.collections]);
        setFormSecret(wh.secret || '');
        setFormEnabled(wh.enabled);
        setFormError('');
        setIsModalOpen(true);
    };

    // Apply Preset
    const applyPreset = (presetType: 'revalidate' | 'deploy' | 'search' | 'local') => {
        if (presetType === 'revalidate') {
            setFormName('Next.js / Astro On-Demand Revalidation');
            setFormUrl('https://my-app.vercel.app/api/revalidate');
            setFormEvents(['content.create', 'content.update', 'content.delete']);
            setFormCollections(['articles']);
        } else if (presetType === 'deploy') {
            setFormName('Vercel Static Build Deploy Hook');
            setFormUrl('https://api.vercel.com/v1/integrations/deploy/prj_.../hook_...');
            setFormEvents(['content.create', 'content.update', 'content.delete']);
            setFormCollections(['*']);
        } else if (presetType === 'search') {
            setFormName('Algolia InstantSearch Synchronizer');
            setFormUrl('https://api.search-sync.io/webhook/content');
            setFormEvents(['content.create', 'content.update', 'content.delete']);
            setFormCollections(['*']);
        } else if (presetType === 'local') {
            setFormName('Built-in Mock Receiver (Sandbox)');
            setFormUrl('/api/webhooks/mock-receiver');
            setFormEvents(['content.create', 'content.update', 'content.delete']);
            setFormCollections(['*']);
        }
    };

    // Save Webhook
    const handleSaveWebhook = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!permissions.canManageWebhooks) {
            setFormError('Insufficient permissions: Only users with the Admin role can create or modify webhooks.');
            return;
        }
        if (!formName.trim()) {
            setFormError('Webhook name is required');
            return;
        }
        if (!formUrl.trim()) {
            setFormError('Target URL is required');
            return;
        }
        if (formEvents.length === 0) {
            setFormError('Select at least one event trigger');
            return;
        }

        const payload = {
            name: formName.trim(),
            url: formUrl.trim(),
            events: formEvents,
            collections: formCollections.length > 0 ? formCollections : ['*'],
            secret: formSecret.trim() || undefined,
            enabled: formEnabled
        };

        try {
            if (editingWebhook) {
                const res = await authFetch(`/api/webhooks/${editingWebhook.id}`, {
                    method: 'PUT',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();
                if (!res.ok || !data.success) {
                    setFormError(data.error || 'Failed to update webhook');
                    return;
                }
                setWebhooks(prev => prev.map(w => w.id === data.data.id ? data.data : w));
            } else {
                const res = await authFetch('/api/webhooks', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify(payload)
                });
                const data = await res.json();
                if (!res.ok || !data.success) {
                    setFormError(data.error || 'Failed to register webhook');
                    return;
                }
                setWebhooks(prev => [data.data, ...prev]);
            }
            setIsModalOpen(false);
        } catch (err) {
            setFormError(err instanceof Error ? err.message : 'Failed to save webhook');
        }
    };

    // Toggle Enable/Disable
    const handleToggleEnable = async (wh: WebhookSubscription) => {
        if (!permissions.canManageWebhooks) {
            alert('Modifying webhook status requires the Admin role.');
            return;
        }
        try {
            const res = await authFetch(`/api/webhooks/${wh.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ enabled: !wh.enabled })
            });
            const data = await res.json();
            if (!res.ok || !data.success) {
                alert(data.error || 'Failed to toggle webhook');
                return;
            }
            setWebhooks(prev => prev.map(w => w.id === wh.id ? { ...w, enabled: !w.enabled } : w));
        } catch (err) {
            console.error(err);
        }
    };

    // Delete Webhook
    const handleDeleteWebhook = async (id: string) => {
        if (!permissions.canManageWebhooks) {
            alert('Deleting webhooks requires the Admin role.');
            return;
        }
        if (!confirm('Are you sure you want to delete this webhook subscription?')) return;
        try {
            const res = await authFetch(`/api/webhooks/${id}`, { method: 'DELETE' });
            const data = await res.json();
            if (!res.ok || !data.success) {
                alert(data.error || 'Failed to delete webhook');
                return;
            }
            setWebhooks(prev => prev.filter(w => w.id !== id));
        } catch (err) {
            console.error(err);
        }
    };

    // Test Webhook
    const handleTestWebhook = async (id: string) => {
        if (!permissions.canManageWebhooks) {
            alert('Triggering test webhook notifications requires the Admin role.');
            return;
        }
        setActionLoading(id);
        try {
            const res = await authFetch(`/api/webhooks/${id}/test`, { method: 'POST' });
            const data = await res.json();
            if (!res.ok || !data.success) {
                alert(data.error || 'Failed to execute test ping');
                return;
            }
            if (data.delivery) {
                setDeliveries(prev => [data.delivery, ...prev]);
                // Update local status badge on the webhook
                setWebhooks(prev => prev.map(w => w.id === id ? {
                    ...w,
                    lastDeliveryStatus: data.delivery.status,
                    lastDeliveryStatusCode: data.delivery.statusCode,
                    lastDeliveryAt: data.delivery.timestamp
                } : w));
            }
        } catch (err) {
            console.error('Test dispatch error:', err);
        } finally {
            setActionLoading(null);
        }
    };

    // Clear Delivery Logs
    const handleClearLogs = async () => {
        if (!permissions.canManageWebhooks) {
            alert('Clearing delivery logs requires the Admin role.');
            return;
        }
        try {
            const res = await authFetch('/api/webhooks/deliveries', { method: 'DELETE' });
            const data = await res.json();
            if (!res.ok || !data.success) {
                alert(data.error || 'Failed to clear logs');
                return;
            }
            setDeliveries([]);
        } catch (err) {
            console.error(err);
        }
    };

    // Event Toggle
    const toggleEvent = (event: WebhookEvent) => {
        if (formEvents.includes(event)) {
            setFormEvents(formEvents.filter(e => e !== event));
        } else {
            setFormEvents([...formEvents, event]);
        }
    };

    // Collection Toggle
    const toggleCollection = (slug: string) => {
        if (slug === '*') {
            setFormCollections(['*']);
            return;
        }
        const current = formCollections.filter(c => c !== '*');
        if (current.includes(slug)) {
            const updated = current.filter(c => c !== slug);
            setFormCollections(updated.length === 0 ? ['*'] : updated);
        } else {
            setFormCollections([...current, slug]);
        }
    };

    const activeWebhooksCount = webhooks.filter(w => w.enabled).length;
    const successfulDeliveries = deliveries.filter(d => d.status === 'success').length;
    const successRate = deliveries.length > 0 ? Math.round((successfulDeliveries / deliveries.length) * 100) : 100;

    return (
        <div className="w-full px-4 sm:px-6 lg:px-8 py-6 space-y-8">
            {/* Top Banner & Stat Cards */}
            <div className="space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                    <div>
                        <div className="flex items-center gap-2">
                            <div className="w-8 h-8 bg-ink flex items-center justify-center text-paper ">
                                <Webhook className="w-4 h-4" />
                            </div>
                            <h1 className="text-xl font-bold text-ink tracking-tight">Webhook Notifications</h1>
                            <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 bg-ink text-paper border border-ink">
                                Live Dispatcher
                            </span>
                        </div>
                        <p className="text-xs text-ink-soft mt-1 max-w-2xl">
                            Register HTTP POST endpoints to receive real-time notifications whenever content documents are created, updated, or deleted. Perfect for Next.js ISR on-demand revalidation, search indexers, and deployment pipelines.
                        </p>
                    </div>

                    <div className="flex items-center gap-2">
                        {permissions.canManageWebhooks ? (
                            <button
                                onClick={handleOpenCreate}
                                className="flex items-center gap-1.5 bg-ink hover:bg-accent text-paper px-3.5 py-2 text-xs font-semibold transition-colors cursor-pointer"
                            >
                                <Plus className="w-4 h-4" />
                                <span>Register Webhook</span>
                            </button>
                        ) : (
                            <button
                                type="button"
                                onClick={() => setShowRoleModal(true)}
                                className="flex items-center gap-1.5 bg-wash hover:bg-wash text-ink-soft border border-rule px-3.5 py-2 text-xs font-medium cursor-pointer"
                                title="Registering webhooks requires Admin role"
                            >
                                <Lock className="w-4 h-4 text-ink-faint" />
                                <span>Register Webhook (Admin)</span>
                            </button>
                        )}
                    </div>
                </div>

                {/* Role Notice if not Admin */}
                {!permissions.canManageWebhooks && (
                    <div className="bg-accent border border-accent text-paper p-3.5 text-xs flex items-center justify-between gap-3">
                        <div className="flex items-center gap-2">
                            <Lock className="w-4 h-4 text-accent shrink-0" />
                            <span>
                                <strong>Webhook Management Restricted:</strong> You are currently operating as{' '}
                                <strong>{role}</strong>. Creating webhooks, sending test pings, pausing endpoints, and clearing logs are restricted to Administrators.
                            </span>
                        </div>
                        <button
                            type="button"
                            onClick={() => setShowRoleModal(true)}
                            className="text-xs font-semibold text-accent underline hover:no-underline shrink-0 cursor-pointer"
                        >
                            Switch Role
                        </button>
                    </div>
                )}

                {/* Metrics Grid */}
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div className="bg-paper border border-rule p-4 ">
                        <div className="text-[11px] font-semibold text-ink-faint uppercase tracking-wider">
                            Total Webhooks
                        </div>
                        <div className="text-2xl font-bold text-ink mt-1">
                            {webhooks.length}
                        </div>
                        <div className="text-[11px] text-ink-soft mt-0.5">
                            Configured endpoints
                        </div>
                    </div>

                    <div className="bg-paper border border-rule p-4 ">
                        <div className="text-[11px] font-semibold text-ink uppercase tracking-wider">
                            Active Listeners
                        </div>
                        <div className="text-2xl font-bold text-ink mt-1">
                            {activeWebhooksCount}
                        </div>
                        <div className="text-[11px] text-ink-soft mt-0.5">
                            Receiving live events
                        </div>
                    </div>

                    <div className="bg-paper border border-rule p-4 ">
                        <div className="text-[11px] font-semibold text-accent uppercase tracking-wider">
                            Total Deliveries
                        </div>
                        <div className="text-2xl font-bold text-ink mt-1">
                            {deliveries.length}
                        </div>
                        <div className="text-[11px] text-ink-soft mt-0.5">
                            Dispatches recorded
                        </div>
                    </div>

                    <div className="bg-paper border border-rule p-4 ">
                        <div className="text-[11px] font-semibold text-accent uppercase tracking-wider">
                            Delivery Success
                        </div>
                        <div className="text-2xl font-bold text-ink mt-1">
                            {successRate}%
                        </div>
                        <div className="text-[11px] text-ink-soft mt-0.5">
                            HTTP 2xx response rate
                        </div>
                    </div>
                </div>
            </div>

            {/* Tabs: Endpoints, Deliveries, Documentation */}
            <div className="border-b border-rule flex items-center justify-between">
                <div className="flex items-center gap-6 text-xs font-semibold">
                    <button
                        onClick={() => setActiveSubTab('endpoints')}
                        className={`pb-3 relative transition-colors ${activeSubTab === 'endpoints'
                                ? 'text-accent'
                                : 'text-ink-soft hover:text-ink'
                            }`}
                    >
                        <span>Registered Endpoints ({webhooks.length})</span>
                        {activeSubTab === 'endpoints' && (
                            <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-ink " />
                        )}
                    </button>

                    <button
                        onClick={() => setActiveSubTab('deliveries')}
                        className={`pb-3 relative transition-colors flex items-center gap-1.5 ${activeSubTab === 'deliveries'
                                ? 'text-accent'
                                : 'text-ink-soft hover:text-ink'
                            }`}
                    >
                        <span>Live Delivery Logs</span>
                        <span className="px-1.5 py-0.2 bg-wash text-ink text-[10px]">
                            {deliveries.length}
                        </span>
                        {activeSubTab === 'deliveries' && (
                            <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-ink " />
                        )}
                    </button>

                    <button
                        onClick={() => setActiveSubTab('docs')}
                        className={`pb-3 relative transition-colors ${activeSubTab === 'docs'
                                ? 'text-accent'
                                : 'text-ink-soft hover:text-ink'
                            }`}
                    >
                        <span>Payload Specs & HMAC Verification</span>
                        {activeSubTab === 'docs' && (
                            <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-ink " />
                        )}
                    </button>
                </div>

                {activeSubTab === 'deliveries' && deliveries.length > 0 && (
                    <button
                        onClick={handleClearLogs}
                        className="pb-3 text-xs text-accent hover:text-accent font-medium flex items-center gap-1"
                    >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>Clear Logs</span>
                    </button>
                )}
            </div>

            {/* SUB-TAB 1: ENDPOINTS */}
            {activeSubTab === 'endpoints' && (
                <div className="space-y-4">
                    {webhooks.length === 0 ? (
                        <div className="bg-paper border border-rule p-12 text-center space-y-4 ">
                            <div className="w-12 h-12 bg-paper text-accent mx-auto flex items-center justify-center">
                                <Webhook className="w-6 h-6" />
                            </div>
                            <div>
                                <h3 className="text-base font-bold text-ink">No webhooks configured yet</h3>
                                <p className="text-xs text-ink-soft mt-1 max-w-sm mx-auto">
                                    Register a destination URL to receive live JSON payloads whenever content items are created, modified, or deleted.
                                </p>
                            </div>
                            <button
                                onClick={handleOpenCreate}
                                className="bg-ink hover:bg-accent text-paper text-xs font-semibold px-4 py-2 "
                            >
                                Register Your First Webhook
                            </button>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 gap-4">
                            {webhooks.map((wh) => (
                                <div
                                    key={wh.id}
                                    className={`bg-paper border transition-all p-5 ${wh.enabled ? 'border-rule hover:border-rule' : 'border-rule bg-paper/60 opacity-80'
                                        }`}
                                >
                                    <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
                                        {/* Left: Info & URL */}
                                        <div className="space-y-2 flex-1 min-w-0">
                                            <div className="flex flex-wrap items-center gap-2">
                                                <span className="font-bold text-ink text-sm">{wh.name}</span>

                                                <span
                                                    className={`text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 border ${wh.enabled
                                                            ? 'bg-ink text-paper border-ink'
                                                            : 'bg-wash text-ink-soft border-rule'
                                                        }`}
                                                >
                                                    {wh.enabled ? 'Active' : 'Paused'}
                                                </span>

                                                {/* Last Delivery Status */}
                                                {wh.lastDeliveryStatus && wh.lastDeliveryStatus !== 'idle' && (
                                                    <span
                                                        className={`text-[10px] font-mono font-semibold px-2 py-0.5 flex items-center gap-1 ${wh.lastDeliveryStatus === 'success'
                                                                ? 'bg-ink text-paper border border-ink'
                                                                : 'bg-accent text-paper border border-accent'
                                                            }`}
                                                    >
                                                        {wh.lastDeliveryStatus === 'success' ? (
                                                            <CheckCircle2 className="w-3 h-3 text-ink" />
                                                        ) : (
                                                            <XCircle className="w-3 h-3 text-accent" />
                                                        )}
                                                        <span>
                                                            {wh.lastDeliveryStatusCode ? `${wh.lastDeliveryStatusCode} Response` : 'Failed'}
                                                        </span>
                                                    </span>
                                                )}
                                            </div>

                                            {/* URL Box */}
                                            <div className="flex items-center gap-2 bg-paper border border-rule px-3 py-1.5 max-w-2xl">
                                                <span className="text-[10px] font-bold uppercase tracking-wider text-ink-soft">
                                                    POST
                                                </span>
                                                <code className="text-xs font-mono text-ink flex-1 truncate">
                                                    {wh.url}
                                                </code>
                                                <button
                                                    onClick={() => handleCopy(wh.url, wh.id)}
                                                    className="text-ink-faint hover:text-ink"
                                                    title="Copy destination URL"
                                                >
                                                    {copiedId === wh.id ? (
                                                        <Check className="w-3.5 h-3.5 text-ink" />
                                                    ) : (
                                                        <Copy className="w-3.5 h-3.5" />
                                                    )}
                                                </button>
                                            </div>

                                            {/* Chips: Events & Collections & Secret */}
                                            <div className="flex flex-wrap items-center gap-2 pt-1">
                                                <div className="flex items-center gap-1">
                                                    <span className="text-[10px] font-semibold text-ink-faint uppercase mr-1">Events:</span>
                                                    {wh.events.map(ev => (
                                                        <span
                                                            key={ev}
                                                            className="text-[10px] font-mono px-2 py-0.5 rounded bg-paper text-ink border border-rule font-semibold"
                                                        >
                                                            {ev}
                                                        </span>
                                                    ))}
                                                </div>

                                                <span className="text-ink-faint">•</span>

                                                <div className="flex items-center gap-1">
                                                    <span className="text-[10px] font-semibold text-ink-faint uppercase mr-1">Collections:</span>
                                                    {wh.collections.includes('*') ? (
                                                        <span className="text-[10px] px-2 py-0.5 rounded bg-wash text-ink border border-rule">
                                                            All Collections (*)
                                                        </span>
                                                    ) : (
                                                        wh.collections.map(c => (
                                                            <span
                                                                key={c}
                                                                className="text-[10px] px-2 py-0.5 rounded bg-wash text-ink border border-rule"
                                                            >
                                                                {c}
                                                            </span>
                                                        ))
                                                    )}
                                                </div>

                                                {wh.secret && (
                                                    <>
                                                        <span className="text-ink-faint">•</span>
                                                        <div className="flex items-center gap-1 text-[11px] text-ink-soft font-mono bg-accent border border-accent px-2 py-0.5 rounded">
                                                            <Shield className="w-3 h-3 text-accent" />
                                                            <span>
                                                                {revealedSecrets[wh.id]
                                                                    ? wh.secret
                                                                    : `${wh.secret.substring(0, 6)}••••••••`}
                                                            </span>
                                                            <button
                                                                onClick={() => toggleSecret(wh.id)}
                                                                className="text-ink-faint hover:text-ink ml-1"
                                                            >
                                                                {revealedSecrets[wh.id] ? (
                                                                    <EyeOff className="w-3 h-3" />
                                                                ) : (
                                                                    <Eye className="w-3 h-3" />
                                                                )}
                                                            </button>
                                                        </div>
                                                    </>
                                                )}
                                            </div>
                                        </div>

                                        {/* Right: Actions */}
                                        <div className="flex items-center gap-2 shrink-0 pt-2 lg:pt-0 border-t lg:border-t-0 border-rule">
                                            {/* Test Dispatch Button */}
                                            {permissions.canManageWebhooks ? (
                                                <button
                                                    onClick={() => handleTestWebhook(wh.id)}
                                                    disabled={actionLoading === wh.id}
                                                    className="flex items-center gap-1 text-xs bg-wash hover:bg-wash text-ink font-semibold px-3 py-1.5 border border-rule transition-colors disabled:opacity-50 cursor-pointer"
                                                    title="Send a sample test notification now"
                                                >
                                                    {actionLoading === wh.id ? (
                                                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-accent" />
                                                    ) : (
                                                        <Send className="w-3.5 h-3.5 text-accent" />
                                                    )}
                                                    <span>Test Ping</span>
                                                </button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => setShowRoleModal(true)}
                                                    className="flex items-center gap-1 text-xs bg-paper text-ink-faint font-medium px-2.5 py-1.5 border border-rule cursor-pointer"
                                                    title="Test ping requires Admin role"
                                                >
                                                    <Lock className="w-3 h-3" />
                                                    <span>Test Ping</span>
                                                </button>
                                            )}

                                            {/* Enable/Disable Toggle */}
                                            {permissions.canManageWebhooks ? (
                                                <button
                                                    onClick={() => handleToggleEnable(wh)}
                                                    className={`text-xs font-semibold px-2.5 py-1.5 border transition-colors cursor-pointer ${wh.enabled
                                                            ? 'bg-paper text-ink-soft hover:bg-wash border-rule' : 'bg-ink text-paper hover:bg-accent border-ink'
                                                        }`}
                                                >
                                                    {wh.enabled ? 'Pause' : 'Activate'}
                                                </button>
                                            ) : (
                                                <span
                                                    className={`text-xs px-2.5 py-1.5 border text-ink-faint bg-paper border-rule cursor-not-allowed`}
                                                    title="Toggling webhooks requires Admin role"
                                                >
                                                    {wh.enabled ? 'Active' : 'Paused'}
                                                </span>
                                            )}

                                            {/* Edit */}
                                            {permissions.canManageWebhooks ? (
                                                <button
                                                    onClick={() => handleOpenEdit(wh)}
                                                    className="p-1.5 text-ink-faint hover:text-ink hover:bg-wash transition-colors cursor-pointer"
                                                    title="Edit Webhook"
                                                >
                                                    <Edit2 className="w-4 h-4" />
                                                </button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => setShowRoleModal(true)}
                                                    className="p-1.5 text-ink-faint cursor-pointer"
                                                    title="Editing requires Admin role"
                                                >
                                                    <Lock className="w-4 h-4" />
                                                </button>
                                            )}

                                            {/* Delete */}
                                            {permissions.canManageWebhooks ? (
                                                <button
                                                    onClick={() => handleDeleteWebhook(wh.id)}
                                                    className="p-1.5 text-ink-faint hover:text-accent hover:bg-accent hover:text-paper hover:text-paper transition-colors cursor-pointer"
                                                    title="Delete Webhook"
                                                >
                                                    <Trash2 className="w-4 h-4" />
                                                </button>
                                            ) : null}
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* SUB-TAB 2: DELIVERIES LOG */}
            {activeSubTab === 'deliveries' && (
                <div className="space-y-4">
                    {deliveries.length === 0 ? (
                        <div className="bg-paper border border-rule p-12 text-center space-y-3 ">
                            <Clock className="w-8 h-8 text-ink-faint mx-auto" />
                            <h3 className="text-base font-bold text-ink">No delivery logs recorded yet</h3>
                            <p className="text-xs text-ink-soft max-w-sm mx-auto">
                                Trigger an item creation, update, or deletion in the Content Studio or click "Test Ping" on any registered webhook to inspect live dispatches.
                            </p>
                        </div>
                    ) : (
                        <div className="bg-paper border border-rule overflow-hidden ">
                            <div className="overflow-x-auto">
                                <table className="w-full text-left text-xs">
                                    <thead className="bg-paper text-ink-soft uppercase tracking-wider font-semibold border-b border-rule">
                                        <tr>
                                            <th className="py-3 px-4">Status</th>
                                            <th className="py-3 px-4">Event</th>
                                            <th className="py-3 px-4">Target Webhook & URL</th>
                                            <th className="py-3 px-4">Collection</th>
                                            <th className="py-3 px-4">Latency</th>
                                            <th className="py-3 px-4">Timestamp</th>
                                            <th className="py-3 px-4 text-right">Details</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-rule text-ink">
                                        {deliveries.map((del) => (
                                            <tr key={del.id} className="hover:bg-wash/80 transition-colors">
                                                <td className="py-3 px-4">
                                                    <span
                                                        className={`inline-flex items-center gap-1 font-mono font-bold px-2 py-0.5 text-[11px] ${del.status === 'success'
                                                                ? 'bg-ink text-paper border border-ink'
                                                                : 'bg-accent text-paper border border-accent'
                                                            }`}
                                                    >
                                                        {del.status === 'success' ? (
                                                            <CheckCircle2 className="w-3 h-3 text-ink" />
                                                        ) : (
                                                            <XCircle className="w-3 h-3 text-accent" />
                                                        )}
                                                        <span>{del.statusCode ? `${del.statusCode} OK` : 'ERR'}</span>
                                                    </span>
                                                </td>

                                                <td className="py-3 px-4">
                                                    <span className="font-mono text-[11px] font-bold px-2 py-0.5 rounded bg-paper text-ink border border-rule">
                                                        {del.event}
                                                    </span>
                                                </td>

                                                <td className="py-3 px-4 max-w-xs">
                                                    <div className="font-semibold text-ink truncate">{del.webhookName}</div>
                                                    <div className="text-[11px] font-mono text-ink-soft truncate">{del.url}</div>
                                                </td>

                                                <td className="py-3 px-4">
                                                    <span className="px-2 py-0.5 rounded bg-wash text-ink font-mono text-[11px]">
                                                        {del.collection}
                                                    </span>
                                                </td>

                                                <td className="py-3 px-4 font-mono text-ink-soft text-[11px]">
                                                    {del.durationMs}ms
                                                </td>

                                                <td className="py-3 px-4 text-ink-faint text-[11px]">
                                                    {new Date(del.timestamp).toLocaleTimeString()}
                                                </td>

                                                <td className="py-3 px-4 text-right">
                                                    <button
                                                        onClick={() => setInspectingDelivery(del)}
                                                        className="text-accent hover:text-ink font-semibold text-xs cursor-pointer"
                                                    >
                                                        Inspect Payload →
                                                    </button>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    )}
                </div>
            )}

            {/* SUB-TAB 3: SPECS & DOCUMENTATION */}
            {activeSubTab === 'docs' && (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                    <div className="bg-paper border border-rule p-6 space-y-4">
                        <div className="flex items-center gap-2">
                            <FileCode className="w-5 h-5 text-accent" />
                            <h3 className="text-base font-bold text-ink">HTTP POST Payload Format</h3>
                        </div>
                        <p className="text-xs text-ink-soft leading-relaxed">
                            Every webhook trigger delivers a JSON POST payload containing the event type, ISO timestamp, collection slug, and the full content object.
                        </p>

                        <div className="space-y-2">
                            <span className="text-[11px] font-semibold text-ink">Dispatched HTTP Headers:</span>
                            <pre className="bg-ink text-accent p-3.5 font-mono text-xs overflow-auto leading-relaxed">
                                {`POST /your-endpoint HTTP/1.1
Host: your-domain.com
Content-Type: application/json
User-Agent: Apex-Headless-CMS-Webhooks/1.0
X-CMS-Event: content.create | content.update | content.delete | form.submit | comment.create
X-CMS-Delivery: del_1725791240_8f9c
X-CMS-Signature-256: sha256=3c9b744... (HMAC-SHA256)`}
                            </pre>
                        </div>

                        <div className="space-y-2">
                            <span className="text-[11px] font-semibold text-ink">Dispatched JSON Body:</span>
                            <pre className="bg-ink text-paper p-3.5 font-mono text-xs overflow-auto leading-relaxed">
                                {`{
 "event": "content.update",
 "timestamp": "2026-09-08T15:46:24.120Z",
 "collection": "articles",
 "data": {
 "id": "item_1725791230",
 "slug": "headless-cms-seo-guide",
 "status": "published",
 "data": {
 "title": "Headless CMS SEO Guide",
 "excerpt": "Technical best practices...",
 "content": "..."
 },
 "seo": {
 "metaTitle": "Headless CMS SEO Guide | Complete 2026",
 "metaDescription": "...",
 "focusKeyword": "headless cms seo"
 },
 "createdAt": "2026-09-08T15:00:00.000Z",
 "updatedAt": "2026-09-08T15:46:24.000Z",
 "publishedAt": "2026-09-08T15:46:24.000Z"
 }
}`}
                            </pre>
                        </div>
                    </div>

                    <div className="bg-paper border border-rule p-6 space-y-4">
                        <div className="flex items-center gap-2">
                            <Shield className="w-5 h-5 text-ink" />
                            <h3 className="text-base font-bold text-ink">Verifying HMAC-SHA256 Signatures</h3>
                        </div>
                        <p className="text-xs text-ink-soft leading-relaxed">
                            To verify that the webhook payload originated from your CMS and was not tampered with, compute the HMAC-SHA256 digest of the raw request body with your secret key and compare it to <code className="text-accent font-mono">X-CMS-Signature-256</code>.
                        </p>

                        <div className="space-y-2">
                            <span className="text-[11px] font-semibold text-ink">Next.js / Node.js Route Handler Example:</span>
                            <pre className="bg-ink text-accent p-3.5 font-mono text-xs overflow-auto leading-relaxed">
                                {`import crypto from 'crypto';
import { revalidatePath } from 'next/cache';

export async function POST(req: Request) {
 const secret = process.env.CMS_WEBHOOK_SECRET!;
 const signature = req.headers.get('x-cms-signature-256');
 const rawBody = await req.text();

 // Validate HMAC
 const expectedSig = 'sha256=' + crypto
 .createHmac('sha256', secret)
 .update(rawBody)
 .digest('hex');

 if (signature !== expectedSig) {
 return new Response('Invalid signature', { status: 401 });
 }

 const payload = JSON.parse(rawBody);
 console.log('Event received:', payload.event);

 // Trigger Next.js On-Demand ISR Revalidation
 if (payload.collection === 'articles') {
 revalidatePath('/blog');
 revalidatePath('/blog/' + payload.data.slug);
 }

 return Response.json({ revalidated: true });
}`}
                            </pre>
                        </div>
                    </div>
                </div>
            )}

            {/* REGISTER / EDIT WEBHOOK MODAL */}
            {isModalOpen && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 backdrop-blur-xs p-4">
                    <div className="bg-paper max-w-xl w-full border border-rule overflow-hidden flex flex-col max-h-[90vh]">
                        <div className="px-6 py-4 border-b border-rule flex items-center justify-between">
                            <div>
                                <h3 className="font-bold text-ink text-base">
                                    {editingWebhook ? 'Edit Webhook Subscription' : 'Register New Webhook Endpoint'}
                                </h3>
                                <p className="text-xs text-ink-soft mt-0.5">
                                    Configure the destination URL and event filters.
                                </p>
                            </div>
                            <button
                                onClick={() => setIsModalOpen(false)}
                                className="text-ink-faint hover:text-ink text-lg font-bold"
                            >
                                ✕
                            </button>
                        </div>

                        <form onSubmit={handleSaveWebhook} className="p-6 space-y-5 overflow-y-auto flex-1 text-xs">
                            {formError && (
                                <div className="p-3 bg-accent border border-accent text-paper text-xs flex items-center gap-2">
                                    <AlertCircle className="w-4 h-4 shrink-0" />
                                    <span>{formError}</span>
                                </div>
                            )}

                            {/* Presets Quick Bar */}
                            {!editingWebhook && (
                                <div className="space-y-1.5">
                                    <label className="text-ink-soft font-semibold block text-[11px]">
                                        Quick Presets:
                                    </label>
                                    <div className="flex flex-wrap gap-2">
                                        <button
                                            type="button"
                                            onClick={() => applyPreset('local')}
                                            className="px-2.5 py-1 bg-paper text-ink hover:bg-wash border border-rule font-semibold cursor-pointer"
                                        >
                                            ⚡ Sandbox Mock Receiver
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => applyPreset('revalidate')}
                                            className="px-2.5 py-1 bg-wash hover:bg-wash text-ink border border-rule font-semibold cursor-pointer"
                                        >
                                            Next.js ISR
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => applyPreset('deploy')}
                                            className="px-2.5 py-1 bg-wash hover:bg-wash text-ink border border-rule font-semibold cursor-pointer"
                                        >
                                            Vercel Deploy
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => applyPreset('search')}
                                            className="px-2.5 py-1 bg-wash hover:bg-wash text-ink border border-rule font-semibold cursor-pointer"
                                        >
                                            Search Indexer
                                        </button>
                                    </div>
                                </div>
                            )}

                            {/* Name */}
                            <div>
                                <label className="text-ink font-semibold block mb-1">
                                    Webhook Name <span className="text-accent">*</span>
                                </label>
                                <input
                                    type="text"
                                    value={formName}
                                    onChange={(e) => setFormName(e.target.value)}
                                    placeholder="e.g. Next.js On-Demand Revalidation"
                                    className="w-full bg-paper border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent focus:border-accent"
                                />
                            </div>

                            {/* URL */}
                            <div>
                                <label className="text-ink font-semibold block mb-1">
                                    Target Destination URL (HTTP POST) <span className="text-accent">*</span>
                                </label>
                                <input
                                    type="text"
                                    value={formUrl}
                                    onChange={(e) => setFormUrl(e.target.value)}
                                    placeholder="https://my-domain.com/api/webhooks or /api/webhooks/mock-receiver"
                                    className="w-full font-mono bg-paper border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent focus:border-accent"
                                />
                                <p className="text-[11px] text-ink-faint mt-1">
                                    Accepts HTTPS external URLs or relative internal paths like <code className="text-accent">/api/webhooks/mock-receiver</code>.
                                </p>
                            </div>

                            {/* Event Triggers */}
                            <div>
                                <label className="text-ink font-semibold block mb-2">
                                    Event Triggers <span className="text-accent">*</span>
                                </label>
                                <div className="grid grid-cols-3 gap-2">
                                    {(['content.create', 'content.update', 'content.delete', 'form.submit', 'comment.create'] as WebhookEvent[]).map((ev) => {
                                        const isSelected = formEvents.includes(ev);
                                        return (
                                            <button
                                                key={ev}
                                                type="button"
                                                onClick={() => toggleEvent(ev)}
                                                className={`p-2.5 border text-center transition-all cursor-pointer ${isSelected
                                                        ? 'bg-paper border-ink text-ink font-bold'
                                                        : 'bg-paper border-rule text-ink-soft hover:bg-wash'
                                                    }`}
                                            >
                                                <div className="font-mono text-xs">{ev}</div>
                                                <div className="text-[10px] text-ink-faint mt-0.5">
                                                    {ev === 'content.create' && 'New item created'}
                                                    {ev === 'content.update' && 'Item modified'}
                                                    {ev === 'content.delete' && 'Item removed'}
                                                    {ev === 'form.submit' && 'Form message received'}
                                                    {ev === 'comment.create' && 'Comment awaiting moderation'}
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* Collections Scope */}
                            <div>
                                <label className="text-ink font-semibold block mb-2">
                                    Collection Scope Filter
                                </label>
                                <div className="flex flex-wrap gap-2">
                                    <button
                                        type="button"
                                        onClick={() => toggleCollection('*')}
                                        className={`px-3 py-1.5 border text-xs font-semibold cursor-pointer ${formCollections.includes('*')
                                                ? 'bg-ink text-paper border-ink'
                                                : 'bg-paper text-ink-soft border-rule hover:bg-wash'
                                            }`}
                                    >
                                        All Collections (*)
                                    </button>

                                    {collections.map(c => {
                                        const isSelected = formCollections.includes(c.slug);
                                        return (
                                            <button
                                                key={c.id}
                                                type="button"
                                                onClick={() => toggleCollection(c.slug)}
                                                className={`px-3 py-1.5 border text-xs font-semibold cursor-pointer ${isSelected
                                                        ? 'bg-ink text-paper border-ink'
                                                        : 'bg-paper text-ink-soft border-rule hover:bg-wash'
                                                    }`}
                                            >
                                                {c.name} ({c.slug})
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            {/* HMAC Secret */}
                            <div>
                                <div className="flex items-center justify-between mb-1">
                                    <label className="text-ink font-semibold">
                                        HMAC-SHA256 Signing Secret
                                    </label>
                                    <button
                                        type="button"
                                        onClick={() => setFormSecret(`whsec_${Math.random().toString(36).substring(2, 10)}${Math.random().toString(36).substring(2, 10)}`)}
                                        className="text-accent hover:text-ink text-[11px] font-semibold"
                                    >
                                        Generate Random Secret
                                    </button>
                                </div>
                                <div className="relative">
                                    <input
                                        type="text"
                                        value={formSecret}
                                        onChange={(e) => setFormSecret(e.target.value)}
                                        placeholder="Optional secret key used to sign the payload header"
                                        className="w-full font-mono bg-paper border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent focus:border-accent"
                                    />
                                    <Shield className="w-4 h-4 text-ink-faint absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                                </div>
                            </div>

                            {/* Enabled toggle */}
                            <div className="flex items-center gap-2 pt-1">
                                <input
                                    type="checkbox"
                                    id="enabledCheck"
                                    checked={formEnabled}
                                    onChange={(e) => setFormEnabled(e.target.checked)}
                                    className="rounded text-accent focus:border-accent"
                                />
                                <label htmlFor="enabledCheck" className="text-ink font-semibold cursor-pointer">
                                    Activate webhook immediately upon saving
                                </label>
                            </div>

                            <div className="pt-4 border-t border-rule flex items-center justify-end gap-2">
                                <button
                                    type="button"
                                    onClick={() => setIsModalOpen(false)}
                                    className="px-4 py-2 border border-rule text-ink-soft hover:bg-wash font-semibold cursor-pointer"
                                >
                                    Cancel
                                </button>
                                <button
                                    type="submit"
                                    className="px-4 py-2 bg-ink hover:bg-accent text-paper font-semibold cursor-pointer"
                                >
                                    {editingWebhook ? 'Save Changes' : 'Register Webhook'}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* INSPECT DELIVERY DRAWER / MODAL */}
            {inspectingDelivery && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 backdrop-blur-xs p-4">
                    <div className="bg-paper max-w-2xl w-full border border-rule overflow-hidden flex flex-col max-h-[90vh]">
                        <div className="px-6 py-4 border-b border-rule flex items-center justify-between">
                            <div className="flex items-center gap-2">
                                <span
                                    className={`font-mono font-bold px-2 py-0.5 rounded text-xs ${inspectingDelivery.status === 'success'
                                            ? 'bg-ink text-paper border border-ink'
                                            : 'bg-accent text-paper border border-accent'
                                        }`}
                                >
                                    {inspectingDelivery.statusCode ? `${inspectingDelivery.statusCode} OK` : 'FAILED'}
                                </span>
                                <h3 className="font-bold text-ink text-sm">
                                    Webhook Delivery #{inspectingDelivery.id}
                                </h3>
                            </div>
                            <button
                                onClick={() => setInspectingDelivery(null)}
                                className="text-ink-faint hover:text-ink text-lg font-bold"
                            >
                                ✕
                            </button>
                        </div>

                        <div className="p-6 space-y-4 overflow-y-auto text-xs">
                            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-paper p-3 border border-rule">
                                <div>
                                    <div className="text-[10px] text-ink-faint font-semibold uppercase">Event</div>
                                    <div className="font-mono font-bold text-ink mt-0.5">{inspectingDelivery.event}</div>
                                </div>
                                <div>
                                    <div className="text-[10px] text-ink-faint font-semibold uppercase">Duration</div>
                                    <div className="font-mono text-ink mt-0.5">{inspectingDelivery.durationMs}ms</div>
                                </div>
                                <div>
                                    <div className="text-[10px] text-ink-faint font-semibold uppercase">Target URL</div>
                                    <div className="font-mono text-ink mt-0.5 truncate" title={inspectingDelivery.url}>
                                        {inspectingDelivery.url}
                                    </div>
                                </div>
                                <div>
                                    <div className="text-[10px] text-ink-faint font-semibold uppercase">Dispatched At</div>
                                    <div className="text-ink mt-0.5">
                                        {new Date(inspectingDelivery.timestamp).toLocaleTimeString()}
                                    </div>
                                </div>
                            </div>

                            {/* Signature */}
                            {inspectingDelivery.signature && (
                                <div className="space-y-1">
                                    <div className="text-ink font-semibold">X-CMS-Signature-256 Header:</div>
                                    <div className="font-mono bg-ink text-accent p-2.5 truncate">
                                        {inspectingDelivery.signature}
                                    </div>
                                </div>
                            )}

                            {/* Error if any */}
                            {inspectingDelivery.error && (
                                <div className="p-3 bg-accent border border-accent text-paper">
                                    <span className="font-bold">Error: </span>
                                    {inspectingDelivery.error}
                                </div>
                            )}

                            {/* Dispatched Payload */}
                            <div className="space-y-1">
                                <div className="flex items-center justify-between">
                                    <span className="text-ink font-semibold">Dispatched JSON Request Body:</span>
                                    <button
                                        onClick={() => handleCopy(JSON.stringify(inspectingDelivery.payload, null, 2), 'del_payload')}
                                        className="text-accent hover:text-ink font-medium"
                                    >
                                        {copiedId === 'del_payload' ? 'Copied!' : 'Copy JSON'}
                                    </button>
                                </div>
                                <pre className="bg-ink text-paper p-3.5 font-mono text-xs overflow-auto max-h-56 leading-relaxed">
                                    {JSON.stringify(inspectingDelivery.payload, null, 2)}
                                </pre>
                            </div>

                            {/* Response Body received */}
                            {inspectingDelivery.responseBody && (
                                <div className="space-y-1">
                                    <span className="text-ink font-semibold">Server Response Body Received:</span>
                                    <pre className="bg-wash text-ink p-3 font-mono text-xs overflow-auto max-h-36 leading-relaxed border border-rule">
                                        {inspectingDelivery.responseBody}
                                    </pre>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
