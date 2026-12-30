/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, Suspense, lazy } from 'react';
import { AlertTriangle } from 'lucide-react';
import { ApiResponse, CollectionSchema, ContentItem, ContentStatus, FieldValue, WebhookSubscription } from './types';
import { Sidebar, ActiveTab } from './components/Navbar';
import './components/studio.css';
import { ContentStudio } from './components/ContentStudio';
// Every studio screen except the content list loads on first visit: the
// bundle used to ship all eleven tabs (editor, media, SEO, simulator…)
// to every visitor, including the landing page.
const ContentEditor = lazy(() => import('./components/ContentEditor').then(m => ({ default: m.ContentEditor })));
const DataStudio = lazy(() => import('./components/DataStudio').then(m => ({ default: m.DataStudio })));
const SeoHub = lazy(() => import('./components/SeoHub').then(m => ({ default: m.SeoHub })));
const ApiExplorer = lazy(() => import('./components/ApiExplorer').then(m => ({ default: m.ApiExplorer })));
const WebsiteSimulator = lazy(() => import('./components/WebsiteSimulator').then(m => ({ default: m.WebsiteSimulator })));
const WebhooksManager = lazy(() => import('./components/WebhooksManager').then(m => ({ default: m.WebhooksManager })));
const PluginHooks = lazy(() => import('./components/PluginHooks').then(m => ({ default: m.PluginHooks })));
const UsersManager = lazy(() => import('./components/UsersManager').then(m => ({ default: m.UsersManager })));
const MediaLibrary = lazy(() => import('./components/MediaLibrary').then(m => ({ default: m.MediaLibrary })));
const TemplateLibrary = lazy(() => import('./components/TemplateLibrary').then(m => ({ default: m.TemplateLibrary })));
import { RoleModal } from './components/RoleModal';
import { PublicHeader } from './components/PublicHeader';
import { PublicPageSkeleton } from './components/PublicPageSkeleton';
const LandingPage = lazy(() => import('./components/LandingPage').then(m => ({ default: m.LandingPage })));
const DocsPage = lazy(() => import('./components/DocsPage'));
const OAuthConsent = lazy(() => import('./components/OAuthConsent'));
import { ForgotPasswordPage, LoginPage, OAuthCallbackPage, RegisterPage, ResetPasswordPage, VerifyEmailPage } from './components/AuthPages';
import { NotFoundPage } from './components/NotFoundPage';
import { useAuth } from './context/AuthContext';
const AiSettings = lazy(() => import('./components/AiSettings').then(m => ({ default: m.AiSettings })));
const TrashView = lazy(() => import('./components/TrashView').then(m => ({ default: m.TrashView })));
const FormInbox = lazy(() => import('./components/FormInbox').then(m => ({ default: m.FormInbox })));
const CommentsManager = lazy(() => import('./components/CommentsManager').then(m => ({ default: m.CommentsManager })));
const ContentCalendar = lazy(() => import('./components/ContentCalendar').then(m => ({ default: m.ContentCalendar })));
const Analytics = lazy(() => import('./components/Analytics').then(m => ({ default: m.Analytics })));
const AuditLog = lazy(() => import('./components/AuditLog').then(m => ({ default: m.AuditLog })));
import { readJsonResponse, readFailure } from './utils/apiResponse';
import { findOrderField, formatOrder, orderValue } from './utils/orderField';

/**
 * Router map:
 * / -> Landing page (always public)
 * /docs/:slug? -> Public documentation
 * /login -> Login page
 * /register -> Registration page
 * /forgot-password -> Ask for a single-use reset link
 * /reset-password?token=... -> Spend that link to set a new password
 * /oauth/callback#code=... -> Exchange the OAuth handoff code for a session
 * /studio -> CMS studio (requires sign-in; redirects to /login)
 * anything else -> 404 page (legacy paths are resolved in AuthContext/routes.ts)
 */
