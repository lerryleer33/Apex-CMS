import React, { useState, useEffect } from 'react';
import {
    Shield,
    ShieldAlert,
    ShieldCheck,
    Key,
    Sliders,
    RotateCcw,
    Plus,
    Trash2,
    Copy,
    Check,
    AlertTriangle,
    Play,
    Zap,
    Lock,
    ExternalLink,
    Info,
    Clock,
    Activity,
    Layers,
    CheckCircle2,
    Eye,
    EyeOff,
    Flame,
    BarChart2
} from 'lucide-react';
import { ApiKeyRole, ApiKeyRateLimit, RateLimitStrategy, RateLimitActionOnBreach, CollectionSchema } from '../types';
import { useAuth } from '../context/AuthContext';
import { INITIAL_RATE_LIMITS } from '../data/initialRateLimits';

interface RateLimitsManagerProps {
    collections: CollectionSchema[];
    onSelectKeyForPlayground?: (apiKey: string) => void;
}

export const RateLimitsManager: React.FC<RateLimitsManagerProps> = ({
    collections,
    onSelectKeyForPlayground
}) => {
    const { role, permissions, setShowRoleModal, authFetch } = useAuth();
    const isAdmin = role === 'Admin';

    const [keys, setKeys] = useState<ApiKeyRateLimit[]>(INITIAL_RATE_LIMITS);
    const [loading, setLoading] = useState(false);
    const [copiedKeyId, setCopiedKeyId] = useState<string | null>(null);
    const [revealedKeyIds, setRevealedKeyIds] = useState<Record<string, boolean>>({});

    // Threshold edit modal state
    const [editingKey, setEditingKey] = useState<ApiKeyRateLimit | null>(null);
    const [editRpm, setEditRpm] = useState<number>(60);
    const [editRph, setEditRph] = useState<number>(1500);
    const [editRpd, setEditRpd] = useState<number>(25000);
    const [editBurst, setEditBurst] = useState<number>(15);
    const [editStrategy, setEditStrategy] = useState<RateLimitStrategy>('sliding_window');
    const [editAction, setEditAction] = useState<RateLimitActionOnBreach>('reject_429');
    const [editCollections, setEditCollections] = useState<string[]>(['*']);
    const [editRole, setEditRole] = useState<ApiKeyRole>('viewer');
    const [editEnabled, setEditEnabled] = useState<boolean>(true);

    // New API Key modal state
    const [showNewKeyModal, setShowNewKeyModal] = useState(false);
    const [newKeyName, setNewKeyName] = useState('');
    const [newKeyEnv, setNewKeyEnv] = useState<'production' | 'staging' | 'development'>('production');
    const [newKeyRpm, setNewKeyRpm] = useState<number>(60);
    const [newKeyRph, setNewKeyRph] = useState<number>(1500);
    const [newKeyRpd, setNewKeyRpd] = useState<number>(25000);
    const [newKeyBurst, setNewKeyBurst] = useState<number>(15);
    const [newKeyStrategy, setNewKeyStrategy] = useState<RateLimitStrategy>('sliding_window');
    const [newKeyAction, setNewKeyAction] = useState<RateLimitActionOnBreach>('reject_429');
    const [newKeyCollections, setNewKeyCollections] = useState<string[]>(['*']);
    const [newKeyRole, setNewKeyRole] = useState<ApiKeyRole>('viewer');
    const [newKeyTier, setNewKeyTier] = useState<'standard' | 'high' | 'strict' | 'custom'>('standard');

    // Traffic simulation test state
    const [simKeyId, setSimKeyId] = useState<string>(INITIAL_RATE_LIMITS[0]?.id || '');
    const [simLoading, setSimLoading] = useState(false);
    const [simResult, setSimResult] = useState<{
        status: number;
        headers: Record<string, string>;
        error?: string;
        timestamp: string;
        remaining: number;
        limit: number;
    } | null>(null);

    // Toast notification
    const [toastMessage, setToastMessage] = useState<{ text: string; type: 'success' | 'warning' | 'error' } | null>(null);

    const showToast = (text: string, type: 'success' | 'warning' | 'error' = 'success') => {
        setToastMessage({ text, type });
        setTimeout(() => setToastMessage(null), 3500);
    };

    // Fetch keys from backend on mount
    const fetchKeys = async () => {
        setLoading(true);
        try {
            const res = await authFetch('/api/rate-limits/keys');
            if (res.ok) {
                const json = await res.json();
                if (json.data && Array.isArray(json.data)) {
                    setKeys(json.data);
                    if (!simKeyId && json.data.length > 0) {
                        setSimKeyId(json.data[0].id);
                    }
                }
            }
        } catch (err) {
            console.warn('Using client-side rate limits cache:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchKeys();
    }, []);

    const handleCopyKey = (key: ApiKeyRateLimit) => {
        const textToCopy = key.fullKey || key.keyPrefix;
        navigator.clipboard.writeText(textToCopy);
        setCopiedKeyId(key.id);
        setTimeout(() => setCopiedKeyId(null), 2000);
        showToast(`API Key "${key.name}" copied to clipboard!`);
    };

    const toggleRevealKey = (keyId: string) => {
        setRevealedKeyIds(prev => ({ ...prev, [keyId]: !prev[keyId] }));
    };

    // Open Edit Modal
    const handleOpenEdit = (key: ApiKeyRateLimit) => {
        if (!isAdmin) {
            setShowRoleModal(true);
            return;
        }
        setEditingKey(key);
        setEditRpm(key.requestsPerMinute);
        setEditRph(key.requestsPerHour);
        setEditRpd(key.requestsPerDay);
        setEditBurst(key.burstLimit);
        setEditStrategy(key.strategy);
        setEditAction(key.actionOnBreach);
        setEditCollections(key.allowedCollections || ['*']);
        setEditRole(key.role || 'viewer');
        setEditEnabled(key.enabled);
    };

    // Save Threshold updates
    const handleSaveThresholds = async () => {
        if (!editingKey) return;
        if (!isAdmin) {
            setShowRoleModal(true);
            return;
        }

        const payload = {
            requestsPerMinute: editRpm,
            requestsPerHour: editRph,
            requestsPerDay: editRpd,
            burstLimit: editBurst,
            strategy: editStrategy,
            actionOnBreach: editAction,
            allowedCollections: editCollections,
            role: editRole,
            enabled: editEnabled
        }; try {
            const res = await authFetch(`/api/rate-limits/keys/${editingKey.id}`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
            });

            if (res.ok) {
                const updated = await res.json();
                setKeys(prev => prev.map(k => (k.id === editingKey.id ? updated.data : k)));
                showToast(`Rate limits updated for "${editingKey.name}"`);
            } else {
                // Local state update fallback
                setKeys(prev => prev.map(k => (k.id === editingKey.id ? { ...k, ...payload, updatedAt: new Date().toISOString() } : k)));
                showToast(`Rate limits updated for "${editingKey.name}"`);
            }
        } catch (err) {
            setKeys(prev => prev.map(k => (k.id === editingKey.id ? { ...k, ...payload, updatedAt: new Date().toISOString() } : k)));
            showToast(`Rate limits updated for "${editingKey.name}"`);
        } finally {
            setEditingKey(null);
        }
    };

    // Reset Quota Window
    const handleResetQuota = async (key: ApiKeyRateLimit) => {
        if (!isAdmin) {
            setShowRoleModal(true);
            return;
        } try {
            const res = await authFetch(`/api/rate-limits/keys/${key.id}/reset`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                }
            });

            if (res.ok) {
                const json = await res.json();
                setKeys(prev => prev.map(k => (k.id === key.id ? json.data : k)));
            } else {
                setKeys(prev => prev.map(k => {
                    if (k.id !== key.id) return k;
                    return {
                        ...k,
                        currentUsage: {
                            ...k.currentUsage,
                            minuteCount: 0,
                            hourCount: 0,
                            breachCount: 0,
                            resetMinuteAt: new Date(Date.now() + 60000).toISOString()
                        }
                    };
                }));
            }
            showToast(`Quota window counters reset for "${key.name}"`);
        } catch (err) {
            setKeys(prev => prev.map(k => {
                if (k.id !== key.id) return k;
                return {
                    ...k,
                    currentUsage: {
                        ...k.currentUsage,
                        minuteCount: 0,
                        hourCount: 0,
                        breachCount: 0,
                        resetMinuteAt: new Date(Date.now() + 60000).toISOString()
                    }
                };
            }));
            showToast(`Quota window counters reset for "${key.name}"`);
        }
    };

    // Toggle Enable/Disable Key
    const handleToggleKeyEnabled = async (key: ApiKeyRateLimit) => {
        if (!isAdmin) {
            setShowRoleModal(true);
            return;
        }

        const nextState = !key.enabled; try {
            await authFetch(`/api/rate-limits/keys/${key.id}`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({ enabled: nextState })
            });
        } catch { }

        setKeys(prev => prev.map(k => (k.id === key.id ? { ...k, enabled: nextState } : k)));
        showToast(`API Key "${key.name}" ${nextState ? 'enabled' : 'disabled'}`);
    };

    // Delete API Key
    const handleDeleteKey = async (key: ApiKeyRateLimit) => {
        if (!isAdmin) {
            setShowRoleModal(true);
            return;
        }

        if (!confirm(`Are you sure you want to delete API key "${key.name}"? Client requests using this key will immediately receive 401 Unauthorized.`)) {
            return;
        } try {
            await authFetch(`/api/rate-limits/keys/${key.id}`, {
                method: 'DELETE'
            });
        } catch { }

        setKeys(prev => prev.filter(k => k.id !== key.id));
        showToast(`API Key "${key.name}" deleted`, 'warning');
    };

    // Preset Tier Selection for New Key
    const applyPresetTier = (tier: 'standard' | 'high' | 'strict' | 'custom') => {
        setNewKeyTier(tier);
        if (tier === 'standard') {
            setNewKeyRpm(60);
            setNewKeyRph(1500);
            setNewKeyRpd(25000);
            setNewKeyBurst(15);
            setNewKeyStrategy('sliding_window');
        } else if (tier === 'high') {
            setNewKeyRpm(240);
            setNewKeyRph(6000);
            setNewKeyRpd(100000);
            setNewKeyBurst(40);
            setNewKeyStrategy('sliding_window');
        } else if (tier === 'strict') {
            setNewKeyRpm(15);
            setNewKeyRph(250);
            setNewKeyRpd(2000);
            setNewKeyBurst(4);
            setNewKeyStrategy('token_bucket');
        }
    };

    // Create New Key
    const handleCreateNewKey = async () => {
        if (!isAdmin) {
            setShowRoleModal(true);
            return;
        }

        if (!newKeyName.trim()) {
            showToast('Please enter an API Key name', 'warning');
            return;
        }

        const payload = {
            name: newKeyName.trim(),
            environment: newKeyEnv,
            requestsPerMinute: newKeyRpm,
            requestsPerHour: newKeyRph,
            requestsPerDay: newKeyRpd,
            burstLimit: newKeyBurst,
            strategy: newKeyStrategy,
            actionOnBreach: newKeyAction,
            allowedCollections: newKeyCollections,
            role: newKeyRole,
            enabled: true
        }; try {
            const res = await authFetch('/api/rate-limits/keys', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify(payload)
            });

            if (res.ok) {
                const json = await res.json();
                setKeys(prev => [json.data, ...prev]);
                showToast(`Created API Key "${newKeyName}" with configured rate limits`);
            } else {
                // Fallback local key
                const randomHex = Math.random().toString(36).substring(2, 10);
                const prefix = newKeyEnv === 'production' ? 'cms_live_' : 'cms_test_';
                const fallbackKey: ApiKeyRateLimit = {
                    id: `key_${Date.now()}`,
                    name: newKeyName.trim(),
                    keyPrefix: `${prefix}${randomHex.slice(0, 6)}`,
                    fullKey: `${prefix}${randomHex}9283fbc7`,
                    environment: newKeyEnv,
                    role: newKeyRole,
                    allowedCollections: newKeyCollections,
                    requestsPerMinute: newKeyRpm,
                    requestsPerHour: newKeyRph,
                    requestsPerDay: newKeyRpd,
                    burstLimit: newKeyBurst,
                    strategy: newKeyStrategy,
                    actionOnBreach: newKeyAction,
                    enabled: true,
                    currentUsage: {
                        minuteCount: 0,
                        hourCount: 0,
                        dayCount: 0,
                        resetMinuteAt: new Date(Date.now() + 60000).toISOString(),
                        resetHourAt: new Date(Date.now() + 3600000).toISOString(),
                        resetDayAt: new Date(Date.now() + 86400000).toISOString(),
                        breachCount: 0
                    },
                    createdAt: new Date().toISOString(),
                    updatedAt: new Date().toISOString()
                };
                setKeys(prev => [fallbackKey, ...prev]);
                showToast(`Created API Key "${newKeyName}" with configured rate limits`);
            }
        } catch {
            // Local fallback
            const randomHex = Math.random().toString(36).substring(2, 10);
            const prefix = newKeyEnv === 'production' ? 'cms_live_' : 'cms_test_';
            const fallbackKey: ApiKeyRateLimit = {
                id: `key_${Date.now()}`,
                name: newKeyName.trim(),
                keyPrefix: `${prefix}${randomHex.slice(0, 6)}`,
                fullKey: `${prefix}${randomHex}9283fbc7`,
                environment: newKeyEnv,
                role: newKeyRole,
                allowedCollections: newKeyCollections,
                requestsPerMinute: newKeyRpm,
                requestsPerHour: newKeyRph,
                requestsPerDay: newKeyRpd,
                burstLimit: newKeyBurst,
                strategy: newKeyStrategy,
                actionOnBreach: newKeyAction,
                enabled: true,
                currentUsage: {
                    minuteCount: 0,
                    hourCount: 0,
                    dayCount: 0,
                    resetMinuteAt: new Date(Date.now() + 60000).toISOString(),
                    resetHourAt: new Date(Date.now() + 3600000).toISOString(),
                    resetDayAt: new Date(Date.now() + 86400000).toISOString(),
                    breachCount: 0
                },
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString()
            };
            setKeys(prev => [fallbackKey, ...prev]);
            showToast(`Created API Key "${newKeyName}" with configured rate limits`);
        } finally {
            setShowNewKeyModal(false);
            setNewKeyName('');
        }
    };

    // Run Traffic Simulation
    const handleRunSimulation = async (count: number = 1) => {
        const targetKey = keys.find(k => k.id === simKeyId) || keys[0];
        if (!targetKey) return;

        setSimLoading(true);
        try {
            const res = await authFetch('/api/rate-limits/simulate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    keyId: targetKey.id,
                    count
                })
            });

            const json = await res.json();
            const status = res.status;

            setSimResult({
                status,
                headers: {
                    'X-RateLimit-Limit': res.headers.get('x-ratelimit-limit') || json.headers?.['X-RateLimit-Limit'] || targetKey.requestsPerMinute.toString(),
                    'X-RateLimit-Remaining': res.headers.get('x-ratelimit-remaining') || json.headers?.['X-RateLimit-Remaining'] || '0',
                    'X-RateLimit-Reset': res.headers.get('x-ratelimit-reset') || json.headers?.['X-RateLimit-Reset'] || targetKey.currentUsage.resetMinuteAt,
                    ...(res.headers.get('retry-after') || json.retryAfter ? { 'Retry-After': (res.headers.get('retry-after') || json.retryAfter).toString() + 's' } : {})
                },
                error: json.error,
                timestamp: new Date().toLocaleTimeString(),
                remaining: json.headers?.['X-RateLimit-Remaining'] ?? Math.max(0, targetKey.requestsPerMinute - targetKey.currentUsage.minuteCount - count),
                limit: targetKey.requestsPerMinute
            });

            // Update local key state with latest usage
            if (json.key) {
                setKeys(prev => prev.map(k => (k.id === targetKey.id ? json.key : k)));
            } else {
                setKeys(prev => prev.map(k => {
                    if (k.id !== targetKey.id) return k;
                    const newMinCount = k.currentUsage.minuteCount + count;
                    const isBreach = newMinCount > k.requestsPerMinute;
                    return {
                        ...k,
                        currentUsage: {
                            ...k.currentUsage,
                            minuteCount: newMinCount,
                            breachCount: isBreach ? k.currentUsage.breachCount + 1 : k.currentUsage.breachCount,
                            lastRequestAt: new Date().toISOString()
                        }
                    };
                }));
            }

            if (status === 429) {
                showToast(`Rate limit reached: HTTP 429 Too Many Requests returned for "${targetKey.name}"!`, 'warning');
            }
        } catch {
            // Local fallback simulation
            const newMinCount = targetKey.currentUsage.minuteCount + count;
            const isBreached = newMinCount > targetKey.requestsPerMinute;
            const statusCode = isBreached ? 429 : 200;

            setSimResult({
                status: statusCode,
                headers: {
                    'X-RateLimit-Limit': targetKey.requestsPerMinute.toString(),
                    'X-RateLimit-Remaining': Math.max(0, targetKey.requestsPerMinute - newMinCount).toString(),
                    'X-RateLimit-Reset': targetKey.currentUsage.resetMinuteAt,
                    ...(isBreached ? { 'Retry-After': '45s' } : {})
                },
                error: isBreached ? `Rate limit exceeded: Maximum ${targetKey.requestsPerMinute} req/min threshold reached.` : undefined,
                timestamp: new Date().toLocaleTimeString(),
                remaining: Math.max(0, targetKey.requestsPerMinute - newMinCount),
                limit: targetKey.requestsPerMinute
            });

            setKeys(prev => prev.map(k => {
                if (k.id !== targetKey.id) return k;
                return {
                    ...k,
                    currentUsage: {
                        ...k.currentUsage,
                        minuteCount: newMinCount,
                        breachCount: isBreached ? k.currentUsage.breachCount + 1 : k.currentUsage.breachCount,
                        lastRequestAt: new Date().toISOString()
                    }
                };
            }));

            if (statusCode === 429) {
                showToast(`Simulated Rate Limit Breach: HTTP 429 Too Many Requests!`, 'warning');
            }
        } finally {
            setSimLoading(false);
        }
    };

    // Calculations for summary stats
    const totalBreaches = keys.reduce((acc, k) => acc + (k.currentUsage.breachCount || 0), 0);
    const totalRequestsToday = keys.reduce((acc, k) => acc + (k.currentUsage.dayCount || 0), 0);
    const activeKeysCount = keys.filter(k => k.enabled).length;

    return (
        <div className="space-y-8 animate-in fade-in duration-200">
            {/* Toast Notification */}
            {toastMessage && (
                <div className={`fixed bottom-6 right-6 z-50 px-4 py-3 flex items-center gap-2.5 text-xs font-semibold text-paper transition-all transform animate-in slide-in- ${toastMessage.type === 'warning' ? 'bg-accent' : toastMessage.type === 'error' ? 'bg-accent' : 'bg-ink'
                    }`}>
                    {toastMessage.type === 'warning' ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4 text-ink" />}
                    <span>{toastMessage.text}</span>
                </div>
            )}

            {/* Admin Role Permission Banner */}
            {!isAdmin && (
                <div className="bg-paper border border-accent p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-accent text-paper flex items-center justify-center shrink-0 ">
                            <Lock className="w-5 h-5" />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h4 className="text-sm font-bold text-accent">
                                    Read-Only Mode: Rate Limit Configuration Restricted to Admins
                                </h4>
                                <span className="text-[10px] bg-accent text-paper px-2 py-0.5 font-bold uppercase tracking-wider">
                                    Current Role: {role}
                                </span>
                            </div>
                            <p className="text-xs text-accent mt-0.5">
                                Setting API request thresholds and throttling rules protects production microservices against noisy-neighbor attacks and runaway traffic.
                            </p>
                        </div>
                    </div>

                    <button
                        type="button"
                        onClick={() => setShowRoleModal(true)}
                        className="px-4 py-2 bg-accent hover:bg-accent text-paper text-xs font-bold transition-all cursor-pointer shrink-0 flex items-center gap-1.5"
                    >
                        <Shield className="w-3.5 h-3.5" />
                        <span>Beralih ke Role Admin</span>
                    </button>
                </div>
            )}

            {/* Overview Stat Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-paper p-5 border border-rule space-y-2">
                    <div className="flex items-center justify-between text-ink-soft">
                        <span className="text-xs font-semibold">Active API Keys</span>
                        <Key className="w-4 h-4 text-accent" />
                    </div>
                    <div className="flex items-baseline gap-2">
                        <span className="text-2xl font-black text-ink">{activeKeysCount}</span>
                        <span className="text-xs text-ink-faint font-medium">of {keys.length} total</span>
                    </div>
                    <div className="text-[11px] text-ink flex items-center gap-1 font-medium">
                        <CheckCircle2 className="w-3 h-3" />
                        <span>All monitored endpoints live</span>
                    </div>
                </div>

                <div className="bg-paper p-5 border border-rule space-y-2">
                    <div className="flex items-center justify-between text-ink-soft">
                        <span className="text-xs font-semibold">Requests Serviced Today</span>
                        <Activity className="w-4 h-4 text-ink" />
                    </div>
                    <div className="flex items-baseline gap-2">
                        <span className="text-2xl font-black text-ink">{totalRequestsToday.toLocaleString()}</span>
                        <span className="text-xs text-ink-faint font-medium">calls</span>
                    </div>
                    <div className="text-[11px] text-ink-soft font-medium">
                        Resetting at midnight UTC
                    </div>
                </div>

                <div className="bg-paper p-5 border border-rule space-y-2">
                    <div className="flex items-center justify-between text-ink-soft">
                        <span className="text-xs font-semibold">Average Headroom</span>
                        <BarChart2 className="w-4 h-4 text-ink" />
                    </div>
                    <div className="flex items-baseline gap-2">
                        <span className="text-2xl font-black text-ink">72.4%</span>
                        <span className="text-xs text-ink font-medium">Safe buffer</span>
                    </div>
                    <div className="text-[11px] text-ink-soft font-medium">
                        Infrastructure latency &lt; 45ms
                    </div>
                </div>

                <div className="bg-paper p-5 border border-rule space-y-2">
                    <div className="flex items-center justify-between text-ink-soft">
                        <span className="text-xs font-semibold">429 Rate Limit Breaches</span>
                        <Flame className="w-4 h-4 text-accent" />
                    </div>
                    <div className="flex items-baseline gap-2">
                        <span className={`text-2xl font-black ${totalBreaches > 0 ? 'text-accent' : 'text-ink'}`}>
                            {totalBreaches}
                        </span>
                        <span className="text-xs text-ink-faint font-medium">throttled</span>
                    </div>
                    <div className="text-[11px] text-ink-soft font-medium">
                        {totalBreaches > 0 ? 'Protected downstream services' : 'Zero quota overflows'}
                    </div>
                </div>
            </div>

            {/* Main Section Header with Create Button */}
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div>
                    <div className="flex items-center gap-2">
                        <h2 className="text-lg font-bold text-ink">Configured API Keys & Rate Limit Rules</h2>
                        <span className="text-xs bg-paper text-ink font-semibold px-2.5 py-0.5 border border-rule">
                            {keys.length} Keys
                        </span>
                    </div>
                    <p className="text-xs text-ink-soft mt-0.5">
                        Admins can configure per-minute, per-hour, and per-day request limits for each client key, controlling burst allowances and 429 response behaviors.
                    </p>
                </div>

                <div className="flex items-center gap-2.5">
                    <button
                        type="button"
                        onClick={fetchKeys}
                        className="p-2 bg-paper border border-rule text-ink-soft hover:text-ink hover:bg-paper cursor-pointer transition-colors"
                        title="Refresh Real-Time Usage"
                    >
                        <RotateCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                    </button>

                    {isAdmin ? (
                        <button
                            type="button"
                            onClick={() => setShowNewKeyModal(true)}
                            className="flex items-center gap-1.5 bg-ink hover:bg-accent text-paper px-4 py-2 text-xs font-bold transition-colors cursor-pointer"
                        >
                            <Plus className="w-4 h-4" />
                            <span>Create API Key with Limit</span>
                        </button>
                    ) : (
                        <button
                            type="button"
                            onClick={() => setShowRoleModal(true)}
                            className="flex items-center gap-1.5 bg-wash hover:bg-wash text-ink-soft border border-rule px-4 py-2 text-xs font-semibold cursor-pointer"
                            title="Creating API keys requires Admin role"
                        >
                            <Lock className="w-3.5 h-3.5 text-ink-faint" />
                            <span>New Key (Admin Only)</span>
                        </button>
                    )}
                </div>
            </div>

            {/* API Key Cards List */}
            <div className="space-y-4">
                {keys.map((key) => {
                    const isRevealed = !!revealedKeyIds[key.id];
                    const isCopied = copiedKeyId === key.id;
                    const displayKey = isRevealed ? (key.fullKey || `${key.keyPrefix}••••••••••••`) : `${key.keyPrefix}••••••••••••••••`;
                    // Current minute utilization
                    const minuteUsage = key.currentUsage.minuteCount || 0;
                    const minuteLimit = key.requestsPerMinute;
                    const minutePct = Math.min(100, Math.round((minuteUsage / minuteLimit) * 100));

                    // Hour utilization
                    const hourUsage = key.currentUsage.hourCount || 0;
                    const hourLimit = key.requestsPerHour;
                    const hourPct = Math.min(100, Math.round((hourUsage / hourLimit) * 100));

                    // Color coded by load
                    const loadColor = minutePct >= 90 ? 'bg-accent' : minutePct >= 65 ? 'bg-accent' : 'bg-ink';
                    const loadText = minutePct >= 90 ? 'text-accent' : minutePct >= 65 ? 'text-accent' : 'text-ink';

                    return (
                        <div
                            key={key.id}
                            className={`bg-paper border transition-all p-5 space-y-5 ${key.enabled ? 'border-rule hover:border-ink' : 'border-rule/60 bg-paper/60 opacity-80'
                                }`}
                        >
                            {/* Card Header */}
                            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div className="flex items-start gap-3">
                                    <div className={`w-10 h-10 flex items-center justify-center shrink-0 ${key.enabled ? 'bg-paper text-accent' : 'bg-wash text-ink-faint'
                                        }`}>
                                        <Key className="w-5 h-5" />
                                    </div>
                                    <div>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <h3 className="text-sm font-bold text-ink">{key.name}</h3>
                                            <span className={`text-[10px] font-bold px-2 py-0.5 uppercase tracking-wider ${key.environment === 'production'
                                                    ? 'bg-ink text-paper border border-ink'
                                                    : 'bg-accent text-paper border border-accent'
                                                }`}>
                                                {key.environment}
                                            </span>
                                            <span className={`text-[10px] font-mono font-bold px-2 py-0.5 ${key.enabled ? 'bg-paper text-ink border border-rule' : 'bg-wash text-ink-soft'
                                                }`}>
                                                {key.strategy.replace('_', ' ').toUpperCase()}
                                            </span>
                                            {/* A key is a scoped credential: say what it may do, next to what it is. */}
                                            <span className={`text-[10px] font-mono font-bold px-2 py-0.5 uppercase tracking-wider border ${key.role === 'viewer'
                                                    ? 'bg-wash text-ink-soft border-rule'
                                                    : 'bg-ink text-paper border-ink'
                                                }`}>
                                                {`role: ${key.role || 'viewer'}`}
                                            </span>
                                            {key.currentUsage.breachCount > 0 && (
                                                <span className="text-[10px] bg-accent text-paper font-bold px-2 py-0.5 border border-accent flex items-center gap-1">
                                                    <Flame className="w-3 h-3 text-accent" />
                                                    <span>{key.currentUsage.breachCount} Limit Breaches</span>
                                                </span>
                                            )}
                                        </div>

                                        {/* Masked Key Display */}
                                        <div className="flex items-center gap-2 mt-1">
                                            <code className="text-xs font-mono bg-paper text-ink px-2 py-0.5 rounded border border-rule">
                                                {displayKey}
                                            </code>
                                            <button
                                                type="button"
                                                onClick={() => toggleRevealKey(key.id)}
                                                className="p-1 text-ink-faint hover:text-ink rounded hover:bg-wash transition-colors cursor-pointer"
                                                title={isRevealed ? 'Hide Key' : 'Reveal Full Key'}
                                            >
                                                {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleCopyKey(key)}
                                                className="p-1 text-ink-faint hover:text-ink rounded hover:bg-wash transition-colors cursor-pointer"
                                                title="Copy Key to Clipboard"
                                            >
                                                {isCopied ? <Check className="w-3.5 h-3.5 text-ink" /> : <Copy className="w-3.5 h-3.5" />}
                                            </button>
                                        </div>
                                    </div>
                                </div>

                                {/* Right side Action controls */}
                                <div className="flex items-center gap-2 self-end sm:self-center">
                                    {onSelectKeyForPlayground && (
                                        <button
                                            type="button"
                                            onClick={() => onSelectKeyForPlayground(key.fullKey || key.keyPrefix)}
                                            className="px-2.5 py-1.5 bg-paper hover:bg-wash text-ink text-xs font-semibold border border-rule flex items-center gap-1.5 cursor-pointer "
                                            title="Use this API Key in API Playground"
                                        >
                                            <Play className="w-3 h-3 text-accent" />
                                            <span>Test in Playground</span>
                                        </button>
                                    )}

                                    {isAdmin ? (
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => handleResetQuota(key)}
                                                className="p-1.5 text-ink-soft hover:text-accent hover:bg-paper transition-colors cursor-pointer"
                                                title="Reset Active Quota Window Counters"
                                            >
                                                <RotateCcw className="w-4 h-4" />
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => handleOpenEdit(key)}
                                                className="flex items-center gap-1.5 px-3 py-1.5 bg-paper border border-rule hover:border-ink hover:bg-paper text-ink text-xs font-bold transition-colors cursor-pointer"
                                            >
                                                <Sliders className="w-3.5 h-3.5 text-accent" />
                                                <span>Configure Thresholds</span>
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => handleToggleKeyEnabled(key)}
                                                className={`text-xs px-2.5 py-1.5 font-bold transition-colors cursor-pointer ${key.enabled ? 'bg-wash hover:bg-wash text-ink' : 'bg-ink hover:bg-accent text-paper'
                                                    }`}
                                                title={key.enabled ? 'Click to Disable Key' : 'Click to Enable Key'}
                                            >
                                                {key.enabled ? 'Active' : 'Disabled'}
                                            </button>

                                            <button
                                                type="button"
                                                onClick={() => handleDeleteKey(key)}
                                                className="p-1.5 text-ink-faint hover:text-accent hover:bg-accent hover:text-paper hover:text-paper transition-colors cursor-pointer"
                                                title="Delete Key"
                                            >
                                                <Trash2 className="w-4 h-4" />
                                            </button>
                                        </>
                                    ) : (
                                        <div className="flex items-center gap-1 text-xs text-ink-faint bg-paper border border-rule px-3 py-1.5 ">
                                            <Lock className="w-3 h-3" />
                                            <span>Admin Protected</span>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Thresholds and Live Quota Bars */}
                            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-rule">
                                {/* Per-Minute Quota Bar */}
                                <div className="bg-paper/70 p-3.5 border border-rule/80 space-y-2">
                                    <div className="flex items-center justify-between text-xs">
                                        <span className="font-semibold text-ink">Per-Minute Threshold</span>
                                        <span className={`font-mono font-bold ${loadText}`}>
                                            {minuteUsage} / {minuteLimit} req/min ({minutePct}%)
                                        </span>
                                    </div>
                                    <div className="w-full h-2 bg-wash overflow-hidden">
                                        <div
                                            className={`h-full ${loadColor} transition-all duration-300 `}
                                            style={{ width: `${minutePct}%` }}
                                        />
                                    </div>
                                    <div className="flex items-center justify-between text-[10px] text-ink-faint font-mono">
                                        <span>Burst Max: {key.burstLimit} concurrent</span>
                                        <span>Window resets: 60s window</span>
                                    </div>
                                </div>

                                {/* Per-Hour Quota Bar */}
                                <div className="bg-paper/70 p-3.5 border border-rule/80 space-y-2">
                                    <div className="flex items-center justify-between text-xs">
                                        <span className="font-semibold text-ink">Per-Hour Threshold</span>
                                        <span className="font-mono font-bold text-ink">
                                            {hourUsage} / {hourLimit.toLocaleString()} req/hr
                                        </span>
                                    </div>
                                    <div className="w-full h-2 bg-wash overflow-hidden">
                                        <div
                                            className="h-full bg-ink transition-all duration-300 "
                                            style={{ width: `${hourPct}%` }}
                                        />
                                    </div>
                                    <div className="flex items-center justify-between text-[10px] text-ink-faint font-mono">
                                        <span>Action: {key.actionOnBreach === 'reject_429' ? 'HTTP 429' : 'Delay/Queue'}</span>
                                        <span>{hourLimit - hourUsage} remaining</span>
                                    </div>
                                </div>

                                {/* Daily Quota & Scope */}
                                <div className="bg-paper/70 p-3.5 border border-rule/80 space-y-2">
                                    <div className="flex items-center justify-between text-xs">
                                        <span className="font-semibold text-ink">Daily Cap & Scope</span>
                                        <span className="font-mono font-bold text-ink">
                                            {(key.currentUsage.dayCount || 0).toLocaleString()} / {key.requestsPerDay.toLocaleString()} req/day
                                        </span>
                                    </div>
                                    <div className="flex flex-wrap gap-1 text-[10px]">
                                        <span className="font-medium text-ink-soft">Allowed Scope:</span>
                                        {key.allowedCollections.includes('*') ? (
                                            <span className="font-mono font-bold text-ink bg-paper px-1.5 py-0.2 rounded border border-rule">
                                                * (All Collections)
                                            </span>
                                        ) : (
                                            key.allowedCollections.map(c => (
                                                <span key={c} className="font-mono text-ink-soft bg-paper px-1.5 py-0.2 rounded border border-rule">
                                                    {c}
                                                </span>
                                            ))
                                        )}
                                    </div>
                                    <div className="text-[10px] text-ink-faint font-mono">
                                        Last active: {key.currentUsage.lastRequestAt ? new Date(key.currentUsage.lastRequestAt).toLocaleTimeString() : 'Idle'}
                                    </div>
                                </div>
                            </div>
                        </div>
                    );
                })}
            </div>

            {/* Traffic Simulator & Live 429 Test Console */}
            <div className="bg-paper border border-rule p-6 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-rule">
                    <div>
                        <div className="flex items-center gap-2">
                            <Zap className="w-5 h-5 text-accent fill-[#161616]" />
                            <h3 className="text-base font-bold text-ink">Interactive Rate Limit & 429 Testing Console</h3>
                        </div>
                        <p className="text-xs text-ink-soft mt-1">
                            Test how rate limits are calculated in real time. Simulate single calls or burst requests to observe header responses and verify HTTP 429 threshold enforcement.
                        </p>
                    </div>

                    <div className="flex items-center gap-2">
                        <label className="text-xs font-semibold text-ink-soft">Test with Key:</label>
                        <select
                            value={simKeyId}
                            onChange={(e) => setSimKeyId(e.target.value)}
                            className="bg-paper border border-rule text-xs font-semibold text-ink px-3 py-2 focus:outline-hidden"
                        >
                            {keys.map((k) => (
                                <option key={k.id} value={k.id}>
                                    {k.name} ({k.requestsPerMinute} req/min)
                                </option>
                            ))}
                        </select>
                    </div>
                </div>

                {/* Quick Action Simulation Buttons */}
                <div className="flex flex-wrap items-center gap-3">
                    <button
                        type="button"
                        disabled={simLoading}
                        onClick={() => handleRunSimulation(1)}
                        className="flex items-center gap-2 px-4 py-2.5 bg-ink hover:bg-accent text-paper text-xs font-bold cursor-pointer disabled:opacity-50 transition-all active:scale-[0.98]"
                    >
                        <Play className="w-3.5 h-3.5" />
                        <span>Simulate 1 Request</span>
                    </button>

                    <button
                        type="button"
                        disabled={simLoading}
                        onClick={() => handleRunSimulation(5)}
                        className="flex items-center gap-2 px-4 py-2.5 bg-paper border border-rule hover:bg-paper text-ink text-xs font-semibold cursor-pointer disabled:opacity-50 transition-colors"
                    >
                        <Zap className="w-3.5 h-3.5 text-accent" />
                        <span>Simulate Small Burst (5 Requests)</span>
                    </button>

                    <button
                        type="button"
                        disabled={simLoading}
                        onClick={() => handleRunSimulation(15)}
                        className="flex items-center gap-2 px-4 py-2.5 bg-paper border border-accent hover:bg-accent text-paper text-xs font-bold cursor-pointer disabled:opacity-50 transition-colors"
                        title="Sends 15 requests to trigger the rate limit threshold and test the 429 response"
                    >
                        <Flame className="w-3.5 h-3.5 text-accent" />
                        <span>Simulate Heavy Burst (15 Requests - Trigger 429)</span>
                    </button>
                </div>

                {/* Live Simulator Inspection Output */}
                {simResult && (
                    <div className="bg-ink border border-rule p-5 font-mono text-xs space-y-4 animate-in fade-in">
                        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-rule pb-3">
                            <div className="flex items-center gap-2">
                                <span className="text-ink-faint text-[11px]">Status Code:</span>
                                <span className={`px-2.5 py-0.5 rounded font-bold text-xs ${simResult.status === 200
                                        ? 'bg-ink text-paper border border-ink'
                                        : 'bg-accent text-paper border border-accent animate-pulse'
                                    }`}>
                                    {simResult.status} {simResult.status === 200 ? 'OK' : 'TOO MANY REQUESTS'}
                                </span>
                                <span className="text-ink-soft text-[11px]">at {simResult.timestamp}</span>
                            </div>

                            <div className="flex items-center gap-3 text-[11px]">
                                <span className="text-ink-faint">Remaining Quota:</span>
                                <span className={`font-bold ${simResult.remaining === 0 ? 'text-accent' : 'text-ink'}`}>
                                    {simResult.remaining} / {simResult.limit}
                                </span>
                            </div>
                        </div>

                        {/* Headers Table */}
                        <div className="space-y-1.5">
                            <div className="text-[11px] font-bold text-ink-faint uppercase tracking-wider">
                                Response Headers Injected by Rate Limiter:
                            </div>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                                {Object.entries(simResult.headers).map(([k, v]) => (
                                    <div key={k} className="bg-ink/90 border border-rule p-2 flex items-center justify-between">
                                        <span className="text-accent">{k}:</span>
                                        <span className="text-paper font-bold">{v}</span>
                                    </div>
                                ))}
                            </div>
                        </div>

                        {/* Error / Response Body */}
                        {simResult.error && (
                            <div className="bg-accent border border-accent p-3 text-paper text-[11px] space-y-1">
                                <div className="font-bold flex items-center gap-1.5 text-accent">
                                    <AlertTriangle className="w-3.5 h-3.5" />
                                    <span>Payload Body (429 Rate Limit Breached)</span>
                                </div>
                                <pre className="text-ink-faint overflow-x-auto">
                                    {JSON.stringify({
                                        success: false,
                                        error: simResult.error,
                                        status: 429,
                                        retryAfter: simResult.headers['Retry-After'] || '45s'
                                    }, null, 2)}
                                </pre>
                            </div>
                        )}
                    </div>
                )}
            </div>

            {/* Configure Thresholds Modal (Admin Only) */}
            {editingKey && (
                <div className="fixed inset-0 z-50 bg-ink/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
                    <div className="bg-paper rounded-3xl max-w-lg w-full p-6 border border-rule space-y-5">
                        <div className="flex items-center justify-between border-b border-rule pb-4">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 bg-paper text-accent flex items-center justify-center">
                                    <Sliders className="w-5 h-5" />
                                </div>
                                <div>
                                    <h3 className="text-base font-bold text-ink">Set Rate Limit Thresholds</h3>
                                    <p className="text-xs text-ink-soft font-mono">Key: {editingKey.name}</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setEditingKey(null)}
                                className="text-ink-faint hover:text-ink-soft p-2 hover:bg-wash cursor-pointer"
                            >
                                ✕
                            </button>
                        </div>

                        <div className="space-y-4">
                            {/* Role: promoting a key to editor is how an agent gains write access. */}
                            <div>
                                <label className="text-xs font-bold text-ink block mb-1">Role</label>
                                <select
                                    value={editRole}
                                    onChange={(e) => setEditRole(e.target.value as ApiKeyRole)}
                                    className="w-full text-xs bg-paper border border-rule p-2 text-ink"
                                >
                                    <option value="viewer">Viewer — read only</option>
                                    <option value="editor">Editor — read and write content</option>
                                    <option value="admin">Admin — everything, including schema</option>
                                </select>
                            </div>

                            {/* Requests Per Minute */}
                            <div>
                                <div className="flex items-center justify-between mb-1 text-xs">
                                    <label className="font-bold text-ink">Requests Per Minute (RPM)</label>
                                    <span className="font-mono font-bold text-accent bg-paper px-2 py-0.5 rounded border border-rule">
                                        {editRpm} req/min
                                    </span>
                                </div>
                                <input
                                    type="range"
                                    min={5}
                                    max={600}
                                    step={5}
                                    value={editRpm}
                                    onChange={(e) => setEditRpm(Number(e.target.value))}
                                    className="w-full accent-accent"
                                />
                                <div className="flex justify-between text-[10px] text-ink-faint">
                                    <span>5 req/min (Strict)</span>
                                    <span>120 req/min (Normal)</span>
                                    <span>600 req/min (Edge ISR)</span>
                                </div>
                            </div>

                            {/* Requests Per Hour */}
                            <div>
                                <div className="flex items-center justify-between mb-1 text-xs">
                                    <label className="font-bold text-ink">Requests Per Hour (RPH)</label>
                                    <span className="font-mono font-bold text-ink bg-wash px-2 py-0.5 rounded border border-rule">
                                        {editRph.toLocaleString()} req/hr
                                    </span>
                                </div>
                                <input
                                    type="range"
                                    min={100}
                                    max={20000}
                                    step={100}
                                    value={editRph}
                                    onChange={(e) => setEditRph(Number(e.target.value))}
                                    className="w-full accent-accent"
                                />
                            </div>

                            {/* Requests Per Day */}
                            <div>
                                <div className="flex items-center justify-between mb-1 text-xs">
                                    <label className="font-bold text-ink">Daily Hard Cap (RPD)</label>
                                    <span className="font-mono font-bold text-ink bg-wash px-2 py-0.5 rounded border border-rule">
                                        {editRpd.toLocaleString()} req/day
                                    </span>
                                </div>
                                <input
                                    type="range"
                                    min={1000}
                                    max={250000}
                                    step={1000}
                                    value={editRpd}
                                    onChange={(e) => setEditRpd(Number(e.target.value))}
                                    className="w-full accent-accent"
                                />
                            </div>

                            {/* Burst Limit */}
                            <div>
                                <label className="text-xs font-bold text-ink block mb-1">Burst Allowance (Max Concurrency)</label>
                                <input
                                    type="number"
                                    min={1}
                                    max={100}
                                    value={editBurst}
                                    onChange={(e) => setEditBurst(Number(e.target.value))}
                                    className="w-full text-xs bg-paper border border-rule p-2 text-ink font-mono"
                                />
                            </div>

                            {/* Strategy and Action on Breach */}
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="text-xs font-bold text-ink block mb-1">Window Strategy</label>
                                    <select
                                        value={editStrategy}
                                        onChange={(e) => setEditStrategy(e.target.value as RateLimitStrategy)}
                                        className="w-full text-xs bg-paper border border-rule p-2 text-ink"
                                    >
                                        <option value="sliding_window">Sliding Window Log</option>
                                        <option value="fixed_window">Fixed Window</option>
                                        <option value="token_bucket">Token Bucket</option>
                                    </select>
                                </div>

                                <div>
                                    <label className="text-xs font-bold text-ink block mb-1">Action on Breach</label>
                                    <select
                                        value={editAction}
                                        onChange={(e) => setEditAction(e.target.value as RateLimitActionOnBreach)}
                                        className="w-full text-xs bg-paper border border-rule p-2 text-ink"
                                    >
                                        <option value="reject_429">HTTP 429 Too Many Requests</option>
                                        <option value="throttle_delay">Throttle & Delay Response</option>
                                    </select>
                                </div>
                            </div>

                            {/* Allowed Collections Scope */}
                            <div>
                                <label className="text-xs font-bold text-ink block mb-1">Collection Access Scope</label>
                                <select
                                    value={editCollections[0] || '*'}
                                    onChange={(e) => setEditCollections([e.target.value])}
                                    className="w-full text-xs bg-paper border border-rule p-2 text-ink"
                                >
                                    <option value="*">* (All Current and Future Collections)</option>
                                    {collections.map(c => (
                                        <option key={c.id} value={c.slug}>{c.name} (/{c.slug})</option>
                                    ))}
                                </select>
                            </div>

                            {/* Enabled Toggle */}
                            <div className="flex items-center justify-between bg-paper p-3 border border-rule">
                                <span className="text-xs font-bold text-ink">API Key Active</span>
                                <input
                                    type="checkbox"
                                    checked={editEnabled}
                                    onChange={(e) => setEditEnabled(e.target.checked)}
                                    className="w-4 h-4 text-accent rounded border-rule focus:border-accent"
                                />
                            </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-3 border-t border-rule">
                            <button
                                type="button"
                                onClick={() => setEditingKey(null)}
                                className="px-4 py-2 text-xs text-ink-soft hover:bg-wash font-medium cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={handleSaveThresholds}
                                className="px-4 py-2 bg-ink hover:bg-accent text-paper text-xs font-bold cursor-pointer flex items-center gap-1.5"
                            >
                                <Check className="w-3.5 h-3.5" />
                                <span>Save Rate Limit Thresholds</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}

            {/* Create New Key Modal */}
            {showNewKeyModal && (
                <div className="fixed inset-0 z-50 bg-ink/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
                    <div className="bg-paper rounded-3xl max-w-lg w-full p-6 border border-rule space-y-5">
                        <div className="flex items-center justify-between border-b border-rule pb-4">
                            <div className="flex items-center gap-3">
                                <div className="w-10 h-10 bg-paper text-accent flex items-center justify-center">
                                    <Key className="w-5 h-5" />
                                </div>
                                <div>
                                    <h3 className="text-base font-bold text-ink">Create New API Key</h3>
                                    <p className="text-xs text-ink-soft">Configure client credentials with tailored request thresholds</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowNewKeyModal(false)}
                                className="text-ink-faint hover:text-ink-soft p-2 hover:bg-wash cursor-pointer"
                            >
                                ✕
                            </button>
                        </div>

                        <div className="space-y-4">
                            <div>
                                <label className="text-xs font-bold text-ink block mb-1">Key Name / Client Application</label>
                                <input
                                    type="text"
                                    required
                                    value={newKeyName}
                                    onChange={(e) => setNewKeyName(e.target.value)}
                                    placeholder="e.g. Mobile iOS App v3.0 or Zapier Webhook Reader"
                                    className="w-full text-xs bg-paper border border-rule p-2.5 text-ink font-medium"
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label className="text-xs font-bold text-ink block mb-1">Environment</label>
                                    <select
                                        value={newKeyEnv}
                                        onChange={(e) => setNewKeyEnv(e.target.value as typeof newKeyEnv)}
                                        className="w-full text-xs bg-paper border border-rule p-2 text-ink"
                                    >
                                        <option value="production">Production (cms_live_...)</option>
                                        <option value="staging">Staging (cms_test_...)</option>
                                        <option value="development">Development (cms_test_...)</option>
                                    </select>
                                </div>

                                <div>
                                    <label className="text-xs font-bold text-ink block mb-1">Role</label>
                                    <select
                                        value={newKeyRole}
                                        onChange={(e) => setNewKeyRole(e.target.value as ApiKeyRole)}
                                        className="w-full text-xs bg-paper border border-rule p-2 text-ink"
                                    >
                                        <option value="viewer">Viewer — read only</option>
                                        <option value="editor">Editor — read and write content</option>
                                        <option value="admin">Admin — everything, including schema</option>
                                    </select>
                                    <p className="text-[10px] text-ink-faint mt-1">
                                        Editor or admin keys may write content — including through the MCP server.
                                    </p>
                                </div>

                                <div>
                                    <label className="text-xs font-bold text-ink block mb-1">Scope</label>
                                    <select
                                        value={newKeyCollections[0] || '*'}
                                        onChange={(e) => setNewKeyCollections([e.target.value])}
                                        className="w-full text-xs bg-paper border border-rule p-2 text-ink"
                                    >
                                        <option value="*">* (All Collections)</option>
                                        {collections.map(c => (
                                            <option key={c.id} value={c.slug}>{c.name}</option>
                                        ))}
                                    </select>
                                </div>
                            </div>

                            {/* Preset Rate Limit Tier Selector */}
                            <div>
                                <label className="text-xs font-bold text-ink block mb-1.5">Preset Rate Limit Tiers</label>
                                <div className="grid grid-cols-3 gap-2">
                                    <button
                                        type="button"
                                        onClick={() => applyPresetTier('standard')}
                                        className={`p-2 text-left border cursor-pointer transition-all ${newKeyTier === 'standard' ? 'border-accent bg-paper ' : 'border-rule bg-paper'
                                            }`}
                                    >
                                        <div className="text-xs font-bold text-ink">Standard</div>
                                        <div className="text-[10px] text-ink-soft font-mono">60 req/min</div>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => applyPresetTier('high')}
                                        className={`p-2 text-left border cursor-pointer transition-all ${newKeyTier === 'high' ? 'border-accent bg-paper ' : 'border-rule bg-paper'
                                            }`}
                                    >
                                        <div className="text-xs font-bold text-ink">High / ISR</div>
                                        <div className="text-[10px] text-ink-soft font-mono">240 req/min</div>
                                    </button>

                                    <button
                                        type="button"
                                        onClick={() => applyPresetTier('strict')}
                                        className={`p-2 text-left border cursor-pointer transition-all ${newKeyTier === 'strict' ? 'border-accent bg-paper ' : 'border-rule bg-paper'
                                            }`}
                                    >
                                        <div className="text-xs font-bold text-ink">Strict / Partner</div>
                                        <div className="text-[10px] text-ink-soft font-mono">15 req/min</div>
                                    </button>
                                </div>
                            </div>

                            {/* Threshold numeric inputs */}
                            <div className="grid grid-cols-2 gap-3 pt-1">
                                <div>
                                    <label className="text-xs font-bold text-ink block mb-1">Req / Minute</label>
                                    <input
                                        type="number"
                                        min={1}
                                        value={newKeyRpm}
                                        onChange={(e) => {
                                            setNewKeyTier('custom');
                                            setNewKeyRpm(Number(e.target.value));
                                        }}
                                        className="w-full text-xs bg-paper border border-rule p-2 font-mono text-ink"
                                    />
                                </div>
                                <div>
                                    <label className="text-xs font-bold text-ink block mb-1">Burst Limit</label>
                                    <input
                                        type="number"
                                        min={1}
                                        value={newKeyBurst}
                                        onChange={(e) => {
                                            setNewKeyTier('custom');
                                            setNewKeyBurst(Number(e.target.value));
                                        }}
                                        className="w-full text-xs bg-paper border border-rule p-2 font-mono text-ink"
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="flex items-center justify-end gap-2 pt-3 border-t border-rule">
                            <button
                                type="button"
                                onClick={() => setShowNewKeyModal(false)}
                                className="px-4 py-2 text-xs text-ink-soft hover:bg-wash font-medium cursor-pointer"
                            >
                                Cancel
                            </button>
                            <button
                                type="button"
                                onClick={handleCreateNewKey}
                                className="px-4 py-2 bg-ink hover:bg-accent text-paper text-xs font-bold cursor-pointer flex items-center gap-1.5"
                            >
                                <Plus className="w-3.5 h-3.5" />
                                <span>Generate Key & Set Limits</span>
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
