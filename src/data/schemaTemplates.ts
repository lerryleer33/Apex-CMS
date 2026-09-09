import { CollectionSchema, ContentItem } from '../types';

export interface CollectionTemplatePreset {
  id: string;
  name: string;
  indonesianName: string;
  slug: string;
  description: string;
  indonesianDescription: string;
  category: 'Commerce' | 'Editorial' | 'Tech & Docs' | 'Marketing' | 'Company' | 'Support';
  icon: string;
  fields: CollectionSchema['fields'];
  seedItems?: ContentItem[];
}

export const READY_TO_USE_TEMPLATES: CollectionTemplatePreset[] = [
  {
    id: 'tpl_blog',
    name: 'Blog & Editorial Articles',
    indonesianName: 'Blog & Artikel Publikasi',
    slug: 'blog-posts',
    description: 'Premier publishing blueprint for blogs, news magazines, and long-form thought leadership with rich Markdown, author profiles, categories, and SEO.',
    indonesianDescription: 'Skema publikasi utama untuk blog, majalah berita, dan artikel opini dengan Markdown kaya, profil penulis, kategori, dan optimasi SEO.',
    category: 'Editorial',
    icon: 'PenTool',
    fields: [
      { id: 'f_title', name: 'Post Title', key: 'title', type: 'text', required: true, isTitleField: true, placeholder: 'e.g. Scaling Headless Architecture with Next.js & Edge Caching' },
      { id: 'f_slug', name: 'Slug', key: 'slug', type: 'slug', required: true, placeholder: 'scaling-headless-architecture-with-nextjs' },
      { id: 'f_author', name: 'Author Name', key: 'author', type: 'text', required: true, defaultValue: 'Arya Wijaya' },
      { id: 'f_authorRole', name: 'Author Title / Role', key: 'authorRole', type: 'text', defaultValue: 'Principal Software Architect' },
      { id: 'f_category', name: 'Category', key: 'category', type: 'select', options: ['Engineering', 'Product & Design', 'Tutorials', 'Architecture', 'Thought Leadership'], defaultValue: 'Engineering' },
      { id: 'f_coverImage', name: 'Cover Image URL', key: 'coverImage', type: 'image', placeholder: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=1200' },
      { id: 'f_excerpt', name: 'Summary / Excerpt', key: 'excerpt', type: 'textarea', required: true, placeholder: 'A compelling 2-sentence summary that appears on blog cards and search listings...' },
      { id: 'f_content', name: 'Article Body (Markdown)', key: 'content', type: 'markdown', required: true, placeholder: '## Introduction\n\nStart writing your article here with rich Markdown formatting...' },
      { id: 'f_readTime', name: 'Reading Time (Minutes)', key: 'readTime', type: 'number', defaultValue: 6 },
      { id: 'f_tags', name: 'Taxonomy Tags', key: 'tags', type: 'text', placeholder: 'Headless, NextJS, Edge, TypeScript' },
      { id: 'f_isFeatured', name: 'Featured Article (Hero Spotlight)', key: 'isFeatured', type: 'boolean', defaultValue: true }
    ],
    seedItems: [
      {
        id: 'seed_blog_1',
        collectionSlug: 'blog-posts',
        status: 'published',
        slug: 'scaling-headless-architecture-with-nextjs',
        data: {
          title: 'Scaling Modern Headless Architecture with Next.js and Edge Caching',
          author: 'Arya Wijaya',
          authorRole: 'Principal Software Architect',
          category: 'Architecture',
          coverImage: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=1200',
          excerpt: 'How modern engineering teams decouple presentation layers from content models to achieve sub-50ms TTFB and effortless global scaling.',
          content: `## The Modern Headless Paradigm

Decoupling the content repository from frontend presentation layers has transformed how digital products are conceived, designed, and maintained.

### Key Architectural Benefits
- **Zero Lock-In**: Deliver content simultaneously to web apps, mobile clients, and digital signage from a single unified API.
- **Edge Cache Invalidation**: With cryptographic webhook signatures (\`HMAC SHA-256\`), your CDNs invalidate cached routes on-demand without waiting for overnight builds.
- **Developer Productivity**: Frontend engineers work in modern frameworks like Next.js, Astro, or Nuxt while content creators use an intuitive visual studio.

\`\`\`typescript
// Fetching typed articles from our Headless API
export async function getFeaturedPosts() {
  const res = await fetch('https://cms.example.com/api/content/blog-posts?status=published');
  return res.json();
}
\`\`\`

### Looking Ahead
As headless architectures incorporate real-time editorial AI and localized edge functions, content operations will continue to accelerate.`,
          readTime: 6,
          tags: 'Headless, NextJS, Edge, TypeScript',
          isFeatured: true
        },
        seo: {
          metaTitle: 'Scaling Modern Headless Architecture with Next.js & Edge | Tech Blog',
          metaDescription: 'Explore how decoupled headless content operations empower engineering teams to achieve sub-50ms TTFB with Next.js edge caching.',
          focusKeyword: 'headless architecture nextjs',
          robots: 'index, follow',
          schemaType: 'Article'
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        publishedAt: new Date().toISOString()
      }
    ]
  },
  {
    id: 'tpl_ecommerce',
    name: 'Product Catalog & Store',
    indonesianName: 'Katalog Produk E-Commerce',
    slug: 'ecommerce-products',
    description: 'Complete catalog schema for online store items, pricing, SKU tracking, stock status, and product specs.',
    indonesianDescription: 'Skema lengkap untuk katalog toko online, harga, pelacakan SKU, status stok, dan spesifikasi produk.',
    category: 'Commerce',
    icon: 'ShoppingBag',
    fields: [
      { id: 'f_title', name: 'Product Name', key: 'title', type: 'text', required: true, isTitleField: true, placeholder: 'e.g. Ergonomic Mechanical Keyboard Pro' },
      { id: 'f_slug', name: 'Slug', key: 'slug', type: 'slug', required: true, placeholder: 'ergonomic-mechanical-keyboard-pro' },
      { id: 'f_sku', name: 'SKU / Barcode', key: 'sku', type: 'text', placeholder: 'SKU-KB-8891' },
      { id: 'f_price', name: 'Price (USD)', key: 'price', type: 'number', required: true, defaultValue: 129 },
      { id: 'f_comparePrice', name: 'Compare-at Price (Slash Price)', key: 'comparePrice', type: 'number', defaultValue: 159 },
      { id: 'f_inStock', name: 'In Stock Status', key: 'inStock', type: 'boolean', defaultValue: true },
      { id: 'f_stockCount', name: 'Inventory Count', key: 'stockCount', type: 'number', defaultValue: 45 },
      { id: 'f_category', name: 'Category', key: 'category', type: 'select', options: ['Electronics', 'Workspace Gear', 'Accessories', 'Audio'], defaultValue: 'Electronics' },
      { id: 'f_image', name: 'Product Image', key: 'productImage', type: 'image', placeholder: 'https://images.unsplash.com/photo-1587829741301-dc798b83add3?w=800' },
      { id: 'f_summary', name: 'Short Description', key: 'excerpt', type: 'textarea', placeholder: 'Persuasive 2-sentence marketing overview...' },
      { id: 'f_content', name: 'Detailed Specifications & Features (Markdown)', key: 'content', type: 'markdown', placeholder: '### Technical Specifications\n- Connectivity: Tri-mode Bluetooth 5.2 / 2.4GHz / Type-C\n- Battery: 4000mAh...' },
      { id: 'f_rating', name: 'Review Rating (1-5)', key: 'rating', type: 'number', defaultValue: 4.9 }
    ],
    seedItems: [
      {
        id: 'seed_prod_1',
        collectionSlug: 'ecommerce-products',
        status: 'published',
        slug: 'ergonomic-mechanical-keyboard-pro',
        data: {
          title: 'Ergonomic Wireless Mechanical Keyboard Pro',
          sku: 'SKU-KB-9920',
          price: 149,
          comparePrice: 189,
          inStock: true,
          stockCount: 68,
          category: 'Workspace Gear',
          productImage: 'https://images.unsplash.com/photo-1587829741301-dc798b83add3?w=800',
          excerpt: 'Premium wireless mechanical keyboard with hot-swappable switches, sound-dampening gasket mount, and 120-hour battery life.',
          content: `## Ergonomic Wireless Mechanical Keyboard Pro

Engineered for software engineers and writers who demand tactile precision and all-day typing comfort.

### Key Highlights
- **Gasket-Mounted Design**: Multi-layer acoustic foam eliminates pinging sounds.
- **Tri-Mode Connectivity**: Seamlessly toggle between Mac, Windows, and iPad via Bluetooth 5.2 or zero-latency 2.4GHz dongle.
- **Hot-Swappable PCB**: Easily swap 3-pin and 5-pin MX mechanical switches without soldering.

### Tech Specs
| Specification | Detail |
| :--- | :--- |
| Battery Life | 120 Hours (RGB Off) |
| Weight | 950 grams |
| Keycaps | Double-shot PBT Cherry Profile |`,
          rating: 4.9
        },
        seo: {
          metaTitle: 'Ergonomic Wireless Mechanical Keyboard Pro | Workspace Gear',
          metaDescription: 'Shop the premium wireless mechanical keyboard with hot-swappable switches, gasket-mount acoustic tuning, and 120-hour battery.',
          focusKeyword: 'wireless mechanical keyboard',
          robots: 'index, follow',
          schemaType: 'Product'
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        publishedAt: new Date().toISOString()
      }
    ]
  },
  {
    id: 'tpl_docs',
    name: 'Documentation & Knowledge Base',
    indonesianName: 'Dokumentasi & Panduan API',
    slug: 'docs-kb',
    description: 'Technical docs, developer guides, architectural references, API endpoints, and versioned tutorials.',
    indonesianDescription: 'Dokumentasi teknis, panduan developer, referensi arsitektur, dan tutorial API terstruktur.',
    category: 'Tech & Docs',
    icon: 'BookOpen',
    fields: [
      { id: 'f_title', name: 'Document Title', key: 'title', type: 'text', required: true, isTitleField: true, placeholder: 'e.g. Authentication & JWT Tokens' },
      { id: 'f_slug', name: 'Slug', key: 'slug', type: 'slug', required: true, placeholder: 'authentication-jwt-tokens' },
      { id: 'f_section', name: 'Section', key: 'section', type: 'select', options: ['Getting Started', 'Core Architecture', 'API Reference', 'SDKs & Integrations', 'Deployment'], defaultValue: 'Getting Started' },
      { id: 'f_version', name: 'API Version', key: 'version', type: 'text', defaultValue: 'v2.4' },
      { id: 'f_difficulty', name: 'Difficulty Level', key: 'difficulty', type: 'select', options: ['Beginner', 'Intermediate', 'Advanced'], defaultValue: 'Intermediate' },
      { id: 'f_excerpt', name: 'Overview Synopsis', key: 'excerpt', type: 'textarea', placeholder: 'Concise summary of what developers will learn...' },
      { id: 'f_content', name: 'Guide Body (Markdown)', key: 'content', type: 'markdown', placeholder: '## Authentication Guide\n\nExplain how to pass Bearer tokens...' },
      { id: 'f_readTime', name: 'Read Time (Minutes)', key: 'readTime', type: 'number', defaultValue: 6 },
      { id: 'f_isDeprecated', name: 'Is Deprecated', key: 'isDeprecated', type: 'boolean', defaultValue: false }
    ],
    seedItems: [
      {
        id: 'seed_doc_1',
        collectionSlug: 'docs-kb',
        status: 'published',
        slug: 'quickstart-rest-api-authentication',
        data: {
          title: 'Quickstart: REST API Authentication & Role Tokens',
          section: 'Getting Started',
          version: 'v2.4',
          difficulty: 'Beginner',
          excerpt: 'Learn how to authenticate requests to the Headless CMS API using JWT bearer headers and role-based permissions.',
          content: `## Overview

All requests to protected Headless CMS endpoints require an \`Authorization\` header containing a valid Bearer token or API key.

### Header Format

\`\`\`http
Authorization: Bearer <your_api_token>
Content-Type: application/json
x-user-role: Admin
\`\`\`

### Example cURL Request

\`\`\`bash
curl -X GET https://cms.example.com/api/content/articles \\
  -H "Authorization: Bearer sec_live_9921ab4" \\
  -H "Content-Type: application/json"
\`\`\`

### Status Codes
- \`200 OK\`: Request authenticated and payload returned.
- \`401 Unauthorized\`: Missing or expired authentication token.
- \`403 Forbidden\`: Current role does not have privileges for this resource.`,
          readTime: 4,
          isDeprecated: false
        },
        seo: {
          metaTitle: 'Quickstart: REST API Authentication Guide | Developer Docs',
          metaDescription: 'Learn how to authenticate API requests with Bearer tokens, verify status codes, and manage role permissions.',
          focusKeyword: 'rest api authentication',
          robots: 'index, follow',
          schemaType: 'Article'
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        publishedAt: new Date().toISOString()
      }
    ]
  },
  {
    id: 'tpl_events',
    name: 'Event Calendar & Webinars',
    indonesianName: 'Kalender Event & Webinar',
    slug: 'events-schedule',
    description: 'Manage virtual webinars, in-person conferences, tech meetups, keynote speakers, and ticket bookings.',
    indonesianDescription: 'Kelola jadwal webinar online, konferensi offline, pembicara utama, dan reservasi tiket.',
    category: 'Marketing',
    icon: 'Calendar',
    fields: [
      { id: 'f_title', name: 'Event Name', key: 'title', type: 'text', required: true, isTitleField: true, placeholder: 'e.g. Next-Gen Headless Web Summit 2026' },
      { id: 'f_slug', name: 'Slug', key: 'slug', type: 'slug', required: true, placeholder: 'next-gen-headless-web-summit-2026' },
      { id: 'f_eventDate', name: 'Event Date & Time', key: 'eventDate', type: 'date' },
      { id: 'f_eventType', name: 'Event Format', key: 'eventType', type: 'select', options: ['Online Webinar', 'In-Person Conference', 'Hybrid Workshop'], defaultValue: 'Online Webinar' },
      { id: 'f_speaker', name: 'Keynote Speaker', key: 'speakerName', type: 'text', placeholder: 'e.g. Sarah Connor, VP Architecture' },
      { id: 'f_speakerRole', name: 'Speaker Affiliation', key: 'speakerRole', type: 'text', placeholder: 'Cloud Engineering Lead at Acme' },
      { id: 'f_location', name: 'Location / Stream Link', key: 'location', type: 'text', placeholder: 'Zoom Webinar / Grand Ballroom, Jakarta' },
      { id: 'f_capacity', name: 'Attendee Capacity', key: 'capacity', type: 'number', defaultValue: 500 },
      { id: 'f_banner', name: 'Banner Image', key: 'bannerImage', type: 'image', placeholder: 'https://images.unsplash.com/photo-1540575467063-178a50c2df87?w=800' },
      { id: 'f_excerpt', name: 'Short Pitch', key: 'excerpt', type: 'textarea', placeholder: 'Key takeaways and why developers should attend...' },
      { id: 'f_content', name: 'Detailed Agenda & Schedule (Markdown)', key: 'content', type: 'markdown', placeholder: '## Schedule\n- 09:00 AM: Keynote...' },
      { id: 'f_isSoldOut', name: 'Sold Out Status', key: 'isSoldOut', type: 'boolean', defaultValue: false }
    ],
    seedItems: [
      {
        id: 'seed_event_1',
        collectionSlug: 'events-schedule',
        status: 'published',
        slug: 'headless-cms-performance-masterclass',
        data: {
          title: 'Modern Headless CMS & Core Web Vitals Masterclass',
          eventDate: '2026-10-15T14:00:00Z',
          eventType: 'Online Webinar',
          speakerName: 'Dr. Alistair Vance',
          speakerRole: 'Principal Web Architect & Google Developer Expert',
          location: 'Live Stream via YouTube & Zoom (Free Registration)',
          capacity: 1000,
          bannerImage: 'https://images.unsplash.com/photo-1540575467063-178a50c2df87?w=800',
          excerpt: 'Join 1,000+ engineers to master sub-second page loads, automated WebP image delivery, and edge ISR caching with Headless CMS.',
          content: `## What You Will Master in This 90-Minute Session

Modern web performance is no longer just an engineering vanity metric—it directly impacts Google Search rankings, bounce rates, and revenue.

### Agenda
- **14:00 - 14:25**: Deconstructing Core Web Vitals (LCP, INP, CLS) in modern SPAs and SSR frameworks.
- **14:25 - 14:50**: Automated WebP asset optimization and dynamic CDN distribution.
- **14:50 - 15:15**: Live architectural coding: Connecting Headless CMS webhooks to Next.js on-demand ISR.
- **15:15 - 15:30**: Interactive Q&A and architecture teardowns.`,
          isSoldOut: false
        },
        seo: {
          metaTitle: 'Headless CMS Performance Masterclass | Live Webinar',
          metaDescription: 'Register for our free live masterclass on sub-second Core Web Vitals, WebP asset delivery, and edge cache revalidation.',
          focusKeyword: 'headless cms masterclass',
          robots: 'index, follow',
          schemaType: 'Article'
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        publishedAt: new Date().toISOString()
      }
    ]
  },
  {
    id: 'tpl_testimonials',
    name: 'Customer Testimonials & Reviews',
    indonesianName: 'Testimonial & Review Pelanggan',
    slug: 'customer-testimonials',
    description: 'Capture client stories, executive quotes, star ratings, case study highlights, and social proof.',
    indonesianDescription: 'Simpan cerita pelanggan, kutipan testimoni, rating bintang, dan bukti kepuasan klien.',
    category: 'Marketing',
    icon: 'MessageSquare',
    fields: [
      { id: 'f_title', name: 'Client / Company Name', key: 'title', type: 'text', required: true, isTitleField: true, placeholder: 'e.g. Maya Indah, CTO at FinTech Nusantara' },
      { id: 'f_slug', name: 'Slug', key: 'slug', type: 'slug', required: true, placeholder: 'maya-indah-fintech-nusantara' },
      { id: 'f_company', name: 'Company Name', key: 'company', type: 'text', placeholder: 'FinTech Nusantara Corp' },
      { id: 'f_role', name: 'Job Title', key: 'role', type: 'text', placeholder: 'Chief Technology Officer' },
      { id: 'f_rating', name: 'Rating (1 to 5)', key: 'rating', type: 'number', defaultValue: 5 },
      { id: 'f_avatar', name: 'Photo / Avatar URL', key: 'avatar', type: 'image', placeholder: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=400' },
      { id: 'f_excerpt', name: 'Pullquote / Highlight', key: 'excerpt', type: 'textarea', placeholder: 'The standout sentence for website homepage hero cards...' },
      { id: 'f_content', name: 'Full Case Story (Markdown)', key: 'content', type: 'markdown', placeholder: '## The Transformation\n\nBefore implementing Headless CMS...' },
      { id: 'f_verified', name: 'Verified Review', key: 'verified', type: 'boolean', defaultValue: true }
    ],
    seedItems: [
      {
        id: 'seed_test_1',
        collectionSlug: 'customer-testimonials',
        status: 'published',
        slug: 'maya-indah-fintech-nusantara',
        data: {
          title: 'Maya Indah (CTO, FinTech Nusantara)',
          company: 'FinTech Nusantara',
          role: 'Chief Technology Officer',
          rating: 5,
          avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?w=400',
          excerpt: '"Migrating to this Headless CMS cut our editorial deployment cycles from 3 days to under 5 minutes, while maintaining 98+ Google Lighthouse scores."',
          content: `## Migration Results at Scale

FinTech Nusantara manages multi-lingual compliance documents and financial editorial guides across 4 Southeast Asian markets.

### The Transformation
- **Publishing Speed**: From manual git commits to real-time instant publishing via automated webhooks.
- **Editorial Autonomy**: Marketing teams can draft, audit SEO scores, and optimize WebP imagery without filing tickets to DevOps.
- **Developer Experience**: Clean Directus-style REST endpoints allowed our Astro frontend to hydrate effortlessly.`,
          verified: true
        },
        seo: {
          metaTitle: 'Customer Story: FinTech Nusantara Scales Content Delivery',
          metaDescription: 'Discover how FinTech Nusantara streamlined publishing cycles and achieved 98+ Lighthouse scores with modern Headless CMS.',
          focusKeyword: 'fintech headless cms case study',
          robots: 'index, follow',
          schemaType: 'Article'
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        publishedAt: new Date().toISOString()
      }
    ]
  },
  {
    id: 'tpl_careers',
    name: 'Job Openings & Careers',
    indonesianName: 'Lowongan Kerja & Karir',
    slug: 'job-openings',
    description: 'Structured hiring board, departments, remote work tags, salary compensation brackets, and role requirements.',
    indonesianDescription: 'Papan lowongan kerja terstruktur, divisi perusahaan, sistem kerja remote, dan rincian gaji.',
    category: 'Company',
    icon: 'Briefcase',
    fields: [
      { id: 'f_title', name: 'Job Position Title', key: 'title', type: 'text', required: true, isTitleField: true, placeholder: 'e.g. Senior Fullstack TypeScript Engineer' },
      { id: 'f_slug', name: 'Slug', key: 'slug', type: 'slug', required: true, placeholder: 'senior-fullstack-typescript-engineer' },
      { id: 'f_dept', name: 'Department', key: 'department', type: 'select', options: ['Engineering', 'Product & Design', 'Marketing & Growth', 'Sales & BD', 'People & Ops'], defaultValue: 'Engineering' },
      { id: 'f_location', name: 'Location', key: 'location', type: 'text', defaultValue: 'Remote (Worldwide) / Hybrid Jakarta' },
      { id: 'f_type', name: 'Employment Type', key: 'employmentType', type: 'select', options: ['Full-Time', 'Part-Time', 'Contract', 'Internship'], defaultValue: 'Full-Time' },
      { id: 'f_salary', name: 'Compensation Bracket', key: 'salaryRange', type: 'text', defaultValue: '$85,000 - $120,000 USD + Equity' },
      { id: 'f_excerpt', name: 'Role Pitch', key: 'excerpt', type: 'textarea', placeholder: 'Brief summary of the mission and impact...' },
      { id: 'f_content', name: 'Role Details & Requirements (Markdown)', key: 'content', type: 'markdown', placeholder: '## What You Will Build\n- Scale headless APIs...' },
      { id: 'f_isActive', name: 'Accepting Applications', key: 'isActive', type: 'boolean', defaultValue: true }
    ],
    seedItems: [
      {
        id: 'seed_job_1',
        collectionSlug: 'job-openings',
        status: 'published',
        slug: 'senior-fullstack-typescript-engineer',
        data: {
          title: 'Senior Fullstack TypeScript Engineer (Node & React)',
          department: 'Engineering',
          location: 'Remote (Global) / Hybrid Jakarta',
          employmentType: 'Full-Time',
          salaryRange: '$90,000 - $130,000 USD + Token/Equity Incentive',
          excerpt: 'Join our core platform squad to architect next-generation headless CMS infrastructure, real-time collaboration engines, and edge APIs.',
          content: `## About the Role

We are building the most performant, intuitive Headless CMS for developers and marketing teams worldwide.

### Responsibilities
- Architect high-throughput REST APIs and webhook delivery pipelines with sub-50ms latency.
- Build resilient schema builders, DAM media engines, and live SERP simulators using React, Tailwind, and TypeScript.
- Champion code quality, unit testing, and developer documentation.

### Requirements
- 4+ years of production experience with modern TypeScript, React, and Node.js.
- Strong understanding of relational and document database architectures.
- Experience with edge caching, ISR, and webhook security standards (HMAC SHA-256).`,
          isActive: true
        },
        seo: {
          metaTitle: 'Career: Senior Fullstack TypeScript Engineer | Remote',
          metaDescription: 'We are hiring a Senior Fullstack TypeScript Engineer to build modern Headless CMS architecture. Competitive global salary + equity.',
          focusKeyword: 'fullstack typescript engineer job',
          robots: 'index, follow',
          schemaType: 'Article'
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        publishedAt: new Date().toISOString()
      }
    ]
  },
  {
    id: 'tpl_faqs',
    name: 'FAQ & Help Center Accordion',
    indonesianName: 'Tanya Jawab & FAQ Pelanggan',
    slug: 'faqs-help',
    description: 'Frequently asked questions repository with category filtering, sort weights, and Google FAQ Schema support.',
    indonesianDescription: 'Koleksi pertanyaan dan jawaban sering diajukan untuk akordion website dan Schema FAQ Google.',
    category: 'Support',
    icon: 'HelpCircle',
    fields: [
      { id: 'f_title', name: 'Question (Pertanyaan)', key: 'title', type: 'text', required: true, isTitleField: true, placeholder: 'e.g. Can I connect this CMS to Next.js or Astro?' },
      { id: 'f_slug', name: 'Slug', key: 'slug', type: 'slug', required: true, placeholder: 'can-i-connect-to-nextjs-or-astro' },
      { id: 'f_category', name: 'FAQ Category', key: 'category', type: 'select', options: ['General & Architecture', 'Pricing & Licensing', 'API & Integration', 'Security & RBAC'], defaultValue: 'API & Integration' },
      { id: 'f_content', name: 'Answer (Jawaban dalam Markdown)', key: 'content', type: 'markdown', placeholder: 'Yes! You can fetch content via simple REST endpoints...' },
      { id: 'f_excerpt', name: 'Quick One-Line Answer', key: 'excerpt', type: 'textarea', placeholder: 'Short 1-sentence summary for search snippets...' },
      { id: 'f_sort', name: 'Display Order', key: 'sortOrder', type: 'number', defaultValue: 1 },
      { id: 'f_featured', name: 'Featured on Homepage', key: 'featured', type: 'boolean', defaultValue: true }
    ],
    seedItems: [
      {
        id: 'seed_faq_1',
        collectionSlug: 'faqs-help',
        status: 'published',
        slug: 'how-do-webhooks-revalidate-frontend',
        data: {
          title: 'How do webhooks automatically trigger on-demand revalidation in modern frontends?',
          category: 'API & Integration',
          excerpt: 'Webhooks send cryptographic HMAC SHA-256 POST requests on content create/update/delete events to purge CDN caches instantly.',
          content: `Our CMS triggers automated webhook deliveries whenever content transitions between statuses or is published.

### How it works:
1. When you save or publish an item, an event payload is signed with your secret key (\`x-cms-signature-256\`).
2. Your Next.js or Astro backend receives the payload at \`/api/revalidate\`.
3. It validates the cryptographic signature and calls \`revalidatePath()\` or \`revalidateTag()\`.
4. Your visitors instantly see the latest content without waiting for long build cycles!`,
          sortOrder: 1,
          featured: true
        },
        seo: {
          metaTitle: 'FAQ: How Webhooks Trigger On-Demand Revalidation',
          metaDescription: 'Learn how automated webhooks and HMAC SHA-256 signatures enable instant ISR cache invalidation for Next.js and Astro.',
          focusKeyword: 'webhook cache revalidation',
          robots: 'index, follow',
          schemaType: 'FAQPage'
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        publishedAt: new Date().toISOString()
      }
    ]
  },
  {
    id: 'tpl_team',
    name: 'Team Members & Leadership',
    indonesianName: 'Profil Tim & Pengurus',
    slug: 'team-roster',
    description: 'Company founders, executive leadership, advisors, departmental staff rosters, and social profiles.',
    indonesianDescription: 'Daftar pengurus, pimpinan eksekutif, dewan penasihat, dan profil staf perusahaan.',
    category: 'Company',
    icon: 'Users',
    fields: [
      { id: 'f_title', name: 'Full Name', key: 'title', type: 'text', required: true, isTitleField: true, placeholder: 'e.g. Raden Arya Wijaya' },
      { id: 'f_slug', name: 'Slug', key: 'slug', type: 'slug', required: true, placeholder: 'raden-arya-wijaya' },
      { id: 'f_role', name: 'Job Title / Role', key: 'roleTitle', type: 'text', placeholder: 'Head of Product Design' },
      { id: 'f_dept', name: 'Department', key: 'department', type: 'select', options: ['Executive Leadership', 'Product & Design', 'Engineering & Infra', 'Customer Success'], defaultValue: 'Executive Leadership' },
      { id: 'f_photo', name: 'Portrait Photo URL', key: 'photoUrl', type: 'image', placeholder: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=400' },
      { id: 'f_excerpt', name: 'Short Bio', key: 'excerpt', type: 'textarea', placeholder: '1-2 sentences summarizing experience and vision...' },
      { id: 'f_content', name: 'Full Biography & Highlights (Markdown)', key: 'content', type: 'markdown', placeholder: '## Background\nRaden brings over 12 years of experience...' },
      { id: 'f_email', name: 'Work Email', key: 'email', type: 'text', placeholder: 'arya@company.com' },
      { id: 'f_linkedin', name: 'LinkedIn / Social Link', key: 'linkedin', type: 'text', placeholder: 'https://linkedin.com/in/radenarya' },
      { id: 'f_order', name: 'Display Order Priority', key: 'orderPriority', type: 'number', defaultValue: 1 }
    ],
    seedItems: [
      {
        id: 'seed_team_1',
        collectionSlug: 'team-roster',
        status: 'published',
        slug: 'raden-arya-wijaya',
        data: {
          title: 'Raden Arya Wijaya',
          roleTitle: 'Co-Founder & Chief Product Officer',
          department: 'Executive Leadership',
          photoUrl: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?w=400',
          excerpt: 'Pioneering human-centered digital experiences and developer tooling with 12+ years of leadership across high-growth Southeast Asian tech companies.',
          content: `## Biography

Raden leads product architecture, UX design, and platform accessibility across all headless CMS initiatives.

Prior to co-founding the platform, he headed UX and design systems at prominent regional e-commerce ecosystems, where his design architectures served over 25 million monthly active users.`,
          email: 'arya@headlesscms.io',
          linkedin: 'https://linkedin.com/in/radenarya',
          orderPriority: 1
        },
        seo: {
          metaTitle: 'Raden Arya Wijaya | Co-Founder & Chief Product Officer',
          metaDescription: 'Profile and executive background of Raden Arya Wijaya, Co-Founder and Chief Product Officer.',
          focusKeyword: 'raden arya wijaya product officer',
          robots: 'index, follow',
          schemaType: 'Article'
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        publishedAt: new Date().toISOString()
      }
    ]
  },
  {
    id: 'tpl_portfolio',
    name: 'Portfolio & Project Showcases',
    indonesianName: 'Portofolio & Studi Proyek',
    slug: 'portfolio-projects',
    description: 'Design and engineering case studies, live demo URLs, tech stack tags, client credits, and project galleries.',
    indonesianDescription: 'Studi kasus desain dan rekayasa perangkat lunak, link demo langsung, daftar teknologi, dan galeri proyek.',
    category: 'Editorial',
    icon: 'Layers',
    fields: [
      { id: 'f_title', name: 'Project Title', key: 'title', type: 'text', required: true, isTitleField: true, placeholder: 'e.g. Fintech Mobile App Redesign & Design System' },
      { id: 'f_slug', name: 'Slug', key: 'slug', type: 'slug', required: true, placeholder: 'fintech-mobile-app-redesign' },
      { id: 'f_client', name: 'Client Name / Organization', key: 'client', type: 'text', placeholder: 'Aether Financial Labs' },
      { id: 'f_year', name: 'Completion Year', key: 'year', type: 'number', defaultValue: 2026 },
      { id: 'f_category', name: 'Discipline Category', key: 'category', type: 'select', options: ['Design System', 'Mobile App', 'Cloud Infrastructure', 'Web Platform', 'AI Integration'], defaultValue: 'Web Platform' },
      { id: 'f_thumbnail', name: 'Cover Mockup Image', key: 'coverImage', type: 'image', placeholder: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=800' },
      { id: 'f_demoUrl', name: 'Live Showcase / Demo Link', key: 'demoUrl', type: 'text', placeholder: 'https://preview.project.com' },
      { id: 'f_techStack', name: 'Tech Stack (Comma Separated)', key: 'techStack', type: 'text', defaultValue: 'React, Next.js, Tailwind, TypeScript, Headless CMS' },
      { id: 'f_excerpt', name: 'Executive Summary', key: 'excerpt', type: 'textarea', placeholder: 'High-level business outcomes and technical impact...' },
      { id: 'f_content', name: 'Full Case Study & Architecture (Markdown)', key: 'content', type: 'markdown', placeholder: '## The Challenge\n\nExplain the business context and technical requirements...' },
      { id: 'f_isFeatured', name: 'Showcase in Hero Spotlight', key: 'isFeatured', type: 'boolean', defaultValue: true }
    ],
    seedItems: [
      {
        id: 'seed_port_1',
        collectionSlug: 'portfolio-projects',
        status: 'published',
        slug: 'fintech-mobile-app-redesign',
        data: {
          title: 'Fintech Mobile Banking & Global Payment Gateway',
          client: 'Aether Financial Labs',
          year: 2026,
          category: 'Web Platform',
          coverImage: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=800',
          demoUrl: 'https://demo.aetherpay.io',
          techStack: 'React 19, TypeScript, Tailwind CSS, Directus API, Edge Workers',
          excerpt: 'Architecting a real-time cross-border currency conversion hub handling $4.2M daily transaction volume with sub-100ms API response latency.',
          content: `## The Objective
Aether Financial required a headless publishing pipeline allowing their financial operations squad to publish localized fee schedules, dynamic currency charts, and API compliance reports without redeploying microservices.

### Solutions Delivered
1. **Dynamic Content Models**: Configured custom Headless CMS schemas with type-safe REST payloads.
2. **Automated On-Demand ISR**: Webhooks trigger instant edge-node cache refreshes whenever market regulations update.
3. **Audited Security**: Strictly compliant RBAC policies ensuring marketing editors cannot alter core compliance terms.`,
          isFeatured: true
        },
        seo: {
          metaTitle: 'Case Study: Aether Financial Cross-Border Payment Hub',
          metaDescription: 'Read how Aether Financial achieved sub-100ms API responses and effortless publishing using modern Headless CMS architecture.',
          focusKeyword: 'fintech headless cms case study',
          robots: 'index, follow',
          schemaType: 'Article'
        },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        publishedAt: new Date().toISOString()
      }
    ]
  }
];