export default function App() {
  const { isAuthenticated, authScreen } = useAuth();

  // Signed-in users can also visit the landing page / auth pages directly.
  if (authScreen === 'studio') {
    if (!isAuthenticated) {
      return <LoginPage />;
    }
    return <StudioApp />;
  }

  if (authScreen === 'login') {
    return <LoginPage />;
  }

  if (authScreen === 'register') {
    return <RegisterPage />;
  }

  if (authScreen === 'forgot') {
    return <ForgotPasswordPage />;
  }

  if (authScreen === 'reset') {
    return <ResetPasswordPage />;
  }

  if (authScreen === 'verify') {
    return <VerifyEmailPage />;
  }

  if (authScreen === 'oauth') {
    return <OAuthCallbackPage />;
  }

  if (authScreen === 'authorize') {
    return <Suspense fallback={null}><OAuthConsent /></Suspense>;
  }

  if (authScreen === 'not-found') {
    return <NotFoundPage />;
  }

  const docs = authScreen === 'docs';
  return (
    <div className={docs ? 'public-site' : 'public-site public-landing'}>
      <PublicHeader docs={docs} />
      <Suspense key={authScreen} fallback={<PublicPageSkeleton docs={docs} />}>
        {docs ? <DocsPage /> : <LandingPage />}
      </Suspense>
    </div>
  );
} function StudioApp() {
  const { authFetch } = useAuth();
  // Nothing is invented client-side: collections and items are whatever the API
  // reports. An empty deployment therefore reads as empty rather than showing
  // bundled demo rows that do not exist on the server.
  const [collections, setCollections] = useState<CollectionSchema[]>([]);
  const [items, setItems] = useState<ContentItem[]>([]);
  const [loadingContent, setLoadingContent] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  // A failed write says so here. Local state only ever changes after the
  // server confirms — the studio used to apply the change locally and
  // report success whatever the API answered, so a 403 looked saved
  // until the next reload.
  const [actionError, setActionError] = useState<string | null>(null);

  // apiOrThrow reads the envelope and throws the server's own error
  // message when the call did not succeed.
  const apiOrThrow = async (res: Response) => {
    const data = await readJsonResponse<any>(res);
    if (!res.ok || !data.success) {
      throw new Error(data.error || `Request failed (HTTP ${res.status})`);
    }
    return data;
  };
  const reportActionError = (what: string, err: unknown) => {
    setActionError(`${what} failed: ${readFailure(err)}`);
  };

  // Refs keep the loaders on the newest token and schema list: `authFetch`
  // closes over the session token, so a function captured at mount would keep
  // sending a stale one after a re-login or a role switch.
  const authFetchRef = React.useRef(authFetch);
  const collectionsRef = React.useRef<CollectionSchema[]>([]);
  useEffect(() => {
    authFetchRef.current = authFetch;
  }, [authFetch]);
  useEffect(() => {
    collectionsRef.current = collections;
  }, [collections]);

  /**
   * Load the items of every collection from the server.
   *
   * GET /content/:collection is the single source of truth, so the sidebar
   * counts, the SEO hub and the site simulator all describe real content: a
   * collection that holds nothing on the server reads as 0 here, and one that
   * holds items reads with the real number.
   */
  const refreshItems = async (schemas?: CollectionSchema[]) => {
    const cols = schemas ?? collectionsRef.current;
    if (cols.length === 0) {
      setItems([]);
      return;
    }
    // One request for the whole workspace; fetching per collection was
    // an N+1 that grew with every content type.
    try {
      const res = await authFetchRef.current('/api/content');
      const data = await apiOrThrow(res);
      setItems(Array.isArray(data.data) ? data.data as ContentItem[] : []);
    } catch (e) {
      setItems([]);
      setLoadError(`Could not load content items. What is shown is not the server's state.`);
    }
  };

  const [selectedColSlug, setSelectedColSlug] = useState<string>('');
  const [activeTab, setActiveTab] = useState<ActiveTab>('content');
  const [editingItem, setEditingItem] = useState<ContentItem | null>(null);
  const [focusSearch, setFocusSearch] = useState(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [webhooksCount, setWebhooksCount] = useState<number>(0);
  const [mediaCount, setMediaCount] = useState<number>(0);
  const [trashItems, setTrashItems] = useState<ContentItem[]>([]);

  // Trash: server list is source of truth; local seed items have no trash state.
  const refreshTrash = React.useCallback(async () => {
    try {
      const res = await authFetch('/api/trash');
      const data = await apiOrThrow(res);
      setTrashItems(data.data || []);
    } catch (e) {
      // A Viewer has no trash access; that is a permission, not an error
      // worth a banner. Anything else is reported, not hidden as "empty".
      if (!String(readFailure(e)).includes('privileges')) {
        reportActionError('Loading trash', e);
      }
    }
  }, [authFetch]);

  useEffect(() => { refreshTrash(); }, [refreshTrash]);  // Fetch from server on mount
  useEffect(() => {
    async function loadData() {
      let schemas: CollectionSchema[] = [];

      try {
        const colRes = await authFetchRef.current('/api/collections');
        const colData = await apiOrThrow(colRes);
        schemas = Array.isArray(colData.data) ? colData.data : [];
        setCollections(schemas);
        setLoadError(schemas.length === 0
          ? 'The API reported no collections, so there is no content to show yet.'
          : null);
      } catch (err) {
        setLoadError(`Could not load collections: ${readFailure(err)}`);
      }

      await refreshItems(schemas);
      setLoadingContent(false);

      try {
        const whRes = await authFetchRef.current('/api/webhooks');
        if (whRes.ok) {
          const whData: ApiResponse<WebhookSubscription[]> = await whRes.json();
          if (whData.success) {
            setWebhooksCount(whData.data?.length || 0);
          }
        }

        const mediaRes = await authFetchRef.current('/api/media');
        if (mediaRes.ok) {
          const mediaData: ApiResponse<ContentItem[]> = await mediaRes.json();
          if (mediaData.success && Array.isArray(mediaData.data)) {
            setMediaCount(mediaData.data.length);
          }
        }
      } catch (err) {
        console.warn('Usage counters failed to load:', err);
      }
    }
    loadData();
  }, []);

  // Save content item
  const handleSaveItem = async (itemToSave: ContentItem) => {
    const isExisting = items.some(i => i.id === itemToSave.id);
    try {
      const res = isExisting
        ? await authFetch(`/api/content/${itemToSave.collectionSlug}/${itemToSave.id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(itemToSave)
          })
        : await authFetch(`/api/content/${itemToSave.collectionSlug}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(itemToSave)
          });
      await apiOrThrow(res);
    } catch (err) {
      // Stay in the editor with the work intact; closing it would read as
      // "saved" for a change the server refused.
      reportActionError('Saving', err);
      return;
    }
    setActionError(null);
    setEditingItem(null);
    refreshItems();
  };

  // Delete content item (soft delete — lands in trash, recoverable)
  const handleDeleteItem = async (id: string) => {
    const target = items.find(i => i.id === id);
    if (!target) return;
    try {
      await apiOrThrow(await authFetch(`/api/content/${target.collectionSlug}/${id}`, { method: 'DELETE' }));
    } catch (err) {
      reportActionError('Deleting', err);
      return;
    }
    setActionError(null);
    setItems(prev => prev.filter(i => i.id !== id));
    if (editingItem?.id === id) {
      setEditingItem(null);
    }
    refreshTrash();
    refreshItems();
  };

  // Drag-reorder: renumber the collection's order field to match the new
  // list order (01, 02, …) and persist only the items whose number changed.
  const handleReorderItems = async (ordered: ContentItem[]) => {
    if (ordered.length === 0) return;
    const collection = collections.find(c => c.slug === ordered[0].collectionSlug);
    const orderField = findOrderField(collection);
    if (!orderField) return;
    const renumbered = ordered.map((item, i) => ({
      ...item,
      data: { ...item.data, [orderField.key]: formatOrder(orderField, i + 1, ordered.length) }
    }));
    const changed = renumbered.filter((item, i) =>
      String(item.data[orderField.key]) !== String(ordered[i].data?.[orderField.key] ?? ''));
    if (changed.length === 0) return;
    // Optimistic: the list the editor just arranged is what they see while
    // the saves land; a refusal reloads the server's order and says so.
    setItems(prev => prev.map(item => renumbered.find(r => r.id === item.id) ?? item));
    try {
      for (const item of changed) {
        const res = await authFetch(`/api/content/${item.collectionSlug}/${item.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(item)
        });
        await apiOrThrow(res);
      }
      setActionError(null);
    } catch (err) {
      reportActionError('Reordering', err);
      refreshItems();
    }
  };

  // Batch status update across items
  const handleBatchStatusUpdate = async (ids: string[], newStatus: ContentStatus) => {
    try {
      const res = await authFetch('/api/content-batch/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, status: newStatus })
      });
      const data = await apiOrThrow(res);
      refreshItems();
      return { success: true, count: data.updatedCount ?? ids.length, message: data.message };
    } catch (err) {
      return { success: false, count: 0, message: readFailure(err) };
    }
  };

  // Batch delete content items (soft delete — lands in trash, recoverable)
  const handleBatchDelete = async (ids: string[]) => {
    try {
      const res = await authFetch('/api/content-batch/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids })
      });
      const data = await apiOrThrow(res);
      if (editingItem && ids.includes(editingItem.id)) {
        setEditingItem(null);
      }
      refreshTrash();
      refreshItems();
      return { success: true, count: data.deletedCount ?? ids.length, message: data.message };
    } catch (err) {
      return { success: false, count: 0, message: readFailure(err) };
    }
  };

  // Restore an item from trash back into the active list
  const handleRestoreFromTrash = async (item: ContentItem) => {
    try {
      await apiOrThrow(await authFetch(`/api/trash/${item.id}/restore`, { method: 'POST' }));
    } catch (err) {
      reportActionError('Restoring', err);
      return;
    }
    setActionError(null);
    refreshTrash();
    refreshItems();
  };

  // Permanently delete one trashed item
  const handlePurgeTrashedItem = async (id: string) => {
    try {
      await apiOrThrow(await authFetch(`/api/trash/${id}`, { method: 'DELETE' }));
    } catch (err) {
      reportActionError('Permanently deleting', err);
      return;
    }
    setActionError(null);
    refreshTrash();
  };

  // Empty the entire trash (Admin only)
  const handleEmptyTrash = async () => {
    try {
      await apiOrThrow(await authFetch('/api/trash/empty', { method: 'POST' }));
    } catch (err) {
      reportActionError('Emptying trash', err);
      return;
    }
    setActionError(null);
    refreshTrash();
  };

  // Create new content item
  const handleNewItem = () => {
    const currentCollection = collections.find(c => c.slug === selectedColSlug) || collections[0];
    if (!currentCollection) return;
    const initialData: Record<string, FieldValue> = {};
    currentCollection.fields.forEach(f => {
      if (f.defaultValue !== undefined) {
        initialData[f.key] = f.defaultValue;
      }
    });
    // Display order continues from the last item instead of starting blank.
    const orderField = findOrderField(currentCollection);
    if (orderField) {
      const siblings = items.filter(i => i.collectionSlug === currentCollection.slug);
      const highest = siblings.reduce(
        (max, i) => Math.max(max, orderValue(i.data?.[orderField.key]) === Number.MAX_SAFE_INTEGER
          ? 0 : orderValue(i.data?.[orderField.key])), 0);
      initialData[orderField.key] = formatOrder(orderField, highest + 1, siblings.length + 1);
    }

    const newItem: ContentItem = {
      id: `item_${Date.now()}`,
      collectionSlug: currentCollection.slug,
      status: 'draft',
      slug: `new-${currentCollection.slug}-item`,
      data: initialData,
      seo: {
        metaTitle: '',
        metaDescription: '',
        focusKeyword: '',
        robots: 'index, follow',
        schemaType: currentCollection.slug === 'products' ? 'Product' : 'Article'
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    setEditingItem(newItem);
  };

  // Create collection
  const handleCreateCollection = async (collectionData: Partial<CollectionSchema> & { seedItems?: ContentItem[] }) => {
    try {
      const res = await authFetch('/api/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(collectionData)
      });
      const resData = await apiOrThrow(res);
      const next = [...collectionsRef.current, resData.data];
      setCollections(next);
      // The server creates the collection's seedItems, so read the items back
      // instead of trusting the shapes the client sent.
      await refreshItems(next);
      setSelectedColSlug(resData.data.slug);
      setActionError(null);
    } catch (err) {
      // No ghost collection: a slug the server refused (duplicate, role,
      // offline) must not appear in the studio as if it existed.
      reportActionError('Creating collection', err);
    }
  };

  // Update collection
  const handleUpdateCollection = async (updated: CollectionSchema) => {
    try {
      const res = await authFetch(`/api/collections/${updated.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated)
      });
      const data = await apiOrThrow(res);
      setCollections(prev => prev.map(c => c.id === updated.id ? (data.data || updated) : c));
      setActionError(null);
    } catch (err) {
      reportActionError('Updating collection', err);
    }
  };

  // Delete collection
  const handleDeleteCollection = async (id: string) => {
    try {
      await apiOrThrow(await authFetch(`/api/collections/${id}`, { method: 'DELETE' }));
    } catch (err) {
      reportActionError('Deleting collection', err);
      return;
    }
    setActionError(null);
    const remaining = collectionsRef.current.filter(c => c.id !== id);
    setCollections(remaining);
    // Deleting a collection can take its items with it, so let the server say
    // what is left instead of guessing here.
    await refreshItems(remaining);
    setSelectedColSlug(remaining.length > 0 ? remaining[0].slug : '');
  };
  const activeCollection = collections.find(c => c.slug === selectedColSlug) || collections[0];
  // The editor draws its fields from a schema, so hold it back until one exists
  // (fresh deployment, or the collection was deleted while editing).
  const editingCollection = editingItem
    ? collections.find(c => c.slug === editingItem.collectionSlug) || activeCollection
    : undefined;

  return (<div className="studio-shell min-h-screen bg-paper text-ink font-sans antialiased">
    {/* Sidebar navigation; content takes the full remaining width */}
    <Sidebar
      activeTab={activeTab}
      setActiveTab={(tab) => {
        setActiveTab(tab);
        setEditingItem(null);
      }}
      onNewContent={handleNewItem}
      showingLibrary={activeTab === 'content' && !editingItem}
      onSearch={() => {
        setEditingItem(null);
        setActiveTab('content');
        setFocusSearch(true);
      }}
      collectionsCount={collections.length}
      itemsCount={items.length}
      webhooksCount={webhooksCount}
      mediaCount={mediaCount}
      trashCount={trashItems.length}
    />

    <div className="lg:pl-60">
    {/* An unreachable API must not look like content that simply is not there */}
    {(actionError || loadError) && (
      <div className="border-b border-ink bg-paper px-4 sm:px-6 lg:px-8 py-2.5">
        <div className="flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
          <p className="font-mono text-[10px] uppercase tracking-[0.2em] text-ink-soft">{actionError || loadError}</p>
          {actionError && (
            <button type="button" onClick={() => setActionError(null)} className="ml-auto font-mono text-[10px] uppercase tracking-[0.2em] text-accent cursor-pointer">
              Dismiss
            </button>
          )}
        </div>
      </div>
    )}

    {/* RBAC Modal */}
    <RoleModal />

    {/* Primary Views */}
    <main>
      <Suspense fallback={<StudioSkeleton />}>
      {editingItem && editingCollection ? (
        <ContentEditor
          item={editingItem}
          isNew={!items.some(i => i.id === editingItem.id)}
          collection={editingCollection}
          onSave={handleSaveItem}
          onDelete={handleDeleteItem}
          onClose={() => setEditingItem(null)}
          // A failed AI generation is a configuration problem more often than a
          // content problem, so the editor can send the operator straight to the
          // screen that fixes it. Drafts autosave, and nothing generated has been
          // applied yet, so leaving the editor here loses no work.
          onOpenAiSettings={() => {
            setEditingItem(null);
            setActiveTab('settings');
          }}
        />
      ) : (
        <>
          {activeTab === 'content' && (loadingContent ? <StudioSkeleton /> :
            <ContentStudio
              collections={collections}
              items={items}
              selectedCollectionSlug={selectedColSlug}
              setSelectedCollectionSlug={setSelectedColSlug}
              onEditItem={(item) => setEditingItem(item)}
              onNewItem={handleNewItem}
              onDeleteItem={handleDeleteItem}
              onBatchStatusUpdate={handleBatchStatusUpdate}
              onBatchDelete={handleBatchDelete}
              onReorderItems={handleReorderItems}
              globalSearch={searchQuery}
              setGlobalSearch={setSearchQuery}
              focusSearch={focusSearch}
              onSearchFocused={() => setFocusSearch(false)}
              onOpenSchema={() => setActiveTab('schema')}
            />
          )}

          {activeTab === 'schema' && (
            <DataStudio
              collections={collections}
              onUpdateCollection={handleUpdateCollection}
              onCreateCollection={handleCreateCollection}
              onDeleteCollection={handleDeleteCollection}
              onOpenTemplateLibrary={() => setActiveTab('templates')}
            />
          )}

          {activeTab === 'templates' && (
            <TemplateLibrary
              collections={collections}
              onCreateCollection={handleCreateCollection}
              onNavigateTab={(tab, slug) => {
                if (slug) {
                  setSelectedColSlug(slug);
                }
                setActiveTab(tab);
              }}
            />
          )}

          {activeTab === 'media' && (
            <MediaLibrary />
          )}

          {activeTab === 'trash' && (
            <TrashView
              trashItems={trashItems}
              collections={collections}
              onRestore={handleRestoreFromTrash}
              onPurge={handlePurgeTrashedItem}
              onEmptyTrash={handleEmptyTrash}
              onRefresh={refreshTrash}
            />
          )}

          {activeTab === 'inbox' && (
            <FormInbox />
          )}

          {activeTab === 'comments' && (
            <CommentsManager />
          )}

          {activeTab === 'calendar' && (
            <ContentCalendar
              items={items}
              onSelectItem={(item) => setEditingItem(item)}
              onRescheduled={() => void refreshItems()}
            />
          )}

          {activeTab === 'analytics' && (
            <Analytics />
          )}
          {activeTab === 'audit' && (
            <AuditLog />
          )}

          {activeTab === 'seo' && (
            <SeoHub
              items={items}
              onSelectItem={(item) => {
                setEditingItem(item);
              }}
            />
          )}

          {activeTab === 'api' && (
            <ApiExplorer collections={collections} />
          )}

          {activeTab === 'webhooks' && (
            <>
              <WebhooksManager collections={collections} />
              <div className="w-full px-4 sm:px-6 lg:px-8 pb-6"><PluginHooks /></div>
            </>
          )}

          {activeTab === 'preview' && (
            <WebsiteSimulator items={items} />
          )}

          {activeTab === 'users' && (
            <UsersManager />
          )}

          {activeTab === 'settings' && (
            <AiSettings />
          )}
        </>
      )}
      </Suspense>
    </main>
    </div>
  </div>
  );
}

function StudioSkeleton() {
  return (
    <div className="studio-library studio-skeleton motion-safe:animate-pulse" role="status" aria-label="Loading Studio">
      <div className="h-10 w-56 max-w-full" />
      <div className="h-32" />
      <div className="h-80" />
    </div>
  );
}
