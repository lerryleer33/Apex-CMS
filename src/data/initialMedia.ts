import { MediaAsset } from '../types';

export const INITIAL_MEDIA_ASSETS: MediaAsset[] = [
  {
    id: 'media_srv_01',
    filename: 'datacenter-server-cloud-infrastructure.jpg',
    title: 'Cloud Data Center Server Rack Cluster',
    altText: 'Blue illuminated server racks in high-speed enterprise cloud datacenter',
    caption: 'Modern Tier-4 cloud infrastructure powering global edge content delivery networks.',
    url: 'https://images.unsplash.com/photo-1558494949-ef010cbdcc31?w=1920&q=80&auto=format',
    thumbnailUrl: 'https://images.unsplash.com/photo-1558494949-ef010cbdcc31?w=400&q=70&auto=format',
    mimeType: 'image/jpeg',
    size: 492150, // 480 KB
    width: 1920,
    height: 1080,
    aspectRatio: '16:9',
    format: 'jpeg',
    folder: 'articles',
    tags: ['cloud', 'server', 'datacenter', 'infrastructure', 'devops'],
    webpSavings: {
      originalBytes: 492150,
      estimatedWebpBytes: 245000,
      savingsBytes: 247150,
      savingsPercentage: 50,
      recommendationMessage: 'WebP conversion will save ~50% (247 KB). Recommended for hero LCP optimization.'
    },
    uploadedAt: '2026-03-01T09:30:00Z',
    uploadedBy: 'Elena Rostova',
    usedInCount: 2
  },
  {
    id: 'media_code_02',
    filename: 'react-nextjs-code-laptop-workspace.png',
    title: 'Next.js TypeScript Code Editor Screen',
    altText: 'Dark theme code editor on MacBook displaying TypeScript REST API schema',
    caption: 'Clean developer workflow with automated SEO pipeline and type-safe schemas.',
    url: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=1600&q=80&auto=format',
    thumbnailUrl: 'https://images.unsplash.com/photo-1555066931-4365d14bab8c?w=400&q=70&auto=format',
    mimeType: 'image/png',
    size: 1258400, // 1.2 MB
    width: 2400,
    height: 1600,
    aspectRatio: '3:2',
    format: 'png',
    folder: 'articles',
    tags: ['code', 'developer', 'react', 'nextjs', 'typescript'],
    webpSavings: {
      originalBytes: 1258400,
      estimatedWebpBytes: 375000,
      savingsBytes: 883400,
      savingsPercentage: 70,
      recommendationMessage: 'PNG photographic images are heavy. Converting to WebP saves ~70% (883 KB) with zero noticeable artifacting.'
    },
    uploadedAt: '2026-03-02T14:15:00Z',
    uploadedBy: 'Alex Rivera',
    usedInCount: 1
  },
  {
    id: 'media_prod_03',
    filename: 'ergonomic-mechanical-keyboard-studio.webp',
    title: 'Custom Wireless Mechanical Keyboard (WebP Optimized)',
    altText: 'Matte dark gray mechanical keyboard with programmable rotary dial on minimalist wooden desk',
    caption: 'Studio product photography optimized in WebP format for fast e-commerce catalog rendering.',
    url: 'https://images.unsplash.com/photo-1587829741301-dc798b83add3?w=1200&q=80&auto=format&fm=webp',
    thumbnailUrl: 'https://images.unsplash.com/photo-1587829741301-dc798b83add3?w=400&q=70&auto=format&fm=webp',
    mimeType: 'image/webp',
    size: 118420, // 115 KB
    width: 1200,
    height: 800,
    aspectRatio: '3:2',
    format: 'webp',
    folder: 'products',
    tags: ['product', 'hardware', 'keyboard', 'ecommerce', 'gadget'],
    isWebpConverted: true,
    uploadedAt: '2026-03-03T11:00:00Z',
    uploadedBy: 'Alex Rivera',
    usedInCount: 3
  },
  {
    id: 'media_desk_04',
    filename: 'minimalist-creative-workspace-setup.jpg',
    title: 'Minimalist Workspace Setup for Content Creators',
    altText: '', // Intentionally blank to showcase SEO Alt-Text audit warning & AI generator!
    caption: 'Dual screen setup with natural ambient lighting and acoustic panels.',
    url: 'https://images.unsplash.com/photo-1498050108023-c5249f4df085?w=1600&q=80&auto=format',
    thumbnailUrl: 'https://images.unsplash.com/photo-1498050108023-c5249f4df085?w=400&q=70&auto=format',
    mimeType: 'image/jpeg',
    size: 342100, // 334 KB
    width: 1600,
    height: 1067,
    aspectRatio: '3:2',
    format: 'jpeg',
    folder: 'banners',
    tags: ['workspace', 'desk', 'productivity', 'design'],
    webpSavings: {
      originalBytes: 342100,
      estimatedWebpBytes: 175000,
      savingsBytes: 167100,
      savingsPercentage: 49,
      recommendationMessage: 'WebP conversion can cut download time in half for mobile viewers.'
    },
    uploadedAt: '2026-03-04T16:20:00Z',
    uploadedBy: 'Elena Rostova',
    usedInCount: 0
  },
  {
    id: 'media_sound_05',
    filename: 'wireless-audiophile-headphones-lifestyle.jpg',
    title: 'Studio Monitor Noise-Cancelling Headphones',
    altText: 'Over-ear premium matte black headphones positioned beside a vintage audio amplifier',
    caption: 'Flagship audiophile gear ready for high-fidelity audio reviews.',
    url: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=1200&q=80&auto=format',
    thumbnailUrl: 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=400&q=70&auto=format',
    mimeType: 'image/jpeg',
    size: 285400, // 278 KB
    width: 1200,
    height: 800,
    aspectRatio: '3:2',
    format: 'jpeg',
    folder: 'products',
    tags: ['audio', 'headphones', 'music', 'lifestyle'],
    webpSavings: {
      originalBytes: 285400,
      estimatedWebpBytes: 145000,
      savingsBytes: 140400,
      savingsPercentage: 49,
      recommendationMessage: 'Convert to WebP to improve Product Schema rich snippet image performance.'
    },
    uploadedAt: '2026-03-05T08:45:00Z',
    uploadedBy: 'Elena Rostova',
    usedInCount: 1
  },
  {
    id: 'media_vec_06',
    filename: 'apex-cms-symbol-vector.svg',
    title: 'Apex CMS Vector Symbol Logo',
    altText: 'Geometric layered polygon icon in gradient purple and indigo representing headless architecture',
    caption: 'Scalable SVG vector icon asset used across navbar and documentation portals.',
    url: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=800&q=80&auto=format',
    thumbnailUrl: 'https://images.unsplash.com/photo-1618005182384-a83a8bd57fbe?w=400&q=70&auto=format',
    mimeType: 'image/svg+xml',
    size: 14200, // 14 KB
    width: 800,
    height: 800,
    aspectRatio: '1:1',
    format: 'svg',
    folder: 'general',
    tags: ['logo', 'vector', 'branding', 'identity', 'icon'],
    uploadedAt: '2026-02-15T10:00:00Z',
    uploadedBy: 'Alex Rivera',
    usedInCount: 4
  }
];
