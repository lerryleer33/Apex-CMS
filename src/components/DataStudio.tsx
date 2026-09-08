import React, { useState } from 'react';
import {
  Database,
  Plus,
  Trash2,
  Settings,
  Layers,
  FileText,
  Tag,
  Hash,
  ToggleLeft,
  Calendar,
  Image as ImageIcon,
  Link,
  Code,
  Check,
  AlertCircle,
  Lock,
  ShieldAlert
} from 'lucide-react';
import { CollectionSchema, FieldDefinition, FieldType } from '../types';
import { useAuth } from '../context/AuthContext';

interface DataStudioProps {
  collections: CollectionSchema[];
  onUpdateCollection: (collection: CollectionSchema) => Promise<void>;
  onCreateCollection: (collectionData: Partial<CollectionSchema>) => Promise<void>;
  onDeleteCollection: (id: string) => Promise<void>;
}

export const DataStudio: React.FC<DataStudioProps> = ({
  collections,
  onUpdateCollection,
  onCreateCollection,
  onDeleteCollection
}) => {
  const { role, permissions, setShowRoleModal } = useAuth();
  const [selectedColId, setSelectedColId] = useState<string>(collections[0]?.id || '');
  const [showNewColModal, setShowNewColModal] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [newColSlug, setNewColSlug] = useState('');
  const [newColDesc, setNewColDesc] = useState('');

  // Add field form state
  const [showAddField, setShowAddField] = useState(false);
  const [fieldName, setFieldName] = useState('');
  const [fieldKey, setFieldKey] = useState('');
  const [fieldType, setFieldType] = useState<FieldType>('text');
  const [fieldRequired, setFieldRequired] = useState(false);
  const [fieldHelp, setFieldHelp] = useState('');

  const activeCollection = collections.find(c => c.id === selectedColId) || collections[0];

  const handleCreateCollection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newColName) return;
    const slug = newColSlug || newColName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
    await onCreateCollection({
      name: newColName,
      slug,
      description: newColDesc,
      icon: 'Database',
      fields: [
        { id: `f_${Date.now()}_1`, name: 'Title', key: 'title', type: 'text', required: true, isTitleField: true },
        { id: `f_${Date.now()}_2`, name: 'Slug', key: 'slug', type: 'slug', required: true }
      ]
    });
    setNewColName('');
    setNewColSlug('');
    setNewColDesc('');
    setShowNewColModal(false);
  };

  const handleAddField = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!fieldName || !activeCollection) return;

    const key = fieldKey || fieldName.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/(^_|_$)+/g, '');
    const newField: FieldDefinition = {
      id: `f_${Date.now()}`,
      name: fieldName,
      key,
      type: fieldType,
      required: fieldRequired,
      helpText: fieldHelp
    };

    const updated: CollectionSchema = {
      ...activeCollection,
      fields: [...activeCollection.fields, newField],
      updatedAt: new Date().toISOString()
    };

    await onUpdateCollection(updated);
    setFieldName('');
    setFieldKey('');
    setFieldHelp('');
    setShowAddField(false);
  };

  const handleDeleteField = async (fieldId: string) => {
    if (!activeCollection) return;
    const updated: CollectionSchema = {
      ...activeCollection,
      fields: activeCollection.fields.filter(f => f.id !== fieldId),
      updatedAt: new Date().toISOString()
    };
    await onUpdateCollection(updated);
  };

  const getFieldTypeBadge = (type: FieldType) => {
    const map: Record<FieldType, { label: string; color: string }> = {
      text: { label: 'String', color: 'bg-blue-50 text-blue-700 border-blue-200' },
      textarea: { label: 'Long Text', color: 'bg-slate-100 text-slate-700 border-slate-200' },
      markdown: { label: 'Markdown', color: 'bg-indigo-50 text-indigo-700 border-indigo-200' },
      number: { label: 'Number', color: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
      boolean: { label: 'Boolean', color: 'bg-purple-50 text-purple-700 border-purple-200' },
      date: { label: 'DateTime', color: 'bg-amber-50 text-amber-700 border-amber-200' },
      select: { label: 'Enum / Select', color: 'bg-rose-50 text-rose-700 border-rose-200' },
      image: { label: 'Media URL', color: 'bg-teal-50 text-teal-700 border-teal-200' },
      slug: { label: 'Slug', color: 'bg-cyan-50 text-cyan-700 border-cyan-200' },
      json: { label: 'JSON Object', color: 'bg-slate-100 text-slate-700 border-slate-200' }
    };
    const info = map[type] || { label: type, color: 'bg-slate-100 text-slate-700 border-slate-200' };
    return (
      <span className={`text-[10px] font-mono font-medium px-2 py-0.5 rounded border ${info.color}`}>
        {info.label}
      </span>
    );
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-4 mb-8">
        <div>
          <h1 className="text-xl font-bold text-slate-900 flex items-center gap-2">
            <Database className="w-5 h-5 text-indigo-600" />
            <span>Data Studio (Schema & Collection Builder)</span>
          </h1>
          <p className="text-xs text-slate-500 mt-1">
            Build custom data structures like Directus. All changes dynamically expose REST API endpoints.
          </p>
        </div>

        {permissions.canManageCollections ? (
          <button
            type="button"
            onClick={() => setShowNewColModal(true)}
            className="flex items-center gap-1.5 bg-indigo-600 hover:bg-indigo-700 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold shadow-xs transition-colors cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span>New Collection</span>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => setShowRoleModal(true)}
            className="flex items-center gap-1.5 bg-slate-100 hover:bg-slate-200 text-slate-500 border border-slate-200 px-3.5 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
            title="Creating collections requires Admin role"
          >
            <Lock className="w-3.5 h-3.5 text-slate-400" />
            <span>New Collection (Admin)</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-8">
        {/* Left Column: List of Collections */}
        <div className="lg:col-span-1 space-y-3">
          <div className="text-xs font-bold uppercase tracking-wider text-slate-400 px-1">
            Active Schemas
          </div>

          <div className="space-y-1.5">
            {collections.map((col) => {
              const isActive = col.id === activeCollection?.id;
              return (
                <button
                  key={col.id}
                  onClick={() => setSelectedColId(col.id)}
                  className={`w-full flex items-center justify-between p-3 rounded-xl border text-left transition-all cursor-pointer ${
                    isActive
                      ? 'bg-white border-indigo-500 shadow-xs ring-2 ring-indigo-500/10'
                      : 'bg-white border-slate-200 hover:border-slate-300'
                  }`}
                >
                  <div>
                    <div className="font-semibold text-xs text-slate-900">{col.name}</div>
                    <div className="font-mono text-[11px] text-slate-400">/{col.slug}</div>
                  </div>
                  <span className="text-[10px] bg-slate-100 text-slate-600 px-2 py-0.5 rounded-full font-medium">
                    {col.fields.length} fields
                  </span>
                </button>
              );
            })}
          </div>
        </div>

        {/* Right Column: Schema Field Builder */}
        <div className="lg:col-span-3 space-y-6">
          {activeCollection && (
            <div className="bg-white rounded-xl border border-slate-200 p-6 shadow-xs space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-100 pb-5">
                <div>
                  <div className="flex items-center gap-2">
                    <h2 className="text-lg font-bold text-slate-900">{activeCollection.name}</h2>
                    <span className="text-xs font-mono bg-slate-100 text-slate-700 px-2 py-0.5 rounded">
                      slug: {activeCollection.slug}
                    </span>
                  </div>
                  <p className="text-xs text-slate-500 mt-1">
                    {activeCollection.description || 'Dynamic collection schema.'}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {permissions.canManageCollections ? (
                    <button
                      type="button"
                      onClick={() => setShowAddField(true)}
                      className="flex items-center gap-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Add Field</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowRoleModal(true)}
                      className="flex items-center gap-1.5 bg-slate-100 text-slate-400 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer border border-slate-200"
                      title="Adding schema fields requires Admin role"
                    >
                      <Lock className="w-3.5 h-3.5" />
                      <span>Add Field (Admin)</span>
                    </button>
                  )}

                  {collections.length > 1 && (
                    permissions.canDeleteCollections ? (
                      <button
                        type="button"
                        onClick={() => {
                          if (confirm(`Delete entire collection "${activeCollection.name}"?`)) {
                            onDeleteCollection(activeCollection.id);
                          }
                        }}
                        className="p-1.5 text-rose-500 hover:bg-rose-50 rounded-lg border border-slate-200 cursor-pointer transition-colors"
                        title="Delete collection"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowRoleModal(true)}
                        className="p-1.5 text-slate-400 bg-slate-100/70 rounded-lg border border-slate-200 cursor-pointer"
                        title="Deleting collections is restricted to Admin role"
                      >
                        <Lock className="w-4 h-4" />
                      </button>
                    )
                  )}
                </div>
              </div>

              {/* Add Field Inline Drawer */}
              {showAddField && (
                <form onSubmit={handleAddField} className="bg-slate-50 p-4 rounded-xl border border-indigo-200 space-y-4">
                  <div className="flex items-center justify-between">
                    <h4 className="text-xs font-bold text-slate-900">Define New Schema Field</h4>
                    <button
                      type="button"
                      onClick={() => setShowAddField(false)}
                      className="text-xs text-slate-400 hover:text-slate-600"
                    >
                      Cancel
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">Field Label</label>
                      <input
                        type="text"
                        required
                        value={fieldName}
                        onChange={(e) => {
                          setFieldName(e.target.value);
                          if (!fieldKey) {
                            setFieldKey(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '_'));
                          }
                        }}
                        placeholder="e.g. Subtitle, InStock"
                        className="w-full text-xs bg-white border border-slate-200 rounded-lg p-2 text-slate-900 focus:outline-hidden focus:border-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">JSON Key</label>
                      <input
                        type="text"
                        required
                        value={fieldKey}
                        onChange={(e) => setFieldKey(e.target.value)}
                        placeholder="e.g. subtitle"
                        className="w-full font-mono text-xs bg-white border border-slate-200 rounded-lg p-2 text-slate-900 focus:outline-hidden focus:border-indigo-500"
                      />
                    </div>

                    <div>
                      <label className="text-[11px] font-semibold text-slate-700 block mb-1">Field Type</label>
                      <select
                        value={fieldType}
                        onChange={(e) => setFieldType(e.target.value as FieldType)}
                        className="w-full text-xs bg-white border border-slate-200 rounded-lg p-2 text-slate-900 focus:outline-hidden"
                      >
                        <option value="text">String (Single Line)</option>
                        <option value="textarea">Textarea (Multi Line)</option>
                        <option value="markdown">Markdown / Rich Text</option>
                        <option value="number">Number (Integer/Float)</option>
                        <option value="boolean">Boolean (True/False)</option>
                        <option value="image">Media / Image URL</option>
                        <option value="slug">URL Slug</option>
                        <option value="date">Date & Time</option>
                        <option value="select">Dropdown Select</option>
                        <option value="json">JSON Code Block</option>
                      </select>
                    </div>
                  </div>

                  <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={fieldRequired}
                        onChange={(e) => setFieldRequired(e.target.checked)}
                        className="rounded text-indigo-600 focus:ring-indigo-500"
                      />
                      <span>Required Field</span>
                    </label>
                    <input
                      type="text"
                      value={fieldHelp}
                      onChange={(e) => setFieldHelp(e.target.value)}
                      placeholder="Helper tooltip text (optional)"
                      className="flex-1 text-xs bg-white border border-slate-200 rounded-lg p-1.5 text-slate-900"
                    />
                    <button
                      type="submit"
                      className="bg-indigo-600 hover:bg-indigo-700 text-white px-4 py-1.5 rounded-lg text-xs font-semibold shadow-xs"
                    >
                      Save Field
                    </button>
                  </div>
                </form>
              )}

              {/* Fields Table */}
              <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl overflow-hidden">
                <div className="bg-slate-50 px-4 py-2.5 text-[11px] font-bold uppercase tracking-wider text-slate-500 grid grid-cols-12">
                  <div className="col-span-5">Field Name & Key</div>
                  <div className="col-span-3">Type</div>
                  <div className="col-span-2">Validation</div>
                  <div className="col-span-2 text-right">Action</div>
                </div>

                {activeCollection.fields.map((field) => (
                  <div key={field.id} className="px-4 py-3 text-xs grid grid-cols-12 items-center hover:bg-slate-50/50">
                    <div className="col-span-5 space-y-0.5">
                      <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                        <span>{field.name}</span>
                        {field.isTitleField && (
                          <span className="text-[10px] bg-indigo-50 text-indigo-700 px-1.5 py-0.2 rounded font-medium">
                            Display Field
                          </span>
                        )}
                      </div>
                      <div className="font-mono text-[11px] text-slate-400">key: {field.key}</div>
                    </div>

                    <div className="col-span-3">
                      {getFieldTypeBadge(field.type)}
                    </div>

                    <div className="col-span-2 text-slate-600 text-[11px]">
                      {field.required ? (
                        <span className="text-rose-600 font-semibold">Required</span>
                      ) : (
                        <span className="text-slate-400">Optional</span>
                      )}
                    </div>

                    <div className="col-span-2 text-right">
                      {!field.isTitleField && (
                        permissions.canManageCollections ? (
                          <button
                            type="button"
                            onClick={() => handleDeleteField(field.id)}
                            className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                            title="Remove field"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        ) : (
                          <span className="p-1 text-slate-300 inline-block" title="Admin only">
                            <Lock className="w-3.5 h-3.5" />
                          </span>
                        )
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* New Collection Modal */}
      {showNewColModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-xl space-y-4">
            <h3 className="text-base font-bold text-slate-900">Create New Collection</h3>
            <p className="text-xs text-slate-500">
              Directus-like schema container that automatically spins up REST endpoints.
            </p>

            <form onSubmit={handleCreateCollection} className="space-y-4">
              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">Collection Name</label>
                <input
                  type="text"
                  required
                  value={newColName}
                  onChange={(e) => {
                    setNewColName(e.target.value);
                    if (!newColSlug) {
                      setNewColSlug(e.target.value.toLowerCase().replace(/[^a-z0-9]+/g, '-'));
                    }
                  }}
                  placeholder="e.g. Testimonials, Case Studies"
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg p-2.5 text-slate-900 focus:outline-hidden focus:border-indigo-500"
                />
              </div>

              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">API Endpoint Slug</label>
                <div className="flex items-center text-xs bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-500 font-mono">
                  <span>/api/content/</span>
                  <input
                    type="text"
                    required
                    value={newColSlug}
                    onChange={(e) => setNewColSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-'))}
                    placeholder="testimonials"
                    className="flex-1 bg-transparent text-slate-900 focus:outline-hidden font-bold"
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold text-slate-800 block mb-1">Description</label>
                <textarea
                  rows={2}
                  value={newColDesc}
                  onChange={(e) => setNewColDesc(e.target.value)}
                  placeholder="Brief note about the data stored in this model..."
                  className="w-full text-xs bg-slate-50 border border-slate-200 rounded-lg p-2 text-slate-900 focus:outline-hidden focus:border-indigo-500"
                />
              </div>

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowNewColModal(false)}
                  className="px-3.5 py-1.5 text-xs text-slate-600 hover:bg-slate-100 rounded-lg font-medium"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="px-4 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold rounded-lg shadow-xs"
                >
                  Create Model
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
