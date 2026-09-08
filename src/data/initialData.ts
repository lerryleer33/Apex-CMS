import { CollectionSchema, ContentItem } from '../types';

export const INITIAL_COLLECTIONS: CollectionSchema[] = [
  {
    id: 'col_articles',
    name: 'Articles & Posts',
    slug: 'articles',
    description: 'SEO-optimized blog articles and editorial content',
    icon: 'FileText',
    createdAt: '2026-01-10T08:00:00Z',
    updatedAt: '2026-03-01T10:00:00Z',
    fields: [
      { id: 'f_title', name: 'Title', key: 'title', type: 'text', required: true, isTitleField: true, placeholder: 'Enter article headline...' },
      { id: 'f_slug', name: 'Slug', key: 'slug', type: 'slug', required: true, placeholder: 'article-url-slug' },
      { id: 'f_category', name: 'Category', key: 'category', type: 'select', options: ['Engineering', 'Design', 'SEO & Marketing', 'Product'], defaultValue: 'Engineering' },
      { id: 'f_cover', name: 'Cover Image URL', key: 'coverImage', type: 'image', placeholder: 'https://images.unsplash.com/...' },
      { id: 'f_excerpt', name: 'Excerpt', key: 'excerpt', type: 'textarea', placeholder: 'Brief summary for previews and social feeds...' },
      { id: 'f_content', name: 'Content (Markdown)', key: 'content', type: 'markdown', placeholder: '# Write your article in Markdown...' },
      { id: 'f_author', name: 'Author', key: 'author', type: 'text', defaultValue: 'Lerry Lee' },
      { id: 'f_featured', name: 'Featured Story', key: 'featured', type: 'boolean', defaultValue: false },
      { id: 'f_readTime', name: 'Read Time (minutes)', key: 'readTime', type: 'number', defaultValue: 5 }
    ]
  },
  {
    id: 'col_products',
    name: 'Products & Services',
    slug: 'products',
    description: 'Catalog items with structured product data for Google Merchant and rich snippets',
    icon: 'ShoppingBag',
    createdAt: '2026-01-15T09:00:00Z',
    updatedAt: '2026-02-20T11:30:00Z',
    fields: [
      { id: 'p_name', name: 'Product Name', key: 'name', type: 'text', required: true, isTitleField: true },
      { id: 'p_slug', name: 'Slug', key: 'slug', type: 'slug', required: true },
      { id: 'p_price', name: 'Price (USD)', key: 'price', type: 'number', required: true, defaultValue: 49 },
      { id: 'p_currency', name: 'Currency', key: 'currency', type: 'select', options: ['USD', 'EUR', 'IDR', 'SGD'], defaultValue: 'USD' },
      { id: 'p_image', name: 'Product Image', key: 'image', type: 'image' },
      { id: 'p_summary', name: 'Short Description', key: 'summary', type: 'textarea' },
      { id: 'p_inStock', name: 'In Stock', key: 'inStock', type: 'boolean', defaultValue: true }
    ]
  },
  {
    id: 'col_categories',
    name: 'Categories',
    slug: 'categories',
    description: 'Taxonomy and classification for content',
    icon: 'Tag',
    createdAt: '2026-01-12T07:00:00Z',
    updatedAt: '2026-01-12T07:00:00Z',
    fields: [
      { id: 'c_name', name: 'Category Name', key: 'name', type: 'text', required: true, isTitleField: true },
      { id: 'c_slug', name: 'Slug', key: 'slug', type: 'slug', required: true },
      { id: 'c_desc', name: 'Description', key: 'description', type: 'textarea' }
    ]
  }
];

