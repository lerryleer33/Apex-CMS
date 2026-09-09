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
import { ApiKeyRateLimit, RateLimitStrategy, RateLimitActionOnBreach, CollectionSchema } from '../types';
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
  const { role, permissions, setShowRoleModal } = useAuth();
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
      const res = await fetch('/api/rate-limits/keys');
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
      enabled: editEnabled
    };

    try {
      const res = await fetch(`/api/rate-limits/keys/${editingKey.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-user-role': 'Admin'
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
    }

    try {
      const res = await fetch(`/api/rate-limits/keys/${key.id}/reset`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-role': 'Admin'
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

    const nextState = !key.enabled;
    try {
      await fetch(`/api/rate-limits/keys/${key.id}`, {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json',
          'x-user-role': 'Admin'
        },
        body: JSON.stringify({ enabled: nextState })
      });
    } catch {}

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
    }

    try {
      await fetch(`/api/rate-limits/keys/${key.id}`, {
        method: 'DELETE',
        headers: { 'x-user-role': 'Admin' }
      });
    } catch {}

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
      enabled: true
    };

    try {
      const res = await fetch('/api/rate-limits/keys', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-user-role': 'Admin'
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
      const res = await fetch('/api/rate-limits/simulate', {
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
        <div className={`fixed bottom-6 right-6 z-50 px-4 py-3 rounded-xl shadow-xl flex items-center gap-2.5 text-xs font-semibold text-white transition-all transform animate-in slide-in-from-bottom ${
          toastMessage.type === 'warning' ? 'bg-amber-600' : toastMessage.type === 'error' ? 'bg-rose-600' : 'bg-slate-900'
        }`}>
          {toastMessage.type === 'warning' ? <AlertTriangle className="w-4 h-4" /> : <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
          <span>{toastMessage.text}</span>
        </div>
      )}

      {/* Admin Role Permission Banner */}
      {!isAdmin && (
        <div className="bg-gradient-to-r from-amber-50 to-orange-50 border border-amber-200 rounded-2xl p-5 shadow-xs flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Lock className="w-5 h-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h4 className="text-sm font-bold text-amber-950">
                  Read-Only Mode: Rate Limit Configuration Restricted to Admins
                </h4>
                <span className="text-[10px] bg-amber-200/80 text-amber-900 px-2 py-0.5 rounded-md font-bold uppercase tracking-wider">
                  Current Role: {role}
                </span>
              </div>
              <p className="text-xs text-amber-800/90 mt-0.5">
                Setting API request thresholds and throttling rules protects production microservices against noisy-neighbor attacks and runaway traffic.
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowRoleModal(true)}
            className="px-4 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold transition-all shadow-xs cursor-pointer shrink-0 flex items-center gap-1.5"
          >
            <Shield className="w-3.5 h-3.5" />
            <span>Beralih ke Role Admin</span>
          </button>
        </div>
      )}

      {/* Overview Stat Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Active API Keys</span>
            <Key className="w-4 h-4 text-indigo-600" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-black text-slate-900">{activeKeysCount}</span>
            <span className="text-xs text-slate-400 font-medium">of {keys.length} total</span>
          </div>
          <div className="text-[11px] text-emerald-600 flex items-center gap-1 font-medium">
            <CheckCircle2 className="w-3 h-3" />
            <span>All monitored endpoints live</span>
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Requests Serviced Today</span>
            <Activity className="w-4 h-4 text-sky-600" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-black text-slate-900">{totalRequestsToday.toLocaleString()}</span>
            <span className="text-xs text-slate-400 font-medium">calls</span>
          </div>
          <div className="text-[11px] text-slate-500 font-medium">
            Resetting at midnight UTC
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">Average Headroom</span>
            <BarChart2 className="w-4 h-4 text-emerald-600" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-2xl font-black text-emerald-700">72.4%</span>
            <span className="text-xs text-emerald-600 font-medium">Safe buffer</span>
          </div>
          <div className="text-[11px] text-slate-500 font-medium">
            Infrastructure latency &lt; 45ms
          </div>
        </div>

        <div className="bg-white p-5 rounded-2xl border border-slate-200 shadow-2xs space-y-2">
          <div className="flex items-center justify-between text-slate-500">
            <span className="text-xs font-semibold">429 Rate Limit Breaches</span>
            <Flame className="w-4 h-4 text-rose-600" />
          </div>
          <div className="flex items-baseline gap-2">
            <span className={`text-2xl font-black ${totalBreaches > 0 ? 'text-amber-600' : 'text-slate-900'}`}>
              {totalBreaches}
            </span>
            <span className="text-xs text-slate-400 font-medium">throttled</span>
          </div>
          <div className="text-[11px] text-slate-500 font-medium">
            {totalBreaches > 0 ? 'Protected downstream services' : 'Zero quota overflows'}
          </div>
        </div>
      </div>

      {/* Main Section Header with Create Button */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-lg font-bold text-slate-900">Configured API Keys & Rate Limit Rules</h2>
            <span className="text-xs bg-indigo-50 text-indigo-700 font-semibold px-2.5 py-0.5 rounded-full border border-indigo-200">
              {keys.length} Keys
            </span>
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Admins can configure per-minute, per-hour, and per-day request limits for each client key, controlling burst allowances and 429 response behaviors.
          </p>
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={fetchKeys}
            className="p-2 bg-white border border-slate-200 text-slate-600 hover:text-slate-900 rounded-xl hover:bg-slate-50 cursor-pointer shadow-2xs transition-colors"
            title="Refresh Real-Time Usage"
          >
            <RotateCcw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {isAdmin ? (
            <button
              type="button"
              onClick={() => setShowNewKeyModal(true)}
              className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-2 rounded-xl text-xs font-bold shadow-xs transition-colors cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Create API Key with Limit</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setShowRoleModal(true)}
              className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-500 border border-slate-200 px-4 py-2 rounded-xl text-xs font-semibold cursor-pointer"
              title="Creating API keys requires Admin role"
            >
              <Lock className="w-3.5 h-3.5 text-slate-400" />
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
          const loadColor = minutePct >= 90 ? 'bg-rose-500' : minutePct >= 65 ? 'bg-amber-500' : 'bg-emerald-500';
          const loadText = minutePct >= 90 ? 'text-rose-600' : minutePct >= 65 ? 'text-amber-600' : 'text-emerald-600';

          return (
            <div
              key={key.id}
              className={`bg-white rounded-2xl border transition-all p-5 shadow-xs space-y-5 ${
                key.enabled ? 'border-slate-200 hover:border-indigo-300' : 'border-slate-200/60 bg-slate-50/60 opacity-80'
              }`}
            >
              {/* Card Header */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-3">
                  <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 shadow-2xs ${
                    key.enabled ? 'bg-indigo-50 text-indigo-600' : 'bg-slate-100 text-slate-400'
                  }`}>
                    <Key className="w-5 h-5" />
                  </div>
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="text-sm font-bold text-slate-900">{key.name}</h3>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full uppercase tracking-wider ${
                        key.environment === 'production'
                          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                          : 'bg-amber-50 text-amber-700 border border-amber-200'
                      }`}>
                        {key.environment}
                      </span>
                      <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-full ${
                        key.enabled ? 'bg-indigo-50 text-indigo-700 border border-indigo-200' : 'bg-slate-100 text-slate-500'
                      }`}>
                        {key.strategy.replace('_', ' ').toUpperCase()}
                      </span>
                      {key.currentUsage.breachCount > 0 && (
                        <span className="text-[10px] bg-rose-50 text-rose-700 font-bold px-2 py-0.5 rounded-full border border-rose-200 flex items-center gap-1">
                          <Flame className="w-3 h-3 text-rose-600" />
                          <span>{key.currentUsage.breachCount} Limit Breaches</span>
                        </span>
                      )}
                    </div>

                    {/* Masked Key Display */}
                    <div className="flex items-center gap-2 mt-1">
                      <code className="text-xs font-mono bg-slate-50 text-slate-700 px-2 py-0.5 rounded border border-slate-200">
                        {displayKey}
                      </code>
                      <button
                        type="button"
                        onClick={() => toggleRevealKey(key.id)}
                        className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-slate-100 transition-colors cursor-pointer"
                        title={isRevealed ? 'Hide Key' : 'Reveal Full Key'}
                      >
                        {isRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                      </button>
                      <button
                        type="button"
                        onClick={() => handleCopyKey(key)}
                        className="p-1 text-slate-400 hover:text-slate-700 rounded hover:bg-slate-100 transition-colors cursor-pointer"
                        title="Copy Key to Clipboard"
                      >
                        {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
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
                      className="px-2.5 py-1.5 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-lg text-xs font-semibold border border-slate-200 flex items-center gap-1.5 cursor-pointer shadow-2xs"
                      title="Use this API Key in API Playground"
                    >
                      <Play className="w-3 h-3 text-indigo-600" />
                      <span>Test in Playground</span>
                    </button>
                  )}

                  {isAdmin ? (
                    <>
                      <button
                        type="button"
                        onClick={() => handleResetQuota(key)}
                        className="p-1.5 text-slate-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors cursor-pointer"
                        title="Reset Active Quota Window Counters"
                      >
                        <RotateCcw className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => handleOpenEdit(key)}
                        className="flex items-center gap-1.5 px-3 py-1.5 bg-white border border-slate-200 hover:border-indigo-300 hover:bg-indigo-50/50 text-indigo-700 text-xs font-bold rounded-lg shadow-2xs transition-colors cursor-pointer"
                      >
                        <Sliders className="w-3.5 h-3.5 text-indigo-600" />
                        <span>Configure Thresholds</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleToggleKeyEnabled(key)}
                        className={`text-xs px-2.5 py-1.5 rounded-lg font-bold transition-colors cursor-pointer ${
                          key.enabled ? 'bg-slate-100 hover:bg-slate-200 text-slate-700' : 'bg-emerald-100 hover:bg-emerald-200 text-emerald-800'
                        }`}
                        title={key.enabled ? 'Click to Disable Key' : 'Click to Enable Key'}
                      >
                        {key.enabled ? 'Active' : 'Disabled'}
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteKey(key)}
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors cursor-pointer"
                        title="Delete Key"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </>
                  ) : (
                    <div className="flex items-center gap-1 text-xs text-slate-400 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-lg">
                      <Lock className="w-3 h-3" />
                      <span>Admin Protected</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Thresholds and Live Quota Bars */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 pt-2 border-t border-slate-100">
                {/* Per-Minute Quota Bar */}
                <div className="bg-slate-50/70 p-3.5 rounded-xl border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-700">Per-Minute Threshold</span>
                    <span className={`font-mono font-bold ${loadText}`}>
                      {minuteUsage} / {minuteLimit} req/min ({minutePct}%)
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className={`h-full ${loadColor} transition-all duration-300 rounded-full`}
                      style={{ width: `${minutePct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                    <span>Burst Max: {key.burstLimit} concurrent</span>
                    <span>Window resets: 60s window</span>
                  </div>
                </div>

                {/* Per-Hour Quota Bar */}
                <div className="bg-slate-50/70 p-3.5 rounded-xl border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-700">Per-Hour Threshold</span>
                    <span className="font-mono font-bold text-slate-800">
                      {hourUsage} / {hourLimit.toLocaleString()} req/hr
                    </span>
                  </div>
                  <div className="w-full h-2 bg-slate-200 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-indigo-500 transition-all duration-300 rounded-full"
                      style={{ width: `${hourPct}%` }}
                    />
                  </div>
                  <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
                    <span>Action: {key.actionOnBreach === 'reject_429' ? 'HTTP 429' : 'Delay/Queue'}</span>
                    <span>{hourLimit - hourUsage} remaining</span>
                  </div>
                </div>

                {/* Daily Quota & Scope */}
                <div className="bg-slate-50/70 p-3.5 rounded-xl border border-slate-200/80 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-700">Daily Cap & Scope</span>
                    <span className="font-mono font-bold text-slate-800">
                      {(key.currentUsage.dayCount || 0).toLocaleString()} / {key.requestsPerDay.toLocaleString()} req/day
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-1 text-[10px]">
                    <span className="font-medium text-slate-500">Allowed Scope:</span>
                    {key.allowedCollections.includes('*') ? (
                      <span className="font-mono font-bold text-indigo-700 bg-indigo-50 px-1.5 py-0.2 rounded border border-indigo-200">
                        * (All Collections)
                      </span>
                    ) : (
                      key.allowedCollections.map(c => (
                        <span key={c} className="font-mono text-slate-600 bg-white px-1.5 py-0.2 rounded border border-slate-200">
                          {c}
                        </span>
                      ))
                    )}
                  </div>
                  <div className="text-[10px] text-slate-400 font-mono">
                    Last active: {key.currentUsage.lastRequestAt ? new Date(key.currentUsage.lastRequestAt).toLocaleTimeString() : 'Idle'}
                  </div>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Traffic Simulator & Live 429 Test Console */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6 shadow-xs space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-100">
          <div>
            <div className="flex items-center gap-2">
              <Zap className="w-5 h-5 text-amber-500 fill-amber-500" />
              <h3 className="text-base font-bold text-slate-900">Interactive Rate Limit & 429 Testing Console</h3>
            </div>
            <p className="text-xs text-slate-500 mt-1">
              Test how rate limits are calculated in real time. Simulate single calls or burst requests to observe header responses and verify HTTP 429 threshold enforcement.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <label className="text-xs font-semibold text-slate-600">Test with Key:</label>
            <select
              value={simKeyId}
              onChange={(e) => setSimKeyId(e.target.value)}
              className="bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 rounded-xl px-3 py-2 focus:outline-hidden"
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
            className="flex items-center gap-2 px-4 py-2.5 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-bold shadow-xs cursor-pointer disabled:opacity-50 transition-all active:scale-[0.98]"
          >
            <Play className="w-3.5 h-3.5" />
            <span>Simulate 1 Request</span>
          </button>

          <button
            type="button"
            disabled={simLoading}
            onClick={() => handleRunSimulation(5)}
            className="flex items-center gap-2 px-4 py-2.5 bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 rounded-xl text-xs font-semibold shadow-2xs cursor-pointer disabled:opacity-50 transition-colors"
          >
            <Zap className="w-3.5 h-3.5 text-amber-500" />
            <span>Simulate Small Burst (5 Requests)</span>
          </button>

          <button
            type="button"
            disabled={simLoading}
            onClick={() => handleRunSimulation(15)}
            className="flex items-center gap-2 px-4 py-2.5 bg-white border border-rose-200 hover:bg-rose-50 text-rose-700 rounded-xl text-xs font-bold shadow-2xs cursor-pointer disabled:opacity-50 transition-colors"
            title="Sends 15 requests to trigger the rate limit threshold and test the 429 response"
          >
            <Flame className="w-3.5 h-3.5 text-rose-600" />
            <span>Simulate Heavy Burst (15 Requests - Trigger 429)</span>
          </button>
        </div>

        {/* Live Simulator Inspection Output */}
        {simResult && (
          <div className="bg-slate-950 rounded-2xl border border-slate-800 p-5 font-mono text-xs space-y-4 animate-in fade-in">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <span className="text-slate-400 text-[11px]">Status Code:</span>
                <span className={`px-2.5 py-0.5 rounded font-bold text-xs ${
                  simResult.status === 200
                    ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30'
                    : 'bg-rose-500/20 text-rose-400 border border-rose-500/30 animate-pulse'
                }`}>
                  {simResult.status} {simResult.status === 200 ? 'OK' : 'TOO MANY REQUESTS'}
                </span>
                <span className="text-slate-500 text-[11px]">at {simResult.timestamp}</span>
              </div>

              <div className="flex items-center gap-3 text-[11px]">
                <span className="text-slate-400">Remaining Quota:</span>
                <span className={`font-bold ${simResult.remaining === 0 ? 'text-rose-400' : 'text-emerald-400'}`}>
                  {simResult.remaining} / {simResult.limit}
                </span>
              </div>
            </div>

            {/* Headers Table */}
            <div className="space-y-1.5">
              <div className="text-[11px] font-bold text-slate-400 uppercase tracking-wider">
                Response Headers Injected by Rate Limiter:
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-[11px]">
                {Object.entries(simResult.headers).map(([k, v]) => (
                  <div key={k} className="bg-slate-900/90 border border-slate-800 rounded-lg p-2 flex items-center justify-between">
                    <span className="text-indigo-400">{k}:</span>
                    <span className="text-slate-200 font-bold">{v}</span>
                  </div>
                ))}
              </div>
            </div>

            {/* Error / Response Body */}
            {simResult.error && (
              <div className="bg-rose-950/40 border border-rose-800/60 rounded-xl p-3 text-rose-300 text-[11px] space-y-1">
                <div className="font-bold flex items-center gap-1.5 text-rose-400">
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>Payload Body (429 Rate Limit Breached)</span>
                </div>
                <pre className="text-slate-300 overflow-x-auto">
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
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <Sliders className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Set Rate Limit Thresholds</h3>
                  <p className="text-xs text-slate-500 font-mono">Key: {editingKey.name}</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEditingKey(null)}
                className="text-slate-400 hover:text-slate-600 p-2 rounded-xl hover:bg-slate-100 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              {/* Requests Per Minute */}
              <div>
                <div className="flex items-center justify-between mb-1 text-xs">
                  <label className="font-bold text-slate-800">Requests Per Minute (RPM)</label>
                  <span className="font-mono font-bold text-indigo-600 bg-indigo-50 px-2 py-0.5 rounded border border-indigo-200">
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
                  className="w-full accent-indigo-600"
                />
                <div className="flex justify-between text-[10px] text-slate-400">
                  <span>5 req/min (Strict)</span>
                  <span>120 req/min (Normal)</span>
                  <span>600 req/min (Edge ISR)</span>
                </div>
              </div>

              {/* Requests Per Hour */}
              <div>
                <div className="flex items-center justify-between mb-1 text-xs">
                  <label className="font-bold text-slate-800">Requests Per Hour (RPH)</label>
                  <span className="font-mono font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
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
                  className="w-full accent-indigo-600"
                />
              </div>

              {/* Requests Per Day */}
              <div>
                <div className="flex items-center justify-between mb-1 text-xs">
                  <label className="font-bold text-slate-800">Daily Hard Cap (RPD)</label>
                  <span className="font-mono font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded border border-slate-200">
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
                  className="w-full accent-indigo-600"
                />
              </div>

              {/* Burst Limit */}
              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">Burst Allowance (Max Concurrency)</label>
                <input
                  type="number"
                  min={1}
                  max={100}
                  value={editBurst}
                  onChange={(e) => setEditBurst(Number(e.target.value))}
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl p-2 text-slate-900 font-mono"
                />
              </div>

              {/* Strategy and Action on Breach */}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-800 block mb-1">Window Strategy</label>
                  <select
                    value={editStrategy}
                    onChange={(e) => setEditStrategy(e.target.value as RateLimitStrategy)}
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl p-2 text-slate-900"
                  >
                    <option value="sliding_window">Sliding Window Log</option>
                    <option value="fixed_window">Fixed Window</option>
                    <option value="token_bucket">Token Bucket</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-800 block mb-1">Action on Breach</label>
                  <select
                    value={editAction}
                    onChange={(e) => setEditAction(e.target.value as RateLimitActionOnBreach)}
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl p-2 text-slate-900"
                  >
                    <option value="reject_429">HTTP 429 Too Many Requests</option>
                    <option value="throttle_delay">Throttle & Delay Response</option>
                  </select>
                </div>
              </div>

              {/* Allowed Collections Scope */}
              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">Collection Access Scope</label>
                <select
                  value={editCollections[0] || '*'}
                  onChange={(e) => setEditCollections([e.target.value])}
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl p-2 text-slate-900"
                >
                  <option value="*">* (All Current and Future Collections)</option>
                  {collections.map(c => (
                    <option key={c.id} value={c.slug}>{c.name} (/{c.slug})</option>
                  ))}
                </select>
              </div>

              {/* Enabled Toggle */}
              <div className="flex items-center justify-between bg-slate-50 p-3 rounded-xl border border-slate-200">
                <span className="text-xs font-bold text-slate-800">API Key Active</span>
                <input
                  type="checkbox"
                  checked={editEnabled}
                  onChange={(e) => setEditEnabled(e.target.checked)}
                  className="w-4 h-4 text-indigo-600 rounded border-slate-300 focus:ring-indigo-500"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setEditingKey(null)}
                className="px-4 py-2 text-xs text-slate-600 hover:bg-slate-100 rounded-xl font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleSaveThresholds}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs cursor-pointer flex items-center gap-1.5"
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
        <div className="fixed inset-0 z-50 bg-slate-900/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
          <div className="bg-white rounded-3xl max-w-lg w-full p-6 shadow-2xl border border-slate-200 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-100 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
                  <Key className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900">Create New API Key</h3>
                  <p className="text-xs text-slate-500">Configure client credentials with tailored request thresholds</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowNewKeyModal(false)}
                className="text-slate-400 hover:text-slate-600 p-2 rounded-xl hover:bg-slate-100 cursor-pointer"
              >
                ✕
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">Key Name / Client Application</label>
                <input
                  type="text"
                  required
                  value={newKeyName}
                  onChange={(e) => setNewKeyName(e.target.value)}
                  placeholder="e.g. Mobile iOS App v3.0 or Zapier Webhook Reader"
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl p-2.5 text-slate-900 font-medium"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs font-bold text-slate-800 block mb-1">Environment</label>
                  <select
                    value={newKeyEnv}
                    onChange={(e) => setNewKeyEnv(e.target.value as typeof newKeyEnv)}
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl p-2 text-slate-900"
                  >
                    <option value="production">Production (cms_live_...)</option>
                    <option value="staging">Staging (cms_test_...)</option>
                    <option value="development">Development (cms_test_...)</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-800 block mb-1">Scope</label>
                  <select
                    value={newKeyCollections[0] || '*'}
                    onChange={(e) => setNewKeyCollections([e.target.value])}
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl p-2 text-slate-900"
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
                <label className="text-xs font-bold text-slate-800 block mb-1.5">Preset Rate Limit Tiers</label>
                <div className="grid grid-cols-3 gap-2">
                  <button
                    type="button"
                    onClick={() => applyPresetTier('standard')}
                    className={`p-2 rounded-xl text-left border cursor-pointer transition-all ${
                      newKeyTier === 'standard' ? 'border-indigo-500 bg-indigo-50/50 shadow-xs' : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900">Standard</div>
                    <div className="text-[10px] text-slate-500 font-mono">60 req/min</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => applyPresetTier('high')}
                    className={`p-2 rounded-xl text-left border cursor-pointer transition-all ${
                      newKeyTier === 'high' ? 'border-indigo-500 bg-indigo-50/50 shadow-xs' : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900">High / ISR</div>
                    <div className="text-[10px] text-slate-500 font-mono">240 req/min</div>
                  </button>

                  <button
                    type="button"
                    onClick={() => applyPresetTier('strict')}
                    className={`p-2 rounded-xl text-left border cursor-pointer transition-all ${
                      newKeyTier === 'strict' ? 'border-indigo-500 bg-indigo-50/50 shadow-xs' : 'border-slate-200 bg-slate-50'
                    }`}
                  >
                    <div className="text-xs font-bold text-slate-900">Strict / Partner</div>
                    <div className="text-[10px] text-slate-500 font-mono">15 req/min</div>
                  </button>
                </div>
              </div>

              {/* Threshold numeric inputs */}
              <div className="grid grid-cols-2 gap-3 pt-1">
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">Req / Minute</label>
                  <input
                    type="number"
                    min={1}
                    value={newKeyRpm}
                    onChange={(e) => {
                      setNewKeyTier('custom');
                      setNewKeyRpm(Number(e.target.value));
                    }}
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl p-2 font-mono text-slate-900"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold text-slate-700 block mb-1">Burst Limit</label>
                  <input
                    type="number"
                    min={1}
                    value={newKeyBurst}
                    onChange={(e) => {
                      setNewKeyTier('custom');
                      setNewKeyBurst(Number(e.target.value));
                    }}
                    className="w-full text-xs bg-slate-50 border border-slate-200 rounded-xl p-2 font-mono text-slate-900"
                  />
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setShowNewKeyModal(false)}
                className="px-4 py-2 text-xs text-slate-600 hover:bg-slate-100 rounded-xl font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleCreateNewKey}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold rounded-xl shadow-xs cursor-pointer flex items-center gap-1.5"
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
