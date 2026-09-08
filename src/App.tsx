/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import { CollectionSchema, ContentItem } from './types';
import { INITIAL_COLLECTIONS, INITIAL_CONTENT_ITEMS } from './data/initialData';
import { Navbar, ActiveTab } from './components/Navbar';
import { ContentStudio } from './components/ContentStudio';
import { ContentEditor } from './components/ContentEditor';
import { DataStudio } from './components/DataStudio';
import { SeoHub } from './components/SeoHub';
import { ApiExplorer } from './components/ApiExplorer';
import { WebsiteSimulator } from './components/WebsiteSimulator';
import { WebhooksManager } from './components/WebhooksManager';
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

  // Fetch from server on mount
  useEffect(() => {
    async function loadData() {
      try {
        const colRes = await fetch('/api/collections');
        if (colRes.ok) {
          const colData = await colRes.json();
          if (colData.success && colData.data?.length) {
            setCollections(colData.data);
          }
        }

        const itemsRes = await fetch('/api/content/articles');
        if (itemsRes.ok) {
          const itemsData = await itemsRes.json();
          if (itemsData.success && itemsData.data?.length) {
            // Merge with initial products to have full coverage
            const serverItems = itemsData.data;
            const otherInitials = INITIAL_CONTENT_ITEMS.filter(i => i.collectionSlug !== 'articles');
            setItems([...serverItems, ...otherInitials]);
          }
        }

        const whRes = await fetch('/api/webhooks');
        if (whRes.ok) {
          const whData = await whRes.json();
          if (whData.success) {
            setWebhooksCount(whData.data?.length || 0);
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

  // Create new content item
  const handleNewItem = () => {
    const currentCollection = collections.find(c => c.slug === selectedColSlug) || collections[0];
    const initialData: Record<string, any> = {};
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
  const handleCreateCollection = async (collectionData: Partial<CollectionSchema>) => {
    try {
      const res = await fetch('/api/collections', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(collectionData)
      });
      const resData = await res.json();
      if (resData.success && resData.data) {
        setCollections(prev => [...prev, resData.data]);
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
                globalSearch={searchQuery}
              />
            )}

            {activeTab === 'schema' && (
              <DataStudio
                collections={collections}
                onUpdateCollection={handleUpdateCollection}
                onCreateCollection={handleCreateCollection}
                onDeleteCollection={handleDeleteCollection}
              />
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
