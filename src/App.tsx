/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { ApiResponse, CollectionSchema, ContentItem, ContentStatus, FieldValue, WebhookSubscription } from './types';
import { INITIAL_COLLECTIONS, INITIAL_CONTENT_ITEMS } from './data/initialData';
import { Navbar, ActiveTab } from './components/Navbar';
import { ContentStudio } from './components/ContentStudio';
import { ContentEditor } from './components/ContentEditor';
import { DataStudio } from './components/DataStudio';
import { SeoHub } from './components/SeoHub';
import { ApiExplorer } from './components/ApiExplorer';
import { WebsiteSimulator } from './components/WebsiteSimulator';
import { WebhooksManager } from './components/WebhooksManager';
import { MediaLibrary } from './components/MediaLibrary';
import { TemplateLibrary } from './components/TemplateLibrary';
import { RoleBanner } from './components/RoleBanner';
import { RoleModal } from './components/RoleModal';

export default function App() {
  const [collections, setCollections] = useState<CollectionSchema[]>(INITIAL_COLLECTIONS);
  const [items, setItems] = useState<ContentItem[]>(INITIAL_CONTENT_ITEMS);
  const [selectedColSlug, setSelectedColSlug] = useState<string>('articles');
  const [activeTab, setActiveTab] = useState<ActiveTab>('content');
  const [editingItem, setEditingItem] = useState<ContentItem | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [webhooksCount, setWebhooksCount] = useState<number>(0);
  const [mediaCount, setMediaCount] = useState<number>(6);

  // Fetch from server on mount
  useEffect(() => {
    async function loadData() {
      try {
        const colRes = await fetch('/api/collections');
        if (colRes.ok) {
          const colData: ApiResponse<CollectionSchema[]> = await colRes.json();
          if (colData.success && colData.data?.length) {
            setCollections(colData.data);
          }
        }

        const itemsRes = await fetch('/api/content/articles');
        if (itemsRes.ok) {
          const itemsData: ApiResponse<ContentItem[]> = await itemsRes.json();
          if (itemsData.success && itemsData.data?.length) {
            // Merge with initial products to have full coverage
            const serverItems = itemsData.data;
            const otherInitials = INITIAL_CONTENT_ITEMS.filter(i => i.collectionSlug !== 'articles');
            setItems([...serverItems, ...otherInitials]);
          }
        }

        const whRes = await fetch('/api/webhooks');
        if (whRes.ok) {
          const whData: ApiResponse<WebhookSubscription[]> = await whRes.json();
          if (whData.success) {
            setWebhooksCount(whData.data?.length || 0);
          }
        }

        const mediaRes = await fetch('/api/media');
        if (mediaRes.ok) {
          const mediaData: ApiResponse<ContentItem[]> = await mediaRes.json();
          if (mediaData.success && Array.isArray(mediaData.data)) {
            setMediaCount(mediaData.data.length);
          }
        }
      } catch (err) {
        console.warn('Using client initial state cache:', err);
      }
    }
    loadData();
  }, []);

  // Save content item
  const handleSaveItem = async (itemToSave: ContentItem) => {
    const isExisting = items.some(i => i.id === itemToSave.id);

    try {
      if (isExisting) {
        await fetch(`/api/content/${itemToSave.collectionSlug}/${itemToSave.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(itemToSave)
        });
      } else {
        await fetch(`/api/content/${itemToSave.collectionSlug}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(itemToSave)
        });
      }
    } catch (e) {
      console.warn('Saved in client state:', e);
    }

    setItems(prev => {
      if (isExisting) {
        return prev.map(i => i.id === itemToSave.id ? itemToSave : i);
      }
      return [itemToSave, ...prev];
    });

    setEditingItem(null);
  };

  // Delete content item
  const handleDeleteItem = async (id: string) => {
    const target = items.find(i => i.id === id);
    if (target) {
      try {
        await fetch(`/api/content/${target.collectionSlug}/${id}`, { method: 'DELETE' });
      } catch (e) {
        console.warn(e);
      }
    }
    setItems(prev => prev.filter(i => i.id !== id));
    if (editingItem?.id === id) {
      setEditingItem(null);
    }
  };

  // Batch status update across items
  const handleBatchStatusUpdate = async (ids: string[], newStatus: ContentStatus) => {
    try {
      const res = await fetch('/api/content-batch/status', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids, status: newStatus })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to update items');
      }

      const now = new Date().toISOString();
      setItems(prev => prev.map(item => {
        if (ids.includes(item.id)) {
          const isNowPublished = newStatus === 'published' && item.status !== 'published';
          return {
            ...item,
            status: newStatus,
            updatedAt: now,
            publishedAt: isNowPublished ? now : item.publishedAt
          };
        }
        return item;
      }));

      return { success: true, count: data.updatedCount || ids.length, message: data.message };
    } catch (err) {
      console.warn('Batch status update fallback:', err);
      const now = new Date().toISOString();
      setItems(prev => prev.map(item => {
        if (ids.includes(item.id)) {
          const isNowPublished = newStatus === 'published' && item.status !== 'published';
          return {
            ...item,
            status: newStatus,
            updatedAt: now,
            publishedAt: isNowPublished ? now : item.publishedAt
          };
        }
        return item;
      }));
      return { success: true, count: ids.length, message: `Updated ${ids.length} items to ${newStatus}` };
    }
  };

  // Batch delete content items
  const handleBatchDelete = async (ids: string[]) => {
    try {
      const res = await fetch('/api/content-batch/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids })
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Failed to delete items');
      }

      setItems(prev => prev.filter(item => !ids.includes(item.id)));
      if (editingItem && ids.includes(editingItem.id)) {
        setEditingItem(null);
      }

      return { success: true, count: data.deletedCount || ids.length, message: data.message };
    } catch (err) {
      console.warn('Batch delete fallback:', err);
      setItems(prev => prev.filter(item => !ids.includes(item.id)));
      if (editingItem && ids.includes(editingItem.id)) {
        setEditingItem(null);
      }
      return { success: true, count: ids.length, message: `Deleted ${ids.length} items` };
    }
  };

  // Create new content item
  const handleNewItem = () => {
    const currentCollection = collections.find(c => c.slug === selectedColSlug) || collections[0];
    const initialData: Record<string, FieldValue> = {};
    currentCollection.fields.forEach(f => {
      if (f.defaultValue !== undefined) {
        initialData[f.key] = f.defaultValue;
      }
    });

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
      const res = await fetch('/api/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(collectionData)
      });
      const resData = await res.json();
      if (resData.success && resData.data) {
        setCollections(prev => [...prev, resData.data]);
        if (Array.isArray(collectionData.seedItems) && collectionData.seedItems.length > 0) {
          setItems(prev => [...collectionData.seedItems!, ...prev]);
        }
        setSelectedColSlug(resData.data.slug);
        return;
      }
    } catch (e) {
      console.warn(e);
    }

    const newCol: CollectionSchema = {
      id: `col_${Date.now()}`,
      name: collectionData.name || 'New Collection',
      slug: collectionData.slug || `col-${Date.now()}`,
      description: collectionData.description || '',
      icon: 'Database',
      fields: collectionData.fields || [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };
    setCollections(prev => [...prev, newCol]);
    if (Array.isArray(collectionData.seedItems) && collectionData.seedItems.length > 0) {
      setItems(prev => [...collectionData.seedItems!, ...prev]);
    }
    setSelectedColSlug(newCol.slug);
  };

  // Update collection
  const handleUpdateCollection = async (updated: CollectionSchema) => {
    try {
      await fetch(`/api/collections/${updated.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updated)
      });
    } catch (e) {
      console.warn(e);
    }
    setCollections(prev => prev.map(c => c.id === updated.id ? updated : c));
  };

  // Delete collection
  const handleDeleteCollection = async (id: string) => {
    try {
      await fetch(`/api/collections/${id}`, { method: 'DELETE' });
    } catch (e) {
      console.warn(e);
    }
    setCollections(prev => prev.filter(c => c.id !== id));
    if (collections.length > 1) {
      const remaining = collections.filter(c => c.id !== id);
      setSelectedColSlug(remaining[0].slug);
    }
  };

  const activeCollection = collections.find(c => c.slug === selectedColSlug) || collections[0];

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900 font-sans antialiased selection:bg-indigo-500 selection:text-white">
      {/* Top Navbar */}
      <Navbar
        activeTab={activeTab}
        setActiveTab={(tab) => {
          setActiveTab(tab);
          setEditingItem(null);
        }}
        onNewContent={handleNewItem}
        onNewCollection={() => setActiveTab('schema')}
        searchQuery={searchQuery}
        setSearchQuery={setSearchQuery}
        collectionsCount={collections.length}
        itemsCount={items.length}
        webhooksCount={webhooksCount}
        mediaCount={mediaCount}
      />

      {/* Role Notice Banner (for non-admin roles) */}
      <RoleBanner />

      {/* RBAC Modal */}
      <RoleModal />

      {/* Primary Views */}
      <main>
        {editingItem ? (
          <ContentEditor
            item={editingItem}
            collection={collections.find(c => c.slug === editingItem.collectionSlug) || activeCollection}
            onSave={handleSaveItem}
            onDelete={handleDeleteItem}
            onClose={() => setEditingItem(null)}
          />
        ) : (
          <>
            {activeTab === 'content' && (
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
                globalSearch={searchQuery}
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
              <WebhooksManager collections={collections} />
            )}

            {activeTab === 'preview' && (
              <WebsiteSimulator items={items} />
            )}
          </>
        )}
      </main>
    </div>
  );
}
