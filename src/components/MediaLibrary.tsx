import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
    Image as ImageIcon,
    Upload,
    Sparkles,
    CheckCircle2,
    AlertTriangle,
    Trash2,
    Edit3,
    Copy,
    Check,
    ExternalLink,
    Grid,
    List,
    Search,
    Filter,
    Folder,
    Tag,
    Zap,
    Maximize2,
    Eye,
    RefreshCw,
    FileText,
    Lock,
    X,
    ArrowRight,
    Info,
    SlidersHorizontal,
    Plus
} from 'lucide-react';
import { MediaAsset, MediaFormat } from '../types';
import { useAuth } from '../context/AuthContext';
import { readJsonResponse, readFailure } from '../utils/apiResponse';

interface MediaLibraryProps {
    onSelectAsset?: (asset: MediaAsset) => void;
    isModalPicker?: boolean;
    onCloseModalPicker?: () => void;
}

export const MediaLibrary: React.FC<MediaLibraryProps> = ({
    onSelectAsset,
    isModalPicker = false,
    onCloseModalPicker
}) => {
    const { permissions, role, setShowRoleModal, authFetch } = useAuth();

    const [assets, setAssets] = useState<MediaAsset[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [selectedFolder, setSelectedFolder] = useState<string>('all');
    const [selectedFormat, setSelectedFormat] = useState<string>('all');
    const [selectedSeoFilter, setSelectedSeoFilter] = useState<'all' | 'missing_alt' | 'has_alt' | 'needs_webp'>('all');
    const [sortBy, setSortBy] = useState<'date_desc' | 'date_asc' | 'size_desc' | 'size_asc' | 'name_asc'>('date_desc');
    const [viewMode, setViewMode] = useState<'grid' | 'list'>('grid');

    // Selected asset for Inspector Drawer / Modal
    const [activeAsset, setActiveAsset] = useState<MediaAsset | null>(null);

    // Inspector form state
    const [editTitle, setEditTitle] = useState('');
    const [editAltText, setEditAltText] = useState('');
    const [editCaption, setEditCaption] = useState('');
    const [editFolder, setEditFolder] = useState<'articles' | 'products' | 'banners' | 'general'>('general');
    const [editTags, setEditTags] = useState<string[]>([]);
    const [newTagInput, setNewTagInput] = useState('');
    const [savingAsset, setSavingAsset] = useState(false);
    const [convertingWebp, setConvertingWebp] = useState(false);
    const [generatingAiAlt, setGeneratingAiAlt] = useState(false);
    const [aiNotice, setAiNotice] = useState<string | null>(null);

    // Upload Modal State
    const [showUploadModal, setShowUploadModal] = useState(false);
    const [uploadTab, setUploadTab] = useState<'file' | 'url' | 'preset'>('file');
    const [importUrl, setImportUrl] = useState('');
    const [importTitle, setImportTitle] = useState('');
    const [importAltText, setImportAltText] = useState('');
    const [importFolder, setImportFolder] = useState<'articles' | 'products' | 'banners' | 'general'>('articles');
    const [uploadDragging, setUploadDragging] = useState(false);
    const [uploadError, setUploadError] = useState<string | null>(null);
    const [isUploading, setIsUploading] = useState(false);
    const [uploadProgress, setUploadProgress] = useState(0);
    const [uploadFileName, setUploadFileName] = useState('');
    const fileInputRef = useRef<HTMLInputElement>(null);

    // Feedback notifications
    const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
    const [successToast, setSuccessToast] = useState<string | null>(null);

    const showToast = (msg: string) => {
        setSuccessToast(msg);
        setTimeout(() => setSuccessToast(null), 3500);
    };

    // Fetch assets from backend
    const fetchAssets = async () => {
        try {
            setLoading(true);
            const res = await authFetch('/api/media');
            const json = await readJsonResponse<any>(res);
            if (json.success && Array.isArray(json.data)) {
                setAssets(json.data);
            }
        } catch (err) {
            console.error('Failed to load media assets:', err);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchAssets();
    }, []);

    // When active asset changes, sync inspector form
    useEffect(() => {
        if (activeAsset) {
            setEditTitle(activeAsset.title);
            setEditAltText(activeAsset.altText || '');
            setEditCaption(activeAsset.caption || '');
            setEditFolder(activeAsset.folder || 'general');
            setEditTags([...activeAsset.tags]);
            setAiNotice(null);
        }
    }, [activeAsset]);

    // Format file size
    const formatBytes = (bytes: number) => {
        if (!bytes || bytes === 0) return '0 B';
        if (bytes < 1024) return `${bytes} B`;
        if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
        return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
    };

    // Filtered and sorted assets
    const filteredAssets = useMemo(() => {
        return assets.filter((item) => {
            // Search
            if (searchQuery.trim()) {
                const q = searchQuery.toLowerCase();
                const matchTitle = item.title.toLowerCase().includes(q);
                const matchFile = item.filename.toLowerCase().includes(q);
                const matchAlt = (item.altText || '').toLowerCase().includes(q);
                const matchTags = item.tags.some((t) => t.toLowerCase().includes(q));
                if (!matchTitle && !matchFile && !matchAlt && !matchTags) return false;
            }
            // Folder
            if (selectedFolder !== 'all' && item.folder !== selectedFolder) {
                return false;
            }
            // Format
            if (selectedFormat !== 'all' && item.format.toLowerCase() !== selectedFormat.toLowerCase()) {
                return false;
            }
            // SEO Audit filter
            if (selectedSeoFilter === 'missing_alt' && item.altText && item.altText.trim() !== '') {
                return false;
            }
            if (selectedSeoFilter === 'has_alt' && (!item.altText || item.altText.trim() === '')) {
                return false;
            }
            if (selectedSeoFilter === 'needs_webp' && (item.format === 'webp' || item.format === 'svg' || item.format === 'pdf')) {
                return false;
            }
            return true;
        }).sort((a, b) => {
            if (sortBy === 'date_asc') return new Date(a.uploadedAt).getTime() - new Date(b.uploadedAt).getTime();
            if (sortBy === 'size_desc') return b.size - a.size;
            if (sortBy === 'size_asc') return a.size - b.size;
            if (sortBy === 'name_asc') return a.title.localeCompare(b.title);
            return new Date(b.uploadedAt).getTime() - new Date(a.uploadedAt).getTime();
        });
    }, [assets, searchQuery, selectedFolder, selectedFormat, selectedSeoFilter, sortBy]);

    // DAM Stats
    const totalStorageBytes = useMemo(() => assets.reduce((acc, curr) => acc + curr.size, 0), [assets]);
    const webpPercentage = useMemo(() => {
        if (assets.length === 0) return 0;
        const webpCount = assets.filter((a) => a.format === 'webp').length;
        return Math.round((webpCount / assets.length) * 100);
    }, [assets]);
    const altTextCoverage = useMemo(() => {
        if (assets.length === 0) return 0;
        const withAlt = assets.filter((a) => a.altText && a.altText.trim().length > 0).length;
        return Math.round((withAlt / assets.length) * 100);
    }, [assets]);
    const missingAltCount = useMemo(() => assets.filter((a) => !a.altText || a.altText.trim() === '').length, [assets]);

    // Copy helper
    const handleCopy = (text: string, label: string) => {
        navigator.clipboard.writeText(text);
        setCopiedUrl(label);
        showToast(`Copied ${label} to clipboard!`);
        setTimeout(() => setCopiedUrl(null), 2500);
    };

    // Save updated metadata
    const handleSaveMetadata = async () => {
        if (!activeAsset) return;
        if (!permissions.canWriteContent) {
            setShowRoleModal(true);
            return;
        }

        try {
            setSavingAsset(true);
            const res = await authFetch(`/api/media/${activeAsset.id}`, {
                method: 'PUT',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    title: editTitle,
                    altText: editAltText,
                    caption: editCaption,
                    folder: editFolder,
                    tags: editTags
                })
            });
            const data = await readJsonResponse<any>(res);
            if (data.success && data.data) {
                setAssets((prev) => prev.map((a) => (a.id === activeAsset.id ? data.data : a)));
                setActiveAsset(data.data);
                showToast('Asset metadata saved successfully');
            }
        } catch (err) {
            console.error('Failed to update asset:', err);
        } finally {
            setSavingAsset(false);
        }
    };

    // Delete asset
    const handleDeleteAsset = async (id: string) => {
        if (!permissions.canDeleteContent) {
            setShowRoleModal(true);
            return;
        }
        if (!confirm('Are you sure you want to delete this media asset? This action cannot be undone.')) return;

        try {
            const res = await authFetch(`/api/media/${id}`, { method: 'DELETE' });
            const data = await readJsonResponse<any>(res);
            if (data.success) {
                setAssets((prev) => prev.filter((a) => a.id !== id));
                if (activeAsset?.id === id) setActiveAsset(null);
                showToast('Asset deleted from library');
            }
        } catch (err) {
            console.error('Delete error:', err);
        }
    };

    // AI SEO Alt-Text Generator with Gemini
    const handleGenerateAiAltText = async () => {
        if (!activeAsset) return;
        if (!permissions.canUseAiOptimization) {
            setShowRoleModal(true);
            return;
        }

        try {
            setGeneratingAiAlt(true);
            setAiNotice(null);

            const res = await authFetch('/api/media/ai-alt-text', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    filename: activeAsset.filename,
                    title: editTitle || activeAsset.title,
                    caption: editCaption || activeAsset.caption,
                    context: `Headless CMS content image in folder ${editFolder || activeAsset.folder}`
                })
            });

            const json = await readJsonResponse<any>(res);
            // Every AI endpoint answers in the standard envelope, so the fields
            // live under `data`. Reading them off the top level left the button
            // looking successful while filling in nothing.
            const generated = json.data || {};
            if (json.success) {
                if (generated.altText) setEditAltText(generated.altText);
                if (generated.caption && !editCaption) setEditCaption(generated.caption);
                if (Array.isArray(generated.suggestedTags) && generated.suggestedTags.length > 0) {
                    const combined = Array.from(new Set([...editTags, ...generated.suggestedTags]));
                    setEditTags(combined);
                }
                setAiNotice(generated.seoAdvice || 'SEO Alt-Text optimized for Google Search & Screen Readers.');
                showToast('AI generated SEO Alt-Text & tags!');
            } else {
                setAiNotice(json.error || 'AI alt-text gagal dibuat.');
            }
        } catch (err) {
            // A silent failure here looks like a button that does nothing.
            console.error('AI Alt-text generation failed:', err);
            setAiNotice(readFailure(err));
        } finally {
            setGeneratingAiAlt(false);
        }
    };

    // Convert to WebP: the browser canvas does the conversion, the result
    // is uploaded as a real file, and only then recorded on the asset. If
    // the canvas cannot read the image (CORS, format), that is reported —
    // the asset is never marked converted without a converted file.
    const handleConvertToWebp = async (asset: MediaAsset) => {
        if (!permissions.canWriteContent) {
            setShowRoleModal(true);
            return;
        }
        setConvertingWebp(true);
        try {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            await new Promise<void>((resolve, reject) => {
                img.onload = () => resolve();
                img.onerror = () => reject(new Error('the browser could not load this image (CORS or format)'));
                img.src = asset.url;
            });
            const canvas = document.createElement('canvas');
            canvas.width = img.width;
            canvas.height = img.height;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('canvas is unavailable in this browser');
            ctx.drawImage(img, 0, 0);
            const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/webp', 0.82));
            if (!blob) throw new Error('this browser cannot encode WebP');

            const form = new FormData();
            form.append('file', blob, asset.filename.replace(/\.[^.]+$/, '') + '.webp');
            form.append('folder', asset.folder || 'general');
            form.append('register', '0');
            const upRes = await authFetch('/api/media/upload', { method: 'POST', body: form });
            const upJson = await readJsonResponse<any>(upRes);
            if (!upRes.ok || !upJson.success || !upJson.data?.url) {
                throw new Error(upJson.error || 'WebP upload failed');
            }

            const res = await authFetch(`/api/media/${asset.id}/convert-webp`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ webpUrl: upJson.data.url, webpSize: blob.size })
            });
            const json = await readJsonResponse<any>(res);
            if (!res.ok || !json.success || !json.data) {
                throw new Error(json.error || 'Recording the conversion failed');
            }
            setAssets((prev) => prev.map((a) => (a.id === asset.id ? json.data : a)));
            if (activeAsset?.id === asset.id) {
                setActiveAsset(json.data);
            }
            showToast(json.message || 'Asset converted to WebP!');
        } catch (err) {
            showToast(`WebP conversion failed: ${readFailure(err)}`);
        } finally {
            setConvertingWebp(false);
        }
    };

    // Process and upload file — real multipart POST with progress.
    // Server performs validation, dimension detection, and disk storage;
    // the returned asset carries a served /uploads/... URL.
    const handleUploadFile = (file: File) => {
        if (!permissions.canWriteContent) {
            setShowRoleModal(true);
            return;
        }

        setIsUploading(true);
        setUploadError(null);
        setUploadProgress(0);
        setUploadFileName(file.name);

        const form = new FormData();
        form.append('file', file);
        form.append('folder', importFolder);
        form.append('tags', `upload,${importFolder}`);

        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/media/upload');

        // Attach the bearer token like authFetch does.
        try {
            const token = localStorage.getItem('apex_cms_token');
            if (token) xhr.setRequestHeader('Authorization', `Bearer ${token}`);
        } catch {
            // ignore storage errors; request will proceed unauthenticated and fail with 401
        }

        xhr.upload.onprogress = (e) => {
            if (e.lengthComputable) {
                setUploadProgress(Math.round((e.loaded / e.total) * 100));
            }
        };

        xhr.onload = () => {
            try {
                const json = JSON.parse(xhr.responseText);
                if (xhr.status >= 200 && xhr.status < 300 && json.success && json.data) {
                    setAssets((prev) => [json.data, ...prev]);
                    setShowUploadModal(false);
                    setActiveAsset(json.data);
                    const dims = json.data.width && json.data.height ? ` at ${json.data.width}×${json.data.height}px` : '';
                    showToast(`Uploaded "${file.name}"${dims}`);
                } else if (xhr.status === 401) {
                    setUploadError('Session expired — please sign in again.');
                } else if (xhr.status === 413) {
                    setUploadError('File exceeds the 25 MB upload limit.');
                } else if (xhr.status === 415) {
                    setUploadError(json.error || 'Unsupported file type.');
                } else {
                    setUploadError(json.error || `Upload failed (${xhr.status})`);
                }
            } catch {
                setUploadError(`Upload failed (${xhr.status})`);
            } finally {
                setIsUploading(false);
                setUploadProgress(0);
                setUploadFileName('');
            }
        };

        xhr.onerror = () => {
            setUploadError('Network error during upload — is the Go server running?');
            setIsUploading(false);
            setUploadProgress(0);
            setUploadFileName('');
        };

        xhr.send(form);
    };

    // Preset sample assets for quick addition
    const samplePresets = [
        {
            name: 'Cyberpunk Neon City Skyline',
            url: 'https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=1920&q=80&auto=format',
            filename: 'neon-cyberpunk-city-banner.jpg',
            folder: 'banners' as const,
            format: 'jpeg' as const,
            size: 512000,
            width: 1920,
            height: 1080
        },
        {
            name: 'Modern AI Robotics Processor Microchip',
            url: 'https://images.unsplash.com/photo-1518770660439-4636190af475?w=1600&q=80&auto=format',
            filename: 'ai-microprocessor-neural-hardware.jpg',
            folder: 'articles' as const,
            format: 'jpeg' as const,
            size: 620000,
            width: 1600,
            height: 1067
        },
        {
            name: 'Minimal Smartwatch Studio Shot',
            url: 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=1200&q=80&auto=format',
            filename: 'minimal-smartwatch-hardware.png',
            folder: 'products' as const,
            format: 'png' as const,
            size: 890000,
            width: 1200,
            height: 800
        }
    ];

    const handleImportPreset = async (preset: typeof samplePresets[0]) => {
        if (!permissions.canWriteContent) {
            setShowRoleModal(true);
            return;
        }

        try {
            setIsUploading(true);
            const res = await authFetch('/api/media', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    filename: preset.filename,
                    title: preset.name,
                    url: preset.url,
                    mimeType: `image/${preset.format}`,
                    size: preset.size,
                    width: preset.width,
                    height: preset.height,
                    format: preset.format,
                    folder: preset.folder,
                    tags: ['preset', preset.folder]
                })
            });
            const json = await readJsonResponse<any>(res);
            if (json.success && json.data) {
                setAssets((prev) => [json.data, ...prev]);
                setShowUploadModal(false);
                setActiveAsset(json.data);
                showToast(`Imported preset asset "${preset.name}"`);
            }
        } catch (err) {
            setUploadError(err instanceof Error ? err.message : 'Failed to import preset asset');
        } finally {
            setIsUploading(false);
        }
    };

    const handleImportUrl = async () => {
        if (!importUrl.trim()) return;
        if (!permissions.canWriteContent) {
            setShowRoleModal(true);
            return;
        }

        try {
            setIsUploading(true);
            setUploadError(null);
            const filename = importUrl.split('/').pop()?.split('?')[0] || 'imported-web-asset.jpg';
            const format = filename.split('.').pop()?.toLowerCase() || 'jpeg';

            const res = await authFetch('/api/media', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    filename,
                    title: importTitle || filename.replace(/[-_]/g, ' ').replace(/\.[^/.]+$/, ''),
                    altText: importAltText,
                    url: importUrl,
                    mimeType: `image/${format}`,
                    size: 320000,
                    format,
                    folder: importFolder,
                    tags: ['imported', importFolder]
                })
            });
            const json = await readJsonResponse<any>(res);
            if (json.success && json.data) {
                setAssets((prev) => [json.data, ...prev]);
                setShowUploadModal(false);
                setImportUrl('');
                setActiveAsset(json.data);
                showToast('Asset imported from URL');
            } else {
                setUploadError(json.error || 'Import failed');
            }
        } catch (err) {
            setUploadError(err instanceof Error ? err.message : 'Failed to import preset asset');
        } finally {
            setIsUploading(false);
        }
    };

    // Badge helpers
    const getFormatBadge = (fmt: MediaFormat) => {
        switch (fmt) {
            case 'webp':
                return <span className="bg-ink text-paper border border-ink font-bold px-1.5 py-0.5 rounded text-[10px] tracking-wide">WEBP</span>;
            case 'png':
                return <span className="bg-accent text-paper border border-accent font-bold px-1.5 py-0.5 rounded text-[10px] tracking-wide">PNG</span>;
            case 'jpeg':
            case 'jpg':
                return <span className="bg-ink text-paper border border-ink font-bold px-1.5 py-0.5 rounded text-[10px] tracking-wide">JPEG</span>;
            case 'svg':
                return <span className="bg-ink text-accent border border-rule font-bold px-1.5 py-0.5 rounded text-[10px] tracking-wide">SVG</span>;
            default:
                return <span className="bg-wash text-ink border border-rule font-bold px-1.5 py-0.5 rounded text-[10px] tracking-wide">{fmt.toUpperCase()}</span>;
        }
    };

    return (
        <div className={`p-4 sm:p-6 lg:p-8 w-full space-y-6 ${isModalPicker ? 'bg-paper ' : ''}`}>
            {/* Toast notification */}
            {successToast && (
                <div className="fixed bottom-6 right-6 z-50 bg-ink text-paper text-xs px-4 py-3 flex items-center gap-2 border border-rule animate-in slide-in-">
                    <CheckCircle2 className="w-4 h-4 text-ink shrink-0" />
                    <span>{successToast}</span>
                </div>
            )}

            {/* Header & DAM Metrics Overview */}
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-rule pb-5">
                <div>
                    <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-ink text-paper flex items-center justify-center ">
                            <ImageIcon className="w-5 h-5" />
                        </div>
                        <div>
                            <div className="flex items-center gap-2">
                                <h1 className="text-xl font-bold text-ink tracking-tight">
                                    Media & Asset Library (DAM)
                                </h1>
                                <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-paper text-ink border border-rule">
                                    Cloud DAM
                                </span>
                                <span className="text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded bg-ink text-paper border border-ink flex items-center gap-1">
                                    <Sparkles className="w-3 h-3 text-ink" />
                                    AI Vision SEO
                                </span>
                            </div>
                            <p className="text-xs text-ink-soft mt-0.5">
                                Centralized asset storage, resolution inspector, WebP bandwidth optimizer, and AI-assisted SEO Alt-Text generator
                            </p>
                        </div>
                    </div>
                </div>

                {/* Primary Action Button */}
                <div className="flex items-center gap-2.5">
                    {isModalPicker && onCloseModalPicker && (
                        <button
                            type="button"
                            onClick={onCloseModalPicker}
                            className="px-3 py-2 text-xs font-semibold text-ink-soft hover:text-ink hover:bg-wash border border-rule transition-colors cursor-pointer"
                        >
                            Cancel
                        </button>
                    )}

                    {permissions.canWriteContent ? (
                        <button
                            type="button"
                            onClick={() => {
                                setUploadError(null);
                                setShowUploadModal(true);
                            }}
                            className="flex items-center gap-2 bg-ink hover:bg-accent text-paper text-xs font-semibold px-4 py-2.5 transition-all cursor-pointer hover:shadow-indigo-500/20"
                        >
                            <Upload className="w-4 h-4" />
                            <span>Upload / Import Asset</span>
                        </button>
                    ) : (
                        <button
                            type="button"
                            onClick={() => setShowRoleModal(true)}
                            className="flex items-center gap-2 bg-wash hover:bg-wash text-ink-soft text-xs font-medium px-4 py-2.5 border border-rule cursor-pointer"
                            title="Upload restricted for Viewer role"
                        >
                            <Lock className="w-4 h-4 text-ink-faint" />
                            <span>Viewer (Read-Only)</span>
                        </button>
                    )}
                </div>
            </div>

            {/* Metrics Bento Cards */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
                {/* Total Storage */}
                <div className="bg-paper p-4 border border-rule ">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-ink-soft">Total DAM Storage</span>
                        <Folder className="w-4 h-4 text-ink-faint" />
                    </div>
                    <div className="text-lg font-bold text-ink mt-1.5">
                        {formatBytes(totalStorageBytes)}
                    </div>
                    <div className="text-[11px] text-ink-soft mt-0.5">
                        Across {assets.length} managed media assets
                    </div>
                </div>

                {/* WebP Adoption */}
                <div className="bg-paper p-4 border border-rule ">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-ink-soft">WebP Adoption</span>
                        <Zap className="w-4 h-4 text-ink" />
                    </div>
                    <div className="flex items-baseline gap-2 mt-1.5">
                        <span className="text-lg font-bold text-ink">{webpPercentage}%</span>
                        <span className="text-[11px] text-ink font-medium">Core Web Vitals Ready</span>
                    </div>
                    <div className="w-full bg-wash h-1.5 overflow-hidden mt-2">
                        <div className="bg-ink h-full transition-all" style={{ width: `${webpPercentage}%` }} />
                    </div>
                </div>

                {/* SEO Alt-Text Health */}
                <div className="bg-paper p-4 border border-rule ">
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-ink-soft">Alt-Text SEO Coverage</span>
                        <Sparkles className="w-4 h-4 text-accent" />
                    </div>
                    <div className="flex items-baseline gap-2 mt-1.5">
                        <span className="text-lg font-bold text-ink">{altTextCoverage}%</span>
                        <span className="text-[11px] text-ink-soft">WCAG 2.1 Compliant</span>
                    </div>
                    <div className="w-full bg-wash h-1.5 overflow-hidden mt-2">
                        <div className="bg-ink h-full transition-all" style={{ width: `${altTextCoverage}%` }} />
                    </div>
                </div>

                {/* Attention Items */}
                <div
                    onClick={() => setSelectedSeoFilter(missingAltCount > 0 ? 'missing_alt' : 'all')}
                    className={`p-4 border transition-all cursor-pointer ${missingAltCount > 0
                            ? 'bg-accent border-accent hover:bg-accent'
                            : 'bg-paper border-rule hover:bg-paper'
                        }`}
                >
                    <div className="flex items-center justify-between">
                        <span className="text-xs font-medium text-ink-soft">SEO Action Required</span>
                        <AlertTriangle className={`w-4 h-4 ${missingAltCount > 0 ? 'text-accent' : 'text-ink-faint'}`} />
                    </div>
                    <div className="text-lg font-bold text-ink mt-1.5">
                        {missingAltCount > 0 ? `${missingAltCount} Assets Missing Alt-Text` : 'All Alt-Texts Complete!'}
                    </div>
                    <div className="text-[11px] text-accent mt-0.5">
                        {missingAltCount > 0 ? 'Click to filter and generate with AI →' : 'Optimized for Google Image Search'}
                    </div>
                </div>
            </div>

            {/* Filter and Control Bar */}
            <div className="bg-paper border border-rule p-3.5 space-y-3 ">
                <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                    {/* Search */}
                    <div className="relative flex-1">
                        <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-ink-faint" />
                        <input
                            type="text"
                            value={searchQuery}
                            onChange={(e) => setSearchQuery(e.target.value)}
                            placeholder="Search assets by title, filename, SEO alt-text, or tags..."
                            className="w-full pl-9 pr-3 py-1.5 text-xs bg-paper border border-rule focus:outline-hidden focus:border-accent focus:border-accent transition-all text-ink placeholder:text-ink-faint"
                        />
                        {searchQuery && (
                            <button
                                type="button"
                                onClick={() => setSearchQuery('')}
                                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-ink-faint hover:text-ink-soft"
                            >
                                <X className="w-3.5 h-3.5" />
                            </button>
                        )}
                    </div>

                    {/* Right Controls */}
                    <div className="flex items-center flex-wrap gap-2">
                        {/* Sort */}
                        <div className="flex items-center gap-1.5 text-xs text-ink-soft">
                            <SlidersHorizontal className="w-3.5 h-3.5 text-ink-faint" />
                            <select
                                value={sortBy}
                                onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
                                className="bg-paper border border-rule px-2.5 py-1 text-xs text-ink font-medium focus:outline-hidden focus:border-accent cursor-pointer"
                            >
                                <option value="date_desc">Newest Uploaded</option>
                                <option value="date_asc">Oldest Uploaded</option>
                                <option value="size_desc">File Size (Largest)</option>
                                <option value="size_asc">File Size (Smallest)</option>
                                <option value="name_asc">Title (A - Z)</option>
                            </select>
                        </div>

                        {/* View Mode Toggle */}
                        <div className="flex items-center bg-wash p-0.5 border border-rule">
                            <button
                                type="button"
                                onClick={() => setViewMode('grid')}
                                className={`p-1.5 text-xs transition-colors cursor-pointer ${viewMode === 'grid' ? 'bg-paper text-accent font-semibold' : 'text-ink-soft hover:text-ink'
                                    }`}
                                title="Grid Gallery View"
                            >
                                <Grid className="w-3.5 h-3.5" />
                            </button>
                            <button
                                type="button"
                                onClick={() => setViewMode('list')}
                                className={`p-1.5 text-xs transition-colors cursor-pointer ${viewMode === 'list' ? 'bg-paper text-accent font-semibold' : 'text-ink-soft hover:text-ink'
                                    }`}
                                title="Detailed Table View"
                            >
                                <List className="w-3.5 h-3.5" />
                            </button>
                        </div>
                    </div>
                </div>

                {/* Category Folders & SEO Quick Pills */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-rule">
                    {/* Folders */}
                    <div className="flex items-center gap-1.5 overflow-x-auto pb-1 text-xs">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-ink-faint mr-1">Folder:</span>
                        {[
                            { id: 'all', label: 'All Folders' },
                            { id: 'articles', label: 'Articles' },
                            { id: 'products', label: 'Products' },
                            { id: 'banners', label: 'Banners' },
                            { id: 'general', label: 'General' }
                        ].map((f) => (
                            <button
                                key={f.id}
                                type="button"
                                onClick={() => setSelectedFolder(f.id)}
                                className={`px-2.5 py-1 transition-all cursor-pointer ${selectedFolder === f.id
                                        ? 'bg-ink text-paper font-semibold '
                                        : 'bg-paper hover:bg-wash text-ink-soft border border-rule'
                                    }`}
                            >
                                {f.label}
                            </button>
                        ))}
                    </div>

                    {/* SEO Filters */}
                    <div className="flex items-center gap-1.5 text-xs">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-ink-faint mr-1">SEO Audit:</span>
                        <button
                            type="button"
                            onClick={() => setSelectedSeoFilter(selectedSeoFilter === 'missing_alt' ? 'all' : 'missing_alt')}
                            className={`px-2.5 py-1 border transition-all cursor-pointer flex items-center gap-1 ${selectedSeoFilter === 'missing_alt'
                                    ? 'bg-accent text-paper border-accent font-bold'
                                    : 'bg-paper hover:bg-paper text-ink-soft border-rule'
                                }`}
                        >
                            <AlertTriangle className="w-3 h-3 text-accent" />
                            <span>Missing Alt-Text ({missingAltCount})</span>
                        </button>
                        <button
                            type="button"
                            onClick={() => setSelectedSeoFilter(selectedSeoFilter === 'needs_webp' ? 'all' : 'needs_webp')}
                            className={`px-2.5 py-1 border transition-all cursor-pointer flex items-center gap-1 ${selectedSeoFilter === 'needs_webp'
                                    ? 'bg-ink text-paper border-ink font-bold'
                                    : 'bg-paper hover:bg-paper text-ink-soft border-rule'
                                }`}
                        >
                            <Zap className="w-3 h-3 text-ink" />
                            <span>Can Optimize WebP</span>
                        </button>
                    </div>
                </div>
            </div>

            {/* Asset Presentation Area */}
            {loading ? (
                <div className="p-16 text-center bg-paper border border-rule">
                    <RefreshCw className="w-6 h-6 animate-spin text-accent mx-auto mb-2" />
                    <p className="text-xs text-ink-soft font-medium">Loading Digital Asset Management Library...</p>
                </div>
            ) : filteredAssets.length === 0 ? (
                <div className="p-16 text-center bg-paper border border-dashed border-rule">
                    <ImageIcon className="w-10 h-10 text-ink-faint mx-auto mb-3" />
                    <h3 className="text-sm font-bold text-ink">No media assets match your filter</h3>
                    <p className="text-xs text-ink-soft mt-1 max-w-sm mx-auto">
                        Try adjusting your search keywords, clear the folder filter, or upload a new asset directly.
                    </p>
                    <button
                        type="button"
                        onClick={() => {
                            setSearchQuery('');
                            setSelectedFolder('all');
                            setSelectedFormat('all');
                            setSelectedSeoFilter('all');
                        }}
                        className="mt-4 px-3.5 py-1.5 bg-wash hover:bg-wash text-ink text-xs font-semibold transition-colors cursor-pointer"
                    >
                        Reset Filters
                    </button>
                </div>
            ) : viewMode === 'grid' ? (
                /* GRID VIEW */
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {filteredAssets.map((asset) => {
                        const hasAlt = asset.altText && asset.altText.trim().length > 0;
                        const isWebp = asset.format === 'webp';
                        const isSelectedForPicker = activeAsset?.id === asset.id;

                        return (
                            <div
                                key={asset.id}
                                className={`group bg-paper border transition-all overflow-hidden flex flex-col justify-between ${isSelectedForPicker
                                        ? 'border-ink ring-2 ring-accent-soft'
                                        : 'border-rule hover:border-rule '
                                    }`}
                            >
                                {/* Thumbnail Header with badges */}
                                <div className="relative aspect-video bg-ink/5 overflow-hidden flex items-center justify-center">
                                    {asset.format === 'pdf' ? (
                                        <div className="flex flex-col items-center justify-center p-6 text-ink-faint">
                                            <FileText className="w-12 h-12 text-accent mb-2" />
                                            <span className="text-[11px] font-semibold text-ink-soft uppercase">PDF Document</span>
                                        </div>
                                    ) : (
                                        <img
                                            src={asset.thumbnailUrl || asset.url}
                                            alt={asset.altText || asset.title}
                                            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                                            loading="lazy"
                                        />
                                    )}

                                    {/* Top floating badges */}
                                    <div className="absolute top-2 left-2 flex items-center gap-1.5">
                                        {getFormatBadge(asset.format)}
                                        {asset.width && asset.height && (
                                            <span className="bg-ink/80 backdrop-blur-xs text-paper text-[10px] font-mono px-1.5 py-0.5 rounded">
                                                {asset.width}×{asset.height}
                                            </span>
                                        )}
                                    </div>

                                    {/* SEO Alt-Text Status Indicator Badge */}
                                    <div className="absolute top-2 right-2">
                                        {hasAlt ? (
                                            <span
                                                className="w-6 h-6 bg-ink text-paper flex items-center justify-center "
                                                title={`SEO Alt-Text: "${asset.altText}"`}
                                            >
                                                <Check className="w-3.5 h-3.5" />
                                            </span>
                                        ) : (
                                            <span
                                                className="w-6 h-6 bg-accent text-paper flex items-center justify-center animate-bounce"
                                                title="Missing SEO Alt-Text! Click to generate with AI"
                                            >
                                                <AlertTriangle className="w-3.5 h-3.5" />
                                            </span>
                                        )}
                                    </div>

                                    {/* Hover Quick Overlay Actions */}
                                    <div className="absolute inset-0 bg-ink/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2 p-2">
                                        <button
                                            type="button"
                                            onClick={() => setActiveAsset(asset)}
                                            className="p-2 bg-paper/95 text-ink hover:bg-wash text-xs font-semibold flex items-center gap-1 cursor-pointer"
                                            title="Inspect resolution, edit alt-text, convert WebP"
                                        >
                                            <Eye className="w-3.5 h-3.5 text-accent" />
                                            <span>Inspect</span>
                                        </button>

                                        {isModalPicker && onSelectAsset && (
                                            <button
                                                type="button"
                                                onClick={() => onSelectAsset(asset)}
                                                className="p-2 bg-ink text-paper hover:bg-ink text-xs font-semibold flex items-center gap-1 cursor-pointer"
                                            >
                                                <Check className="w-3.5 h-3.5" />
                                                <span>Select</span>
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {/* Card Info */}
                                <div className="p-3.5 flex-1 flex flex-col justify-between">
                                    <div>
                                        <h4 className="text-xs font-bold text-ink truncate leading-snug" title={asset.title}>
                                            {asset.title}
                                        </h4>
                                        <p className="text-[11px] text-ink-faint font-mono truncate mt-0.5" title={asset.filename}>
                                            {asset.filename}
                                        </p>

                                        {/* SEO Alt-Text Snippet or Warning */}
                                        <div className="mt-2.5">
                                            {hasAlt ? (
                                                <p className="text-[11px] text-ink-soft line-clamp-1 bg-paper p-1.5 rounded border border-rule">
                                                    <span className="font-semibold text-ink">Alt:</span> {asset.altText}
                                                </p>
                                            ) : (
                                                <p className="text-[11px] text-paper bg-accent p-1.5 border border-accent flex items-center gap-1">
                                                    <AlertTriangle className="w-3 h-3 text-accent shrink-0" />
                                                    <span className="font-medium">Missing SEO Alt-Text</span>
                                                </p>
                                            )}
                                        </div>
                                    </div>

                                    {/* Card Bottom Meta */}
                                    <div className="pt-3 mt-3 border-t border-rule flex items-center justify-between text-[11px] text-ink-faint">
                                        <span className="font-medium">{formatBytes(asset.size)}</span>
                                        <div className="flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                onClick={() => handleCopy(`${window.location.origin}/api/media/transform?id=${asset.id}&w=800`, 'Transform URL')}
                                                className="px-1.5 py-0.5 border border-rule hover:text-ink rounded transition-colors cursor-pointer text-[10px]"
                                                title="Copy resized image URL (w=800; adjust w/h/fit/q/format)"
                                            >
                                                {copiedUrl === 'Transform URL' ? 'Copied' : 'w=800'}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleCopy(asset.url, 'Asset URL')}
                                                className="p-1 hover:text-ink rounded transition-colors cursor-pointer"
                                                title="Copy direct asset URL"
                                            >
                                                {copiedUrl === 'Asset URL' ? <Check className="w-3.5 h-3.5 text-ink" /> : <Copy className="w-3.5 h-3.5" />}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setActiveAsset(asset)}
                                                className="p-1 hover:text-accent rounded transition-colors cursor-pointer"
                                                title="Edit metadata & AI SEO"
                                            >
                                                <Edit3 className="w-3.5 h-3.5" />
                                            </button>
                                            {permissions.canDeleteContent && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeleteAsset(asset.id)}
                                                    className="p-1 hover:text-accent rounded transition-colors cursor-pointer"
                                                    title="Delete asset"
                                                >
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            ) : (
                /* LIST / TABLE VIEW */
                <div className="bg-paper border border-rule overflow-hidden ">
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                            <thead>
                                <tr className="bg-paper border-b border-rule text-ink-soft font-semibold">
                                    <th className="py-3 px-4">Preview & Asset</th>
                                    <th className="py-3 px-3">Format</th>
                                    <th className="py-3 px-3">Resolution</th>
                                    <th className="py-3 px-3">Size</th>
                                    <th className="py-3 px-4">SEO Alt-Text Status</th>
                                    <th className="py-3 px-3">Folder</th>
                                    <th className="py-3 px-4 text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-rule">
                                {filteredAssets.map((asset) => {
                                    const hasAlt = asset.altText && asset.altText.trim().length > 0;
                                    return (
                                        <tr key={asset.id} className="hover:bg-wash/70 transition-colors">
                                            <td className="py-2.5 px-4">
                                                <div className="flex items-center gap-3">
                                                    <div className="w-12 h-9 bg-wash overflow-hidden shrink-0 border border-rule flex items-center justify-center">
                                                        <img
                                                            src={asset.thumbnailUrl || asset.url}
                                                            alt={asset.altText || asset.title}
                                                            className="w-full h-full object-cover"
                                                            loading="lazy"
                                                        />
                                                    </div>
                                                    <div className="min-w-0">
                                                        <div className="font-bold text-ink truncate max-w-xs">{asset.title}</div>
                                                        <div className="text-[11px] text-ink-faint font-mono truncate max-w-xs">{asset.filename}</div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="py-2.5 px-3">
                                                {getFormatBadge(asset.format)}
                                            </td>
                                            <td className="py-2.5 px-3 font-mono text-ink-soft">
                                                {asset.width && asset.height ? (
                                                    <span>{asset.width}×{asset.height} <span className="text-ink-faint">({asset.aspectRatio || 'img'})</span></span>
                                                ) : (
                                                    <span className="text-ink-faint">—</span>
                                                )}
                                            </td>
                                            <td className="py-2.5 px-3 font-medium text-ink">
                                                {formatBytes(asset.size)}
                                            </td>
                                            <td className="py-2.5 px-4">
                                                {hasAlt ? (
                                                    <div className="flex items-center gap-1.5 text-ink">
                                                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                                        <span className="truncate max-w-xs" title={asset.altText}>{asset.altText}</span>
                                                    </div>
                                                ) : (
                                                    <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-accent text-paper border border-accent text-[11px] font-semibold">
                                                        <AlertTriangle className="w-3 h-3 text-accent" />
                                                        Missing Alt-Text
                                                    </span>
                                                )}
                                            </td>
                                            <td className="py-2.5 px-3">
                                                <span className="text-[11px] font-medium text-ink-soft uppercase tracking-wider">
                                                    {asset.folder}
                                                </span>
                                            </td>
                                            <td className="py-2.5 px-4 text-right">
                                                <div className="flex items-center justify-end gap-1">
                                                    {isModalPicker && onSelectAsset && (
                                                        <button
                                                            type="button"
                                                            onClick={() => onSelectAsset(asset)}
                                                            className="px-2.5 py-1 bg-ink text-paper rounded text-xs font-semibold hover:bg-ink cursor-pointer"
                                                        >
                                                            Choose
                                                        </button>
                                                    )}
                                                    <button
                                                        type="button"
                                                        onClick={() => setActiveAsset(asset)}
                                                        className="p-1.5 text-ink-soft hover:text-accent hover:bg-wash rounded transition-colors cursor-pointer"
                                                        title="Inspect & Edit"
                                                    >
                                                        <Edit3 className="w-3.5 h-3.5" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleCopy(asset.url, 'URL')}
                                                        className="p-1.5 text-ink-soft hover:text-ink hover:bg-wash rounded transition-colors cursor-pointer"
                                                        title="Copy URL"
                                                    >
                                                        <Copy className="w-3.5 h-3.5" />
                                                    </button>
                                                    {permissions.canDeleteContent && (
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDeleteAsset(asset.id)}
                                                            className="p-1.5 text-ink-faint hover:text-accent hover:bg-accent hover:text-paper hover:text-paper rounded transition-colors cursor-pointer"
                                                            title="Delete"
                                                        >
                                                            <Trash2 className="w-3.5 h-3.5" />
                                                        </button>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* INSPECTOR & METADATA MODAL / DRAWER */}
            {activeAsset && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-ink/60 backdrop-blur-xs animate-in fade-in duration-150">
                    <div className="bg-paper border border-rule max-w-4xl w-full max-h-[92vh] flex flex-col overflow-hidden">
                        {/* Modal Header */}
                        <div className="p-4 sm:px-6 border-b border-rule flex items-center justify-between bg-paper/50">
                            <div className="flex items-center gap-3">
                                <div className="w-9 h-9 bg-paper border border-rule flex items-center justify-center text-accent">
                                    <ImageIcon className="w-4 h-4" />
                                </div>
                                <div>
                                    <h3 className="text-sm font-bold text-ink">Asset Details & Resolution Inspector</h3>
                                    <p className="text-[11px] text-ink-faint font-mono truncate max-w-md">{activeAsset.filename}</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setActiveAsset(null)}
                                className="p-1.5 text-ink-faint hover:text-ink-soft hover:bg-wash transition-colors cursor-pointer"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        {/* Modal Body: Split into Visual Preview (Left) and Inspector Editor (Right) */}
                        <div className="flex-1 overflow-y-auto grid grid-cols-1 md:grid-cols-12 divide-y md:divide-y-0 md:divide-x divide-rule">
                            {/* Left: High-Res Visual Preview */}
                            <div className="md:col-span-5 p-5 bg-paper/60 flex flex-col justify-between space-y-4">
                                <div className="space-y-3">
                                    <div className="relative border border-rule overflow-hidden bg-ink/5 aspect-4/3 flex items-center justify-center shadow-inner">
                                        <img
                                            src={activeAsset.url}
                                            alt={activeAsset.altText || activeAsset.title}
                                            className="w-full h-full object-contain"
                                        />
                                        <div className="absolute bottom-2 right-2 bg-ink/80 backdrop-blur-xs text-paper text-[10px] font-mono px-2 py-0.5 rounded">
                                            {activeAsset.width && activeAsset.height ? `${activeAsset.width} × ${activeAsset.height} px` : 'Vector/Doc'}
                                        </div>
                                    </div>

                                    {/* Quick Specs Grid */}
                                    <div className="bg-paper border border-rule p-3 space-y-2 text-xs">
                                        <div className="flex items-center justify-between text-ink-soft">
                                            <span>Dimensions:</span>
                                            <span className="font-mono font-semibold text-ink">
                                                {activeAsset.width && activeAsset.height ? `${activeAsset.width} × ${activeAsset.height} px` : 'Responsive'}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between text-ink-soft">
                                            <span>Aspect Ratio:</span>
                                            <span className="font-semibold text-ink">{activeAsset.aspectRatio || '16:9'}</span>
                                        </div>
                                        <div className="flex items-center justify-between text-ink-soft">
                                            <span>File Size:</span>
                                            <span className="font-semibold text-ink">{formatBytes(activeAsset.size)}</span>
                                        </div>
                                        <div className="flex items-center justify-between text-ink-soft">
                                            <span>MIME Type:</span>
                                            <span className="font-mono text-[11px] text-ink-soft">{activeAsset.mimeType}</span>
                                        </div>
                                        <div className="flex items-center justify-between text-ink-soft">
                                            <span>Uploaded by:</span>
                                            <span className="font-medium text-ink">{activeAsset.uploadedBy || 'Admin'}</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Direct embed links */}
                                <div className="space-y-1.5">
                                    <span className="text-[10px] uppercase font-bold text-ink-faint tracking-wider">Embed Snippets</span>
                                    <div className="grid grid-cols-2 gap-2">
                                        <button
                                            type="button"
                                            onClick={() => handleCopy(activeAsset.url, 'Direct URL')}
                                            className="p-2 bg-paper hover:bg-wash border border-rule text-xs text-ink font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                        >
                                            <Copy className="w-3.5 h-3.5 text-ink-soft" />
                                            <span>Copy URL</span>
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() =>
                                                handleCopy(
                                                    `<img src="${activeAsset.url}" alt="${editAltText || activeAsset.altText || ''}" width="${activeAsset.width || 1200}" height="${activeAsset.height || 800}" loading="lazy" />`,
                                                    'HTML <img> Tag'
                                                )
                                            }
                                            className="p-2 bg-paper hover:bg-wash border border-rule text-xs text-ink font-medium flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                                        >
                                            <FileText className="w-3.5 h-3.5 text-accent" />
                                            <span>Copy HTML</span>
                                        </button>
                                    </div>
                                </div>
                            </div>

                            {/* Right: SEO Alt-Text & WebP Optimization Studio */}
                            <div className="md:col-span-7 p-6 space-y-6">
                                {/* 1. WebP Optimization Engine Box */}
                                <div className=" border p-4 transition-all">
                                    <div className="flex items-center justify-between mb-2">
                                        <div className="flex items-center gap-2">
                                            <Zap className={`w-4 h-4 ${activeAsset.format === 'webp' ? 'text-ink' : 'text-accent'}`} />
                                            <span className="text-xs font-bold uppercase tracking-wider text-ink">
                                                Modern Format & Bandwidth (WebP)
                                            </span>
                                        </div>
                                        {activeAsset.format === 'webp' ? (
                                            <span className="text-[10px] font-bold px-2 py-0.5 bg-ink text-paper">
                                                Active WebP
                                            </span>
                                        ) : (
                                            <span className="text-[10px] font-bold px-2 py-0.5 bg-accent text-paper">
                                                Legacy {activeAsset.format.toUpperCase()}
                                            </span>
                                        )}
                                    </div>

                                    {activeAsset.format === 'webp' ? (
                                        <p className="text-xs text-ink-soft">
                                            This asset is already optimized in Google WebP format. Delivering superior lossless and lossy compression for high Core Web Vitals (LCP) performance scores.
                                        </p>
                                    ) : (
                                        <div className="space-y-3">
                                            <div className="bg-accent border border-accent p-3 text-xs text-paper space-y-1">
                                                <div className="font-semibold flex items-center gap-1.5">
                                                    <span>🚀 Estimated Bandwidth Savings: ~{activeAsset.webpSavings?.savingsPercentage || 50}%</span>
                                                </div>
                                                <p className="text-[11px] text-accent">
                                                    {activeAsset.webpSavings?.recommendationMessage ||
                                                        'Converting this asset to WebP can significantly reduce payload size without visual quality degradation.'}
                                                </p>
                                            </div>

                                            {permissions.canWriteContent ? (
                                                <button
                                                    type="button"
                                                    onClick={() => handleConvertToWebp(activeAsset)}
                                                    disabled={convertingWebp}
                                                    className="w-full flex items-center justify-center gap-2 bg-ink hover:bg-accent disabled:bg-ink text-paper text-xs font-semibold py-2 px-3 transition-colors cursor-pointer"
                                                >
                                                    {convertingWebp ? (
                                                        <>
                                                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                                            <span>Compressing and converting to WebP...</span>
                                                        </>
                                                    ) : (
                                                        <>
                                                            <Zap className="w-3.5 h-3.5" />
                                                            <span>⚡ Optimize & Convert to WebP</span>
                                                        </>
                                                    )}
                                                </button>
                                            ) : (
                                                <button
                                                    type="button"
                                                    onClick={() => setShowRoleModal(true)}
                                                    className="w-full text-center text-xs text-ink-faint bg-wash py-2 cursor-pointer"
                                                >
                                                    WebP conversion restricted for Viewer role
                                                </button>
                                            )}
                                        </div>
                                    )}
                                </div>

                                {/* 2. SEO Alt-Text & WCAG Accessibility Studio */}
                                <div className="space-y-4">
                                    <div className="flex items-center justify-between">
                                        <div className="flex items-center gap-2">
                                            <Sparkles className="w-4 h-4 text-accent" />
                                            <label className="text-xs font-bold uppercase tracking-wider text-ink">
                                                SEO Alt-Text & Google Search Optimization
                                            </label>
                                        </div>

                                        {/* Gemini AI Trigger Button */}
                                        {permissions.canUseAiOptimization ? (
                                            <button
                                                type="button"
                                                onClick={handleGenerateAiAltText}
                                                disabled={generatingAiAlt}
                                                className="flex items-center gap-1.5 bg-paper hover:bg-wash text-ink border border-rule px-2.5 py-1 text-xs font-semibold transition-all cursor-pointer "
                                            >
                                                {generatingAiAlt ? (
                                                    <>
                                                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-accent" />
                                                        <span>AI Analyzing...</span>
                                                    </>
                                                ) : (
                                                    <>
                                                        <Sparkles className="w-3.5 h-3.5 text-accent" />
                                                        <span>Generate with AI</span>
                                                    </>
                                                )}
                                            </button>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => setShowRoleModal(true)}
                                                className="text-[11px] text-ink-faint flex items-center gap-1 cursor-pointer"
                                            >
                                                <Lock className="w-3 h-3" />
                                                <span>AI restricted</span>
                                            </button>
                                        )}
                                    </div>

                                    {/* SEO Alt-Text Input with character counter */}
                                    <div>
                                        <div className="relative">
                                            <textarea
                                                rows={3}
                                                value={editAltText}
                                                onChange={(e) => setEditAltText(e.target.value)}
                                                placeholder="Describe the image contextually for screen readers and search crawlers (e.g. 'Ergonomic wireless keyboard on wooden desktop')..."
                                                className={`w-full p-3 text-xs border transition-all text-ink ${!editAltText.trim()
                                                        ? 'border-accent bg-accent focus:border-accent'
                                                        : 'border-rule bg-paper focus:border-accent'
                                                    } focus:outline-hidden focus:ring-2`}
                                            />
                                        </div>

                                        {/* Alt-Text Character indicator */}
                                        <div className="flex items-center justify-between text-[11px] mt-1.5">
                                            <div className="flex items-center gap-1.5">
                                                {editAltText.trim().length === 0 ? (
                                                    <span className="text-accent font-medium flex items-center gap-1">
                                                        <AlertTriangle className="w-3 h-3" /> Missing Alt-Text (Impacts accessibility & Google Image SEO)
                                                    </span>
                                                ) : editAltText.length < 40 ? (
                                                    <span className="text-ink-soft">A bit short (40-120 chars recommended)</span>
                                                ) : editAltText.length <= 125 ? (
                                                    <span className="text-ink font-semibold flex items-center gap-1">
                                                        <CheckCircle2 className="w-3 h-3" /> Optimal SEO length
                                                    </span>
                                                ) : (
                                                    <span className="text-accent">Consider shortening under 125 characters</span>
                                                )}
                                            </div>
                                            <span
                                                className={`font-mono font-medium ${editAltText.length > 125 ? 'text-accent' : 'text-ink-faint'
                                                    }`}
                                            >
                                                {editAltText.length} / 125 chars
                                            </span>
                                        </div>

                                        {aiNotice && (
                                            <div className="mt-2.5 p-2.5 bg-paper border border-rule text-[11px] text-ink flex items-start gap-2">
                                                <Info className="w-4 h-4 text-accent shrink-0 mt-0.5" />
                                                <span>{aiNotice}</span>
                                            </div>
                                        )}
                                    </div>

                                    {/* Title & Caption */}
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-2">
                                        <div>
                                            <label className="text-xs font-semibold text-ink block mb-1">Asset Title</label>
                                            <input
                                                type="text"
                                                value={editTitle}
                                                onChange={(e) => setEditTitle(e.target.value)}
                                                className="w-full px-3 py-1.5 text-xs bg-paper border border-rule text-ink focus:outline-hidden focus:border-accent"
                                            />
                                        </div>

                                        <div>
                                            <label className="text-xs font-semibold text-ink block mb-1">DAM Folder</label>
                                            <select
                                                value={editFolder}
                                                onChange={(e) => setEditFolder(e.target.value as typeof editFolder)}
                                                className="w-full px-3 py-1.5 text-xs bg-paper border border-rule text-ink focus:outline-hidden focus:border-accent cursor-pointer"
                                            >
                                                <option value="articles">Articles</option>
                                                <option value="products">Products</option>
                                                <option value="banners">Banners</option>
                                                <option value="general">General</option>
                                            </select>
                                        </div>
                                    </div>

                                    <div>
                                        <label className="text-xs font-semibold text-ink block mb-1">Editorial Caption</label>
                                        <input
                                            type="text"
                                            value={editCaption}
                                            onChange={(e) => setEditCaption(e.target.value)}
                                            placeholder="Optional editorial caption displayed underneath article figures..."
                                            className="w-full px-3 py-1.5 text-xs bg-paper border border-rule text-ink focus:outline-hidden focus:border-accent"
                                        />
                                    </div>

                                    {/* Tags */}
                                    <div>
                                        <label className="text-xs font-semibold text-ink block mb-1">Taxonomy & Search Tags</label>
                                        <div className="flex flex-wrap items-center gap-1.5 mb-2">
                                            {editTags.map((tag, idx) => (
                                                <span
                                                    key={idx}
                                                    className="bg-wash text-ink text-[11px] px-2 py-0.5 flex items-center gap-1 border border-rule"
                                                >
                                                    #{tag}
                                                    <button
                                                        type="button"
                                                        onClick={() => setEditTags(editTags.filter((_, i) => i !== idx))}
                                                        className="text-ink-faint hover:text-ink"
                                                    >
                                                        ×
                                                    </button>
                                                </span>
                                            ))}
                                        </div>
                                        <div className="flex items-center gap-2">
                                            <input
                                                type="text"
                                                value={newTagInput}
                                                onChange={(e) => setNewTagInput(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' && newTagInput.trim()) {
                                                        e.preventDefault();
                                                        if (!editTags.includes(newTagInput.trim().toLowerCase())) {
                                                            setEditTags([...editTags, newTagInput.trim().toLowerCase()]);
                                                        }
                                                        setNewTagInput('');
                                                    }
                                                }}
                                                placeholder="Type a tag and press Enter..."
                                                className="flex-1 px-3 py-1.5 text-xs bg-paper border border-rule text-ink focus:outline-hidden focus:border-accent"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (newTagInput.trim() && !editTags.includes(newTagInput.trim().toLowerCase())) {
                                                        setEditTags([...editTags, newTagInput.trim().toLowerCase()]);
                                                        setNewTagInput('');
                                                    }
                                                }}
                                                className="px-3 py-1.5 bg-wash hover:bg-wash text-ink text-xs font-semibold transition-colors cursor-pointer"
                                            >
                                                Add
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Modal Footer */}
                        <div className="p-4 sm:px-6 border-t border-rule bg-paper flex items-center justify-between">
                            <div className="text-xs text-ink-faint">
                                {isModalPicker && onSelectAsset ? 'Click Select to apply image to content document' : 'All changes update live across the REST API'}
                            </div>

                            <div className="flex items-center gap-2">
                                {isModalPicker && onSelectAsset && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            onSelectAsset(activeAsset);
                                            setActiveAsset(null);
                                        }}
                                        className="px-4 py-2 bg-ink hover:bg-accent text-paper text-xs font-semibold transition-colors cursor-pointer"
                                    >
                                        Select for Content
                                    </button>
                                )}

                                {permissions.canWriteContent && (
                                    <button
                                        type="button"
                                        onClick={handleSaveMetadata}
                                        disabled={savingAsset}
                                        className="px-4 py-2 bg-ink hover:bg-accent disabled:bg-ink-faint text-paper text-xs font-semibold transition-colors cursor-pointer flex items-center gap-1.5"
                                    >
                                        {savingAsset ? (
                                            <>
                                                <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                                                <span>Saving...</span>
                                            </>
                                        ) : (
                                            <>
                                                <Check className="w-3.5 h-3.5" />
                                                <span>Save Changes</span>
                                            </>
                                        )}
                                    </button>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            )}

            {/* UPLOAD / IMPORT MODAL */}
            {showUploadModal && (
                <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink/60 backdrop-blur-xs animate-in fade-in duration-150">
                    <div className="bg-paper border border-rule max-w-xl w-full overflow-hidden">
                        {/* Header */}
                        <div className="p-5 border-b border-rule flex items-center justify-between">
                            <div className="flex items-center gap-2.5">
                                <div className="w-9 h-9 bg-paper border border-rule flex items-center justify-center text-accent">
                                    <Upload className="w-4 h-4" />
                                </div>
                                <div>
                                    <h3 className="text-sm font-bold text-ink">Upload to Media DAM</h3>
                                    <p className="text-xs text-ink-soft">Supports drag & drop, direct URL import, or curated photo presets</p>
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={() => setShowUploadModal(false)}
                                className="p-1.5 text-ink-faint hover:text-ink-soft hover:bg-wash transition-colors cursor-pointer"
                            >
                                <X className="w-5 h-5" />
                            </button>
                        </div>

                        {/* Tabs */}
                        <div className="flex border-b border-rule bg-paper/50 p-1">
                            <button
                                type="button"
                                onClick={() => setUploadTab('file')}
                                className={`flex-1 py-2 text-xs font-semibold transition-all cursor-pointer ${uploadTab === 'file' ? 'bg-paper text-accent ' : 'text-ink-soft hover:text-ink'
                                    }`}
                            >
                                Upload File (Drag & Drop)
                            </button>
                            <button
                                type="button"
                                onClick={() => setUploadTab('url')}
                                className={`flex-1 py-2 text-xs font-semibold transition-all cursor-pointer ${uploadTab === 'url' ? 'bg-paper text-accent ' : 'text-ink-soft hover:text-ink'
                                    }`}
                            >
                                Import from URL
                            </button>
                            <button
                                type="button"
                                onClick={() => setUploadTab('preset')}
                                className={`flex-1 py-2 text-xs font-semibold transition-all cursor-pointer ${uploadTab === 'preset' ? 'bg-paper text-accent ' : 'text-ink-soft hover:text-ink'
                                    }`}
                            >
                                Sample Presets
                            </button>
                        </div>

                        {/* Body */}
                        <div className="p-6 space-y-4">
                            {uploadError && (
                                <div className="p-3 bg-accent border border-accent text-xs text-paper flex items-center gap-2">
                                    <AlertTriangle className="w-4 h-4 shrink-0 text-accent" />
                                    <span>{uploadError}</span>
                                </div>
                            )}

                            {/* Destination Folder */}
                            <div>
                                <label className="text-xs font-bold uppercase tracking-wider text-ink-faint block mb-1">
                                    Destination DAM Folder
                                </label>
                                <select
                                    value={importFolder}
                                    onChange={(e) => setImportFolder(e.target.value as typeof importFolder)}
                                    className="w-full px-3 py-2 text-xs bg-paper border border-rule text-ink focus:outline-hidden focus:border-accent cursor-pointer"
                                >
                                    <option value="articles">Articles (/articles)</option>
                                    <option value="products">Products (/products)</option>
                                    <option value="banners">Banners (/banners)</option>
                                    <option value="general">General Assets (/general)</option>
                                </select>
                            </div>

                            {/* Tab 1: File Drag & Drop */}
                            {uploadTab === 'file' && (
                                <div
                                    onDragOver={(e) => {
                                        e.preventDefault();
                                        setUploadDragging(true);
                                    }}
                                    onDragLeave={() => setUploadDragging(false)}
                                    onDrop={(e) => {
                                        e.preventDefault();
                                        setUploadDragging(false);
                                        const files = e.dataTransfer.files;
                                        if (files.length > 0) {
                                            handleUploadFile(files[0]);
                                        }
                                    }}
                                    onClick={() => fileInputRef.current?.click()}
                                    className={`border-2 border-dashed p-8 text-center transition-all cursor-pointer ${uploadDragging
                                            ? 'border-ink bg-paper scale-[0.99]'
                                            : 'border-rule hover:border-rule bg-paper/50 hover:bg-wash'
                                        }`}
                                >
                                    <input
                                        type="file"
                                        ref={fileInputRef}
                                        onChange={(e) => {
                                            if (e.target.files && e.target.files.length > 0) {
                                                handleUploadFile(e.target.files[0]);
                                                e.target.value = ''; // allow re-selecting the same file
                                            }
                                        }}
                                        accept="image/*,.svg,.pdf"
                                        className="hidden"
                                    />
                                    {isUploading ? (
                                        <div className="py-4">
                                            <div className="flex items-center justify-center gap-2 text-xs font-semibold text-ink mb-3">
                                                <RefreshCw className="w-4 h-4 animate-spin text-accent" />
                                                <span>Uploading {uploadFileName}… {uploadProgress}%</span>
                                            </div>
                                            <div className="max-w-xs mx-auto h-1.5 bg-wash border border-rule">
                                                <div className="h-full bg-accent transition-all" style={{ width: `${uploadProgress}%` }} />
                                            </div>
                                        </div>
                                    ) : (
                                        <>
                                            <div className="w-12 h-12 bg-paper text-accent flex items-center justify-center mx-auto mb-3">
                                                <Upload className="w-6 h-6" />
                                            </div>
                                            <h4 className="text-xs font-bold text-ink">
                                                {uploadDragging ? 'Drop file here to upload' : 'Click or Drag image file here'}
                                            </h4>
                                            <p className="text-[11px] text-ink-faint mt-1 max-w-xs mx-auto">
                                                Supports JPEG, PNG, WebP, GIF, SVG, and PDF up to 25 MB. Stored on the server and served from /uploads.
                                            </p>
                                            <button
                                                type="button"
                                                className="mt-4 px-3.5 py-1.5 bg-paper border border-rule text-ink text-xs font-semibold hover:bg-wash transition-colors pointer-events-none"
                                            >
                                                Browse Local Computer
                                            </button>
                                        </>
                                    )}
                                </div>
                            )}

                            {/* Tab 2: URL Import */}
                            {uploadTab === 'url' && (
                                <div className="space-y-3">
                                    <div>
                                        <label className="text-xs font-semibold text-ink block mb-1">Image / Asset URL</label>
                                        <input
                                            type="url"
                                            value={importUrl}
                                            onChange={(e) => setImportUrl(e.target.value)}
                                            placeholder="https://images.unsplash.com/photo-..."
                                            className="w-full px-3 py-2 text-xs bg-paper border border-rule text-ink focus:outline-hidden focus:border-accent"
                                        />
                                    </div>
                                    <div>
                                        <label className="text-xs font-semibold text-ink block mb-1">Asset Title (Optional)</label>
                                        <input
                                            type="text"
                                            value={importTitle}
                                            onChange={(e) => setImportTitle(e.target.value)}
                                            placeholder="E.g. Cloud Server Cluster"
                                            className="w-full px-3 py-2 text-xs bg-paper border border-rule text-ink focus:outline-hidden focus:border-accent"
                                        />
                                    </div>
                                    <button
                                        type="button"
                                        onClick={handleImportUrl}
                                        disabled={!importUrl.trim() || isUploading}
                                        className="w-full py-2.5 bg-ink hover:bg-accent disabled:bg-ink-faint text-paper text-xs font-semibold transition-colors cursor-pointer flex items-center justify-center gap-1.5"
                                    >
                                        {isUploading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                                        <span>Import Asset from URL</span>
                                    </button>
                                </div>
                            )}

                            {/* Tab 3: Presets */}
                            {uploadTab === 'preset' && (
                                <div className="space-y-2.5">
                                    <p className="text-xs text-ink-soft mb-2">
                                        Quickly add high-resolution curated photography to test resolution previews, WebP compression, and AI SEO Alt-Text:
                                    </p>
                                    {samplePresets.map((preset, idx) => (
                                        <div
                                            key={idx}
                                            className="p-3 bg-paper hover:bg-wash border border-rule flex items-center justify-between gap-3 transition-colors"
                                        >
                                            <div className="flex items-center gap-3">
                                                <img src={preset.url} alt={preset.name} className="w-12 h-9 object-cover " />
                                                <div>
                                                    <div className="font-bold text-xs text-ink">{preset.name}</div>
                                                    <div className="text-[11px] text-ink-faint font-mono">
                                                        {preset.width}×{preset.height} px • {formatBytes(preset.size)}
                                                    </div>
                                                </div>
                                            </div>
                                            <button
                                                type="button"
                                                onClick={() => handleImportPreset(preset)}
                                                disabled={isUploading}
                                                className="px-3 py-1.5 bg-paper hover:bg-wash text-accent border border-rule text-xs font-semibold transition-colors cursor-pointer "
                                            >
                                                + Add to DAM
                                            </button>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
};