export const INITIAL_CONTENT_ITEMS: ContentItem[] = [
  {
    id: 'art_1',
    collectionSlug: 'articles',
    status: 'published',
    slug: 'panduan-lengkap-headless-cms-seo-friendly-modern',
    createdAt: '2026-03-01T10:00:00Z',
    updatedAt: '2026-03-05T14:20:00Z',
    publishedAt: '2026-03-05T14:30:00Z',
    data: {
      title: 'Panduan Lengkap Membangun Headless CMS Modern & SEO-Friendly',
      slug: 'panduan-lengkap-headless-cms-seo-friendly-modern',
      category: 'SEO & Marketing',
      coverImage: 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=1200&auto=format&fit=crop&q=80',
      excerpt: 'Pelajari arsitektur headless CMS modern yang memberikan kecepatan API instan, fleksibilitas schema, dan optimasi SEO teknis sempurna untuk Google.',
      content: `## Mengapa Memilih Headless CMS Modern?

Headless CMS memisahkan lapisan konten (*backend*) dari lapisan tampilan (*frontend*). Tidak seperti CMS tradisional yang kaku, arsitektur headless memungkinkan pengembang menghubungkan konten ke berbagai platform seperti Next.js, Astro, aplikasi seluler, maupun IoT display melalui REST API berkecepatan tinggi.

### Keunggulan untuk SEO Modern

1. **Kecepatan Muat Ekstrem**: Dengan framework modern seperti Astro atau Next.js SSG, halaman dapat dimuat di bawah 0.5 detik, menghasilkan skor Core Web Vitals 100/100.
2. **Metadata Granular**: Setiap entri memiliki kontrol penuh atas Canonical URL, OpenGraph tags, dan Robots directives.
3. **Structured Data Otomatis**: Schema.org JSON-LD disematkan langsung untuk memicu Google Rich Results.

\`\`\`json
{
  "@context": "https://schema.org",
  "@type": "Article",
  "headline": "Panduan Lengkap Membangun Headless CMS Modern",
  "author": "Lerry Lee"
}
\`\`\`

### Kesimpulan
Dengan arsitektur headless, tim pemasaran dapat fokus membuat konten yang menarik sementara tim teknis mengontrol performa SEO dan pengalaman pengguna secara mutlak.`,
      author: 'Lerry Lee',
      featured: true,
      readTime: 6
    },
    seo: {
      metaTitle: 'Panduan Lengkap Headless CMS Modern & SEO Friendly (2026)',
      metaDescription: 'Pelajari arsitektur headless CMS modern dengan REST API berkecepatan tinggi, optimasi Core Web Vitals, dan integrasi schema.org JSON-LD otomatis.',
      focusKeyword: 'Headless CMS modern',
      canonicalUrl: 'https://mysite.com/blog/panduan-lengkap-headless-cms-seo-friendly-modern',
      ogImage: 'https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=1200&auto=format&fit=crop&q=80',
      ogTitle: 'Panduan Lengkap Headless CMS Modern & SEO Friendly (2026)',
      ogDescription: 'Pelajari arsitektur headless CMS modern dengan REST API berkecepatan tinggi dan optimasi Core Web Vitals.',
      robots: 'index, follow',
      schemaType: 'Article',
      schemaJsonLd: JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Article",
        "headline": "Panduan Lengkap Membangun Headless CMS Modern & SEO-Friendly",
        "image": "https://images.unsplash.com/photo-1460925895917-afdab827c52f?w=1200&auto=format&fit=crop&q=80",
        "author": { "@type": "Person", "name": "Lerry Lee" },
        "datePublished": "2026-03-05T14:30:00Z"
      }, null, 2)
    }
  },
  {
    id: 'art_2',
    collectionSlug: 'articles',
    status: 'published',
    slug: 'optimasi-core-web-vitals-dengan-nextjs-dan-directus-api',
    createdAt: '2026-02-14T09:15:00Z',
    updatedAt: '2026-02-18T16:45:00Z',
    publishedAt: '2026-02-18T17:00:00Z',
    data: {
      title: 'Optimasi Core Web Vitals Menggunakan Next.js dan REST API Headless',
      slug: 'optimasi-core-web-vitals-dengan-nextjs-dan-directus-api',
      category: 'Engineering',
      coverImage: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=1200&auto=format&fit=crop&q=80',
      excerpt: 'Strategi caching, ISR (Incremental Static Regeneration), dan optimasi gambar untuk mencapai ranking Google teratas.',
      content: `## Mengoptimalkan LCP, INP, dan CLS

Google menjadikan Core Web Vitals sebagai faktor peringkat resmi. Dalam arsitektur headless, komunikasi API antara server dan frontend memainkan peranan penting.

### 1. Incremental Static Regeneration (ISR)
Gunakan caching revalidasi untuk menyajikan HTML statis tanpa membebani server backend setiap kali pengunjung datang:

\`\`\`typescript
export async function getStaticProps() {
  const res = await fetch('https://cms.example.com/api/content/articles?status=published');
  const articles = await res.json();
  return { props: { articles }, revalidate: 60 };
}
\`\`\`

### 2. Layout Stability (CLS)
Pastikan gambar artikel selalu menyertakan rasio dimensi eksplisit untuk mencegah pergeseran layout mendadak.`,
      author: 'Lerry Lee',
      featured: false,
      readTime: 4
    },
    seo: {
      metaTitle: 'Optimasi Core Web Vitals dengan Next.js & Headless API',
      metaDescription: 'Cara praktis meraih skor Core Web Vitals sempurna (100) menggunakan Next.js dan headless CMS REST endpoints.',
      focusKeyword: 'Core Web Vitals',
      canonicalUrl: 'https://mysite.com/blog/optimasi-core-web-vitals-dengan-nextjs-dan-directus-api',
      ogImage: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=1200&auto=format&fit=crop&q=80',
      robots: 'index, follow',
      schemaType: 'Article'
    }
  },
  {
    id: 'art_3',
    collectionSlug: 'articles',
    status: 'draft',
    slug: 'tren-ai-dalam-pembuatan-konten-seo-2026',
    createdAt: '2026-03-07T11:00:00Z',
    updatedAt: '2026-03-07T11:45:00Z',
    data: {
      title: 'Evolusi AI & Search Intent di Era Gemini dan Search Generative Experience',
      slug: 'tren-ai-dalam-pembuatan-konten-seo-2026',
      category: 'Product',
      coverImage: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=1200&auto=format&fit=crop&q=80',
      excerpt: 'Bagaimana cara menyeimbangkan asistensi AI dengan keaslian pengalaman pengguna (E-E-A-T) untuk mendominasi hasil pencarian.',
      content: `## Memahami Google E-E-A-T di Era AI

Experience, Expertise, Authoritativeness, and Trustworthiness (E-E-A-T) tetap menjadi pedoman utama mesin pencari. Penggunaan AI untuk menyusun kerangka meta description dan structured data sangat membantu kecepatan produksi tim, asalkan isi konten tetap diverifikasi dan memiliki wawasan mendalam.`,
      author: 'Lerry Lee',
      featured: false,
      readTime: 3
    },
    seo: {
      metaTitle: 'Evolusi AI & Search Intent 2026 | Headless CMS Insights',
      metaDescription: 'Menyeimbangkan kecerdasan buatan dan pedoman Google E-E-A-T untuk menghasilkan konten berkualitas tinggi.',
      focusKeyword: 'Search Generative Experience',
      robots: 'noindex, nofollow',
      schemaType: 'Article'
    }
  },
  {
    id: 'prod_1',
    collectionSlug: 'products',
    status: 'published',
    slug: 'headless-cms-pro-license',
    createdAt: '2026-02-01T10:00:00Z',
    updatedAt: '2026-02-01T10:00:00Z',
    publishedAt: '2026-02-01T10:00:00Z',
    data: {
      name: 'Headless CMS Enterprise Suite',
      slug: 'headless-cms-pro-license',
      price: 199,
      currency: 'USD',
      image: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=800&auto=format&fit=crop&q=80',
      summary: 'Lisensi tahunan lengkap dengan API rate limit tinggi, live SEO audit, dan multi-channel webhook triggers.',
      inStock: true
    },
    seo: {
      metaTitle: 'Headless CMS Enterprise Suite - High Performance API',
      metaDescription: 'Tingkatkan performa portal berita dan e-commerce Anda dengan headless CMS enterprise super cepat dan SEO-friendly.',
      focusKeyword: 'Enterprise CMS',
      canonicalUrl: 'https://mysite.com/products/headless-cms-pro-license',
      robots: 'index, follow',
      schemaType: 'Product',
      schemaJsonLd: JSON.stringify({
        "@context": "https://schema.org",
        "@type": "Product",
        "name": "Headless CMS Enterprise Suite",
        "image": "https://images.unsplash.com/photo-1551288049-bebda4e38f71?w=800&auto=format&fit=crop&q=80",
        "offers": {
          "@type": "Offer",
          "price": "199",
          "priceCurrency": "USD",
          "availability": "https://schema.org/InStock"
        }
      }, null, 2)
    }
  }
];
