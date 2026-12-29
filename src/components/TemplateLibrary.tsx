import React, { useState, useMemo } from 'react';
import {
	Sparkles,
	Search,
	Check,
	Eye,
	ShoppingBag,
	BookOpen,
	Calendar,
	MessageSquare,
	Briefcase,
	HelpCircle,
	Users,
	Layers,
	PenTool,
	Code2,
	Database,
	ArrowRight,
	CheckCircle2,
	Copy,
	ExternalLink,
	SlidersHorizontal,
	Info,
	Zap,
	Tag,
	FileText
} from 'lucide-react';
import { CollectionSchema, ContentItem, FieldType } from '../types';
import { READY_TO_USE_TEMPLATES, CollectionTemplatePreset } from '../data/schemaTemplates';
import { useAuth } from '../context/AuthContext';
import { ActiveTab } from './Navbar';
import { SchemaImporter } from './SchemaImporter';

interface TemplateLibraryProps {
	collections: CollectionSchema[];
	onCreateCollection: (collectionData: Partial<CollectionSchema> & { seedItems?: ContentItem[] }) => Promise<void> | void;
	onNavigateTab?: (tab: ActiveTab, collectionSlug?: string) => void;
}

export const TemplateLibrary: React.FC<TemplateLibraryProps> = ({
	collections,
	onCreateCollection,
	onNavigateTab
}) => {
	const { permissions, setShowRoleModal } = useAuth();

	const [selectedCategory, setSelectedCategory] = useState<string>('All');
	const [searchQuery, setSearchQuery] = useState<string>('');
	const [previewTemplate, setPreviewTemplate] = useState<CollectionTemplatePreset | null>(null);
	const [customizeTemplate, setCustomizeTemplate] = useState<CollectionTemplatePreset | null>(null);
	// Customization modal form state
	const [customName, setCustomName] = useState<string>('');
	const [customSlug, setCustomSlug] = useState<string>('');
	const [includeSeed, setIncludeSeed] = useState<boolean>(true);

	// Status & Feedback
	const [generatingId, setGeneratingId] = useState<string | null>(null);
	const [successBanner, setSuccessBanner] = useState<{
		name: string;
		slug: string;
		fieldsCount: number;
		hasSeed: boolean;
	} | null>(null);
	const [copiedSchemaId, setCopiedSchemaId] = useState<string | null>(null);

	const categories = ['All', 'Editorial', 'Commerce', 'Marketing', 'Tech & Docs', 'Company', 'Support'];

	const getTemplateIcon = (iconName: string) => {
		switch (iconName) {
			case 'PenTool':
				return <PenTool className="w-5 h-5 text-accent" />;
			case 'ShoppingBag':
				return <ShoppingBag className="w-5 h-5 text-ink" />;
			case 'BookOpen':
				return <BookOpen className="w-5 h-5 text-ink" />;
			case 'Calendar':
				return <Calendar className="w-5 h-5 text-accent" />;
			case 'MessageSquare':
				return <MessageSquare className="w-5 h-5 text-accent" />;
			case 'Briefcase':
				return <Briefcase className="w-5 h-5 text-accent" />;
			case 'HelpCircle':
				return <HelpCircle className="w-5 h-5 text-ink" />;
			case 'Users':
				return <Users className="w-5 h-5 text-ink" />;
			case 'Layers':
			default:
				return <Layers className="w-5 h-5 text-accent" />;
		}
	};

	const getFieldTypeBadge = (type: FieldType) => {
		const map: Record<FieldType, { label: string; color: string }> = {
			text: { label: 'String', color: 'bg-ink text-paper border-ink' },
			textarea: { label: 'Textarea', color: 'bg-paper text-ink border-rule' },
			markdown: { label: 'Markdown', color: 'bg-ink text-paper border-accent' },
			number: { label: 'Number', color: 'bg-accent text-paper border-accent' },
			boolean: { label: 'Boolean', color: 'bg-ink text-paper border-ink' },
			date: { label: 'Datetime', color: 'bg-accent text-paper border-accent' },
			image: { label: 'Media URL', color: 'bg-ink text-paper border-ink' },
			select: { label: 'Select', color: 'bg-ink text-paper border-ink' },
			slug: { label: 'Slug', color: 'bg-wash text-ink border-rule' },
			json: { label: 'JSON Object', color: 'bg-ink text-paper border-ink' },
			relation: { label: 'Relation', color: 'bg-ink text-paper border-ink' }
		};
		const b = map[type] || { label: type, color: 'bg-wash text-ink border-rule' };
		return (
			<span className={`text-[10px] font-mono font-medium px-2 py-0.5 rounded border ${b.color}`}>
				{b.label}
			</span>
		);
	};

	const filteredTemplates = useMemo(() => {
		return READY_TO_USE_TEMPLATES.filter((tpl) => {
			const matchCat = selectedCategory === 'All' || tpl.category.toLowerCase().includes(selectedCategory.toLowerCase());
			const q = searchQuery.toLowerCase().trim();
			const matchQuery =
				!q ||
				tpl.name.toLowerCase().includes(q) ||
				tpl.indonesianName.toLowerCase().includes(q) ||
				tpl.slug.toLowerCase().includes(q) ||
				tpl.description.toLowerCase().includes(q) ||
				tpl.fields.some((f) => f.name.toLowerCase().includes(q) || f.key.toLowerCase().includes(q));

			return matchCat && matchQuery;
		});
	}, [selectedCategory, searchQuery]);

	// Generate unique slug if already exists in collection
	const resolveUniqueSlug = (baseSlug: string) => {
		let finalSlug = baseSlug;
		let counter = 1;
		while (collections.some(c => c.slug === finalSlug)) {
			finalSlug = `${baseSlug}-${counter}`;
			counter++;
		}
		return finalSlug;
	};

	// Instant 1-Click Generate handler
	const handleInstantGenerate = async (template: CollectionTemplatePreset) => {
		if (!permissions.canManageCollections) {
			setShowRoleModal(true);
			return;
		}

		setGeneratingId(template.id);
		const targetSlug = resolveUniqueSlug(template.slug);

		// Prepare seed items with resolved collectionSlug
		const preparedSeedItems: ContentItem[] = (template.seedItems || []).map((seed, idx) => ({
			...seed,
			id: `seed_${targetSlug}_${Date.now()}_${idx}`,
			collectionSlug: targetSlug,
			createdAt: new Date().toISOString(),
			updatedAt: new Date().toISOString()
		}));

		try {
			await onCreateCollection({
				name: template.name,
				slug: targetSlug,
				description: template.description,
				icon: template.icon,
				fields: template.fields,
				seedItems: preparedSeedItems
			});

			setSuccessBanner({
				name: template.name,
				slug: targetSlug,
				fieldsCount: template.fields.length,
				hasSeed: preparedSeedItems.length > 0
			});

			// Scroll to top to see banner
			window.scrollTo({ top: 0, behavior: 'smooth' });
		} catch (err) {
			console.error('Failed to generate collection from blueprint:', err);
		} finally {
			setGeneratingId(null);
		}
	};

	// Open customization modal
	const handleOpenCustomize = (template: CollectionTemplatePreset) => {
		if (!permissions.canManageCollections) {
			setShowRoleModal(true);
			return;
		}
		setCustomizeTemplate(template);
		setCustomName(template.name);
		setCustomSlug(resolveUniqueSlug(template.slug));
		setIncludeSeed(true);
	};

	// Apply customized template
	const handleApplyCustomized = async () => {
		if (!customizeTemplate) return;

		const safeSlug = customSlug.trim() ? customSlug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '-') : resolveUniqueSlug(customizeTemplate.slug);
		const safeName = customName.trim() || customizeTemplate.name;

		const preparedSeedItems: ContentItem[] = includeSeed && customizeTemplate.seedItems
			? customizeTemplate.seedItems.map((seed, idx) => ({
				...seed,
				id: `seed_${safeSlug}_${Date.now()}_${idx}`,
				collectionSlug: safeSlug,
				createdAt: new Date().toISOString(),
				updatedAt: new Date().toISOString()
			}))
			: [];

		setGeneratingId(customizeTemplate.id);
		try {
			await onCreateCollection({
				name: safeName,
				slug: safeSlug,
				description: customizeTemplate.description,
				icon: customizeTemplate.icon,
				fields: customizeTemplate.fields,
				seedItems: preparedSeedItems
			});

			setSuccessBanner({
				name: safeName,
				slug: safeSlug,
				fieldsCount: customizeTemplate.fields.length,
				hasSeed: preparedSeedItems.length > 0
			});

			setCustomizeTemplate(null);
			window.scrollTo({ top: 0, behavior: 'smooth' });
		} catch (err) {
			console.error('Failed to create customized template collection:', err);
		} finally {
			setGeneratingId(null);
		}
	};

	// Copy Schema JSON
	const handleCopySchemaJson = (tpl: CollectionTemplatePreset) => {
		const schemaJson = {
			collection: tpl.slug,
			name: tpl.name,
			fields: tpl.fields,
			exportedAt: new Date().toISOString()
		};
		navigator.clipboard.writeText(JSON.stringify(schemaJson, null, 2));
		setCopiedSchemaId(tpl.id);
		setTimeout(() => {
			setCopiedSchemaId(null);
		}, 2500);
	};

	return (
		<div className="w-full px-4 sm:px-6 lg:px-8 py-6 space-y-8 animate-in fade-in duration-200">
			{/* Header & Hero Showcase */}
			<div className="bg-ink p-6 sm:p-10 text-paper relative overflow-hidden">
				<div className="relative z-10 max-w-3xl space-y-3">
					<div className="inline-flex items-center gap-2 px-3 py-1 border border-paper/30 text-paper text-xs font-semibold">
						<Sparkles className="w-3.5 h-3.5 text-accent" />
						<span>Collection Blueprint Library</span>
						<span className="bg-accent text-paper text-[10px] px-2 py-0.2 font-bold">
							{READY_TO_USE_TEMPLATES.length} Predefined Blueprints
						</span>
					</div>

					<h1 className="font-serif text-3xl sm:text-5xl tracking-tight text-paper leading-tight">
						Instantly spin up production schemas with verified blueprints.
					</h1>

					<p className="text-paper/70 text-xs sm:text-sm leading-relaxed">
						Choose from battle-tested models like <strong className="text-paper">Blog & Editorial</strong>, <strong className="text-paper">Product Catalog</strong>, <strong className="text-paper">Event Calendar</strong>, and technical docs. Every blueprint au field validations, instant REST API endpoints, and starter test content.
					</p>

					<div className="flex flex-wrap items-center gap-4 pt-2 text-xs text-paper/60">
						<span className="flex items-center gap-1.5">
							<CheckCircle2 className="w-4 h-4 text-accent" />
							1-Click Schema Generation
						</span>
						<span className="flex items-center gap-1.5">
							<CheckCircle2 className="w-4 h-4 text-accent" />
							Auto REST Endpoints (/api/content/*)
						</span>
						<span className="flex items-center gap-1.5">
							<CheckCircle2 className="w-4 h-4 text-accent" />
							Includes Starter Seed Documents
						</span>
					</div>
				</div>
			</div>

			{/* Success Notification Banner */}
			{successBanner && (
				<div className="bg-wash border border-accent p-5 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 animate-in slide-in-from-top duration-200">
					<div className="flex items-center gap-3">
						<div className="w-10 h-10 bg-accent text-paper flex items-center justify-center shrink-0">
							<Check className="w-5 h-5" />
						</div>
						<div>
							<h4 className="text-sm font-bold text-ink">
								Skema Koleksi "{successBanner.name}" Berhasil Dibuat!
							</h4>
							<p className="text-xs text-ink-soft">
								Koleksi dengan endpoint <code className="font-mono bg-ink text-paper px-1 py-0.5 font-bold">/api/content/{successBanner.slug}</code> ({successBanner.fieldsCount} kolom) siap digunakan.
								{successBanner.hasSeed && ' 1 starter document contoh telah dimasukkan.'}
							</p>
						</div>
					</div>

					<div className="flex items-center gap-2 shrink-0">
						{onNavigateTab && (
							<>
								<button
									type="button"
									onClick={() => onNavigateTab('schema', successBanner.slug)}
									className="px-3 py-1.5 bg-paper border border-ink hover:bg-ink hover:text-paper text-ink text-xs font-semibold cursor-pointer transition-colors flex items-center gap-1.5"
								>
									<Database className="w-3.5 h-3.5 text-accent" />
									<span>Lihat di Data Studio</span>
								</button>
								<button
									type="button"
									onClick={() => onNavigateTab('content', successBanner.slug)}
									className="px-3.5 py-1.5 bg-ink hover:bg-accent text-paper text-xs font-semibold cursor-pointer transition-colors flex items-center gap-1.5"
								>
									<FileText className="w-3.5 h-3.5" />
									<span>Buka Content Studio</span>
									<ArrowRight className="w-3.5 h-3.5" />
								</button>
							</>
						)}
						<button
							type="button"
							onClick={() => setSuccessBanner(null)}
							className="p-1.5 text-ink-soft hover:text-accent cursor-pointer"
							title="Tutup Notifikasi"
						>
							✕
						</button>
					</div>
				</div>
			)}	{/* Import an existing frontend's schema */}
			<SchemaImporter
				collections={collections}
				onCreateCollection={onCreateCollection}
				onNavigateTab={onNavigateTab}
			/>

			{/* Filter and Search Bar */}
			<div className="bg-paper p-4 border border-rule flex flex-col md:flex-row items-center justify-between gap-4">
				{/* Category Filter Pills */}
				<div className="flex items-center gap-1.5 overflow-x-auto w-full md:w-auto pb-1 md:pb-0">
					{categories.map((cat) => (
						<button
							key={cat}
							type="button"
							onClick={() => setSelectedCategory(cat)}
							className={`text-xs font-semibold px-3 py-1.5 transition-all cursor-pointer shrink-0 ${selectedCategory === cat
									? 'bg-ink text-paper '
									: 'bg-wash hover:bg-wash text-ink'
								}`}
						>
							{cat === 'All' ? 'Semua Blueprint' : cat}
						</button>
					))}
				</div>

				{/* Search Input */}
				<div className="relative w-full md:w-72">
					<Search className="w-4 h-4 text-ink-faint absolute left-3 top-1/2 -translate-y-1/2" />
					<input
						type="text"
						value={searchQuery}
						onChange={(e) => setSearchQuery(e.target.value)}
						placeholder="Cari blueprint (e.g. Blog, Products, Events)..."
						className="w-full text-xs pl-9 pr-3 py-2 bg-paper border border-rule focus:outline-hidden focus:border-accent focus:border-accent text-ink placeholder:text-ink-faint transition-all"
					/>
					{searchQuery && (
						<button
							type="button"
							onClick={() => setSearchQuery('')}
							className="text-ink-faint hover:text-ink-soft absolute right-2.5 top-1/2 -translate-y-1/2 text-xs"
						>
							✕
						</button>
					)}
				</div>
			</div>

			{/* Blueprints Grid */}
			{filteredTemplates.length === 0 ? (
				<div className="bg-paper border border-rule p-12 text-center space-y-3">
					<Database className="w-12 h-12 text-ink-faint mx-auto" />
					<h3 className="text-base font-bold text-ink">Tidak ada template blueprint yang cocok</h3>
					<p className="text-xs text-ink-soft max-w-md mx-auto">
						Coba gunakan kata kunci pencarian yang lebih umum seperti "blog", "product", atau pilih filter kategori "Semua Blueprint".
					</p>
					<button
						type="button"
						onClick={() => {
							setSelectedCategory('All');
							setSearchQuery('');
						}}
						className="px-4 py-2 bg-ink text-paper text-xs font-semibold hover:bg-ink transition-colors cursor-pointer inline-flex items-center gap-2"
					>
						Reset Pencarian
					</button>
				</div>
			) : (
				<div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
					{filteredTemplates.map((template) => {
						const isGenerating = generatingId === template.id;
						const alreadyExists = collections.some((c) => c.slug === template.slug);

						return (
							<div
								key={template.id}
								className="bg-paper border border-rule hover:border-ink transition-all duration-200 p-6 flex flex-col justify-between group relative overflow-hidden"
							>
								{/* Accent top gradient */}
								<div className="absolute top-0 left-0 right-0 h-1.5 opacity-0 group-hover:opacity-100 transition-opacity" />

								<div className="space-y-4">
									{/* Top metadata row */}
									<div className="flex items-start justify-between gap-3">
										<div className="flex items-center gap-3">
											<div className="w-11 h-11 bg-wash group-hover:bg-wash flex items-center justify-center transition-colors shrink-0">
												{getTemplateIcon(template.icon)}
											</div>
											<div>
												<span className="text-[10px] font-bold uppercase tracking-wider text-ink-faint block">
													{template.category}
												</span>
												<div className="text-xs font-mono text-ink-soft font-semibold">
													/{template.slug}
												</div>
											</div>
										</div>

										<div className="flex items-center gap-1.5">
											{alreadyExists && (
												<span className="text-[10px] bg-wash text-ink-soft font-bold px-2 py-0.5 border border-rule" title="Koleksi dengan slug ini sudah terpasang">
													Aktif
												</span>
											)}
											<span className="text-[10px] bg-ink text-paper font-bold px-2 py-0.5 border border-ink">
												{template.fields.length} Fields
											</span>
										</div>
									</div>

									{/* Blueprint Title & Description */}
									<div>
										<h3 className="text-base font-bold text-ink group-hover:text-accent transition-colors">
											{template.name}
										</h3>
										<p className="text-xs text-ink-soft mt-1.5 leading-relaxed line-clamp-2">
											{template.description}
										</p>
									</div>

									{/* Field badges showcase */}
									<div className="space-y-1.5 pt-1">
										<div className="text-[11px] font-bold text-ink-faint uppercase tracking-wider">
											Struktur Kolom Utama:
										</div>
										<div className="flex flex-wrap gap-1.5">
											{template.fields.slice(0, 4).map((f) => (
												<span
													key={f.id}
													className="text-[10px] font-mono bg-paper text-ink border border-rule px-2 py-0.5 "
												>
													{f.name}
												</span>
											))}
											{template.fields.length > 4 && (
												<span className="text-[10px] font-mono text-ink-faint bg-paper px-1.5 py-0.5 border border-rule">
													+{template.fields.length - 4} lainnya
												</span>
											)}
										</div>
									</div>

									{/* Seed Item highlight */}
									{template.seedItems && template.seedItems.length > 0 && (
										<div className="bg-paper border border-rule/80 p-2.5 flex items-center justify-between text-[11px] text-ink-soft">
											<div className="flex items-center gap-1.5">
												<CheckCircle2 className="w-3.5 h-3.5 text-ink shrink-0" />
												<span>Contoh dokumen & SEO starter terpasang</span>
											</div>
											<span className="font-mono text-[10px] text-ink-faint">1 Item</span>
										</div>
									)}
								</div>

								{/* Card Action Controls */}
								<div className="pt-5 mt-4 border-t border-rule flex flex-col gap-2">
									<div className="grid grid-cols-2 gap-2">
										<button
											type="button"
											onClick={() => setPreviewTemplate(template)}
											className="flex items-center justify-center gap-1.5 text-xs font-semibold py-2 px-3 bg-paper hover:bg-wash text-ink transition-colors cursor-pointer border border-rule"
										>
											<Eye className="w-3.5 h-3.5 text-ink-soft" />
											<span>Lihat Skema</span>
										</button>

										<button
											type="button"
											onClick={() => handleOpenCustomize(template)}
											className="flex items-center justify-center gap-1.5 text-xs font-semibold py-2 px-3 bg-paper hover:bg-wash text-ink transition-colors cursor-pointer border border-rule"
											title="Ubah nama dan slug sebelum digenerate"
										>
											<SlidersHorizontal className="w-3.5 h-3.5 text-ink-soft" />
											<span>Kustomisasi</span>
										</button>
									</div>

									{/* Primary 1-Click Generate Button */}
									<button
										type="button"
										disabled={isGenerating}
										onClick={() => handleInstantGenerate(template)}
										className={`w-full flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-bold transition-all cursor-pointer ${isGenerating
												? 'bg-ink text-paper cursor-wait'
												: 'bg-ink hover:bg-accent text-paper shadow-indigo-600/20 active:scale-[0.98]'
											}`}
									>
										{isGenerating ? (
											<>
												<div className="w-3.5 h-3.5 border-2 border-white border-t-transparent animate-spin" />
												<span>Membangun Skema...</span>
											</>
										) : (
											<>
												<Zap className="w-3.5 h-3.5 text-accent fill-current" />
												<span>Generate Skema Instan</span>
											</>
										)}
									</button>
								</div>
							</div>
						);
					})}
				</div>
			)}

			{/* Schema Detail & Inspection Modal */}
			{previewTemplate && (
				<div className="fixed inset-0 z-50 bg-ink/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
					<div className="bg-paper rounded-3xl max-w-2xl w-full max-h-[90vh] flex flex-col border border-rule overflow-hidden">
						{/* Modal Header */}
						<div className="p-5 border-b border-rule flex items-center justify-between bg-paper">
							<div className="flex items-center gap-3">
								<div className="w-10 h-10 bg-paper flex items-center justify-center ">
									{getTemplateIcon(previewTemplate.icon)}
								</div>
								<div>
									<div className="flex items-center gap-2">
										<h3 className="text-base font-bold text-ink">{previewTemplate.name}</h3>
										<span className="text-[10px] bg-wash text-ink font-bold px-2 py-0.5 ">
											{previewTemplate.category}
										</span>
									</div>
									<p className="text-xs text-ink-soft font-mono">
										Endpoint: /api/content/{previewTemplate.slug}
									</p>
								</div>
							</div>
							<button
								type="button"
								onClick={() => setPreviewTemplate(null)}
								className="text-ink-faint hover:text-ink-soft p-2 hover:bg-wash/60 cursor-pointer"
							>
								✕
							</button>
						</div>

						{/* Modal Content */}
						<div className="flex-1 overflow-y-auto p-6 space-y-5">
							<p className="text-xs text-ink-soft leading-relaxed">
								{previewTemplate.description}
							</p>

							<div>
								<div className="flex items-center justify-between mb-2">
									<h4 className="text-xs font-bold uppercase tracking-wider text-ink-faint">
										Daftar Kolom Skema ({previewTemplate.fields.length})
									</h4>
									<button
										type="button"
										onClick={() => handleCopySchemaJson(previewTemplate)}
										className="flex items-center gap-1 text-[11px] font-semibold text-accent hover:text-ink cursor-pointer"
									>
										{copiedSchemaId === previewTemplate.id ? (
											<>
												<Check className="w-3.5 h-3.5 text-ink" />
												<span className="text-ink">Tersalin ke Clipboard!</span>
											</>
										) : (
											<>
												<Copy className="w-3.5 h-3.5" />
												<span>Salin JSON Skema</span>
											</>
										)}
									</button>
								</div>

								<div className="divide-y divide-rule border border-rule overflow-hidden ">
									{previewTemplate.fields.map((f, i) => (
										<div key={f.id} className="p-3.5 bg-paper flex items-center justify-between text-xs hover:bg-wash">
											<div className="space-y-0.5">
												<div className="font-semibold text-ink flex items-center gap-2">
													<span className="w-4 h-4 bg-wash text-ink-soft text-[10px] flex items-center justify-center font-mono font-bold">
														{i + 1}
													</span>
													<span>{f.name}</span>
													{f.required && <span className="text-[10px] text-accent font-bold">Wajib</span>}
													{f.isTitleField && (
														<span className="text-[10px] bg-paper text-ink font-medium px-1.5 py-0.2 rounded border border-rule">
															Title Key
														</span>
													)}
												</div>
												<div className="font-mono text-[11px] text-ink-faint pl-6">
													key: <code className="text-ink-soft">{f.key}</code>
												</div>
											</div>
											<div>{getFieldTypeBadge(f.type)}</div>
										</div>
									))}
								</div>
							</div>

							{previewTemplate.seedItems && previewTemplate.seedItems.length > 0 && (
								<div>
									<h4 className="text-xs font-bold uppercase tracking-wider text-ink-faint mb-2">
										Pratinjau Dokumen Starter JSON
									</h4>
									<div className="bg-ink text-paper p-4 font-mono text-[11px] overflow-x-auto max-h-52 leading-relaxed border border-rule">
										<pre>{JSON.stringify(previewTemplate.seedItems[0].data, null, 2)}</pre>
									</div>
								</div>
							)}
						</div>

						{/* Modal Footer */}
						<div className="p-4 border-t border-rule bg-paper flex items-center justify-between gap-3">
							<button
								type="button"
								onClick={() => setPreviewTemplate(null)}
								className="px-4 py-2 text-xs text-ink-soft hover:bg-wash/60 font-medium cursor-pointer"
							>
								Kembali
							</button>

							<div className="flex items-center gap-2">
								<button
									type="button"
									onClick={() => {
										const tpl = previewTemplate;
										setPreviewTemplate(null);
										handleOpenCustomize(tpl);
									}}
									className="px-3.5 py-2 bg-paper border border-rule hover:bg-wash text-ink text-xs font-semibold cursor-pointer"
								>
									Kustomisasi Dulu
								</button>
								<button
									type="button"
									onClick={() => {
										const tpl = previewTemplate;
										setPreviewTemplate(null);
										handleInstantGenerate(tpl);
									}}
									className="px-4 py-2 bg-ink hover:bg-accent text-paper text-xs font-bold cursor-pointer flex items-center gap-1.5"
								>
									<Zap className="w-3.5 h-3.5 text-accent fill-current" />
									<span>Generate Skema Ini Sekarang</span>
								</button>
							</div>
						</div>
					</div>
				</div>
			)}

			{/* Customize & Generate Blueprint Modal */}
			{customizeTemplate && (
				<div className="fixed inset-0 z-60 bg-ink/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-6 animate-in fade-in duration-150">
					<div className="bg-paper rounded-3xl max-w-md w-full p-6 border border-rule space-y-5">
						<div className="flex items-center gap-3">
							<div className="w-10 h-10 bg-paper flex items-center justify-center shrink-0">
								{getTemplateIcon(customizeTemplate.icon)}
							</div>
							<div>
								<h3 className="text-base font-bold text-ink">Kustomisasi Skema Koleksi</h3>
								<p className="text-xs text-ink-soft">Sesuaikan nama & slug endpoint sebelum digenerate</p>
							</div>
						</div>

						<div className="space-y-4 pt-1">
							<div>
								<label className="text-xs font-bold text-ink block mb-1">Nama Koleksi</label>
								<input
									type="text"
									required
									value={customName}
									onChange={(e) => setCustomName(e.target.value)}
									className="w-full text-xs bg-paper border border-rule p-2.5 text-ink focus:outline-hidden focus:border-accent font-medium"
								/>
							</div>

							<div>
								<label className="text-xs font-bold text-ink block mb-1">Slug Endpoint REST API</label>
								<div className="flex items-center text-xs bg-paper border border-rule p-2.5 text-ink-soft font-mono">
									<span>/api/content/</span>
									<input
										type="text"
										required
										value={customSlug}
										onChange={(e) => setCustomSlug(e.target.value.toLowerCase().replace(/[^a-z0-9_-]/g, '-'))}
										className="flex-1 bg-transparent text-ink focus:outline-hidden font-bold"
									/>
								</div>
							</div>

							<div className="bg-paper border border-rule p-3.5">
								<label className="flex items-start gap-2.5 text-xs font-medium text-ink cursor-pointer">
									<input
										type="checkbox"
										checked={includeSeed}
										onChange={(e) => setIncludeSeed(e.target.checked)}
										className="w-4 h-4 text-accent rounded border-rule focus:border-accent mt-0.5 shrink-0"
									/>
									<span>
										<strong>Sertakan dokumen starter contoh</strong> (1 item siap diedit dengan data lengkap dan SEO metadata).
									</span>
								</label>
							</div>
						</div>

						<div className="flex items-center justify-end gap-2 pt-3 border-t border-rule">
							<button
								type="button"
								onClick={() => setCustomizeTemplate(null)}
								className="px-4 py-2 text-xs text-ink-soft hover:bg-wash font-medium cursor-pointer"
							>
								Batal
							</button>
							<button
								type="button"
								onClick={handleApplyCustomized}
								className="px-4 py-2 bg-ink hover:bg-accent text-paper text-xs font-bold flex items-center gap-1.5 cursor-pointer"
							>
								<Check className="w-3.5 h-3.5" />
								<span>Buat Koleksi & Terapkan</span>
							</button>
						</div>
					</div>
				</div>
			)}
		</div>
	);
};
