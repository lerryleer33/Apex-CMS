import React, { useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, X } from 'lucide-react';

/**
 * Multi-select tag picker for JSON-array fields (tech tags and friends).
 * Editors pick from suggestions or type their own; the stored value stays a
 * plain JSON array of strings, exactly what the field already held.
 */

export const TECH_SUGGESTIONS = [
  // Frontend
  'Next.js', 'React', 'Vue.js', 'Nuxt', 'Angular', 'Svelte', 'Astro', 'TypeScript',
  'JavaScript', 'Tailwind CSS', 'Bootstrap', 'Sass', 'Vite', 'Webpack', 'Redux',
  'Zustand', 'React Query', 'Framer Motion', 'Three.js', 'HTML5', 'CSS3',
  // Mobile
  'React Native', 'Expo', 'Flutter', 'Kotlin', 'Swift', 'Dart', 'Ionic',
  // Backend
  'Node.js', 'Express', 'NestJS', 'Go', 'Gin', 'Python', 'Django', 'FastAPI',
  'Laravel', 'PHP', 'Ruby on Rails', 'Java', 'Spring Boot', '.NET', 'Rust',
  'GraphQL', 'REST API', 'gRPC', 'WebSocket',
  // Database & storage
  'PostgreSQL', 'MySQL', 'MariaDB', 'SQLite', 'MongoDB', 'Redis', 'Supabase',
  'Firebase', 'Prisma', 'Drizzle', 'Elasticsearch', 'MinIO', 'S3',
  // CMS & commerce
  'WordPress', 'WooCommerce', 'Shopify', 'Strapi', 'Directus', 'Payload CMS',
  'Sanity', 'Contentful', 'Headless CMS',
  // Cloud & DevOps
  'Docker', 'Kubernetes', 'Dokploy', 'Vercel', 'Netlify', 'Cloudflare', 'AWS',
  'Google Cloud', 'Azure', 'DigitalOcean', 'Hostinger', 'Nginx', 'Traefik',
  'GitHub Actions', 'CI/CD', 'Linux', 'Ubuntu', 'Tailscale',
  // AI & data
  'OpenAI', 'Gemini', 'Claude', 'Cloudflare Workers AI', 'Ollama', 'LangChain',
  'TensorFlow', 'PyTorch', 'Pandas',
  // Payments & services
  'Midtrans', 'Xendit', 'DOKU', 'Stripe', 'PayPal', 'Resend', 'Twilio',
  'WhatsApp API', 'Google Maps API',
  // Design & tools
  'Figma', 'Photoshop', 'Illustrator', 'Blender', 'Git', 'GitHub', 'Postman',
  // General
  'SEO', 'PWA', 'E-commerce', 'POS', 'HRIS', 'ERP', 'CRM', 'Dashboard',
  'Landing Page', 'Company Profile', 'Multi-tenant SaaS',
];

interface TagPickerProps {
  value: string[];
  onChange: (tags: string[]) => void;
  placeholder?: string;
}

export const TagPicker: React.FC<TagPickerProps> = ({ value, onChange, placeholder }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const selected = useMemo(() => new Set(value.map(t => t.toLowerCase())), [value]);
  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return TECH_SUGGESTIONS.filter(t => !q || t.toLowerCase().includes(q));
  }, [query]);
  const custom = query.trim();
  const showCustom = custom !== '' && !TECH_SUGGESTIONS.some(t => t.toLowerCase() === custom.toLowerCase())
    && !selected.has(custom.toLowerCase());

  const toggle = (tag: string) => {
    if (selected.has(tag.toLowerCase())) {
      onChange(value.filter(t => t.toLowerCase() !== tag.toLowerCase()));
    } else {
      onChange([...value, tag]);
    }
  };
  const addCustom = () => {
    if (!showCustom) return;
    onChange([...value, custom]);
    setQuery('');
  };

  return (
    <div className="relative">
      <div
        className="flex flex-wrap items-center gap-1.5 w-full bg-paper/50 border border-rule p-2 focus-within:border-accent cursor-text"
        onClick={() => { setOpen(true); inputRef.current?.focus(); }}
      >
        {value.map(tag => (
          <span key={tag} className="flex items-center gap-1 bg-ink text-paper text-[11px] font-medium px-2 py-0.5">
            {tag}
            <button
              type="button"
              aria-label={`Hapus ${tag}`}
              onClick={(e) => { e.stopPropagation(); toggle(tag); }}
              className="hover:text-accent cursor-pointer"
            >
              <X className="w-3 h-3" />
            </button>
          </span>
        ))}
        <input
          ref={inputRef}
          value={query}
          onChange={(e) => { setQuery(e.target.value); setOpen(true); }}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ',') { e.preventDefault(); addCustom(); }
            if (e.key === 'Backspace' && query === '' && value.length > 0) {
              onChange(value.slice(0, -1));
            }
            if (e.key === 'Escape') setOpen(false);
          }}
          placeholder={value.length === 0 ? (placeholder || 'Pilih atau ketik tag…') : ''}
          className="flex-1 min-w-32 bg-transparent text-xs text-ink outline-none py-1"
        />
        <ChevronDown className={`w-4 h-4 text-ink-faint shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </div>

      {open && (
        <>
          <div className="fixed inset-0 z-10" onClick={() => setOpen(false)} />
          <div className="absolute z-20 mt-1 w-full max-h-64 overflow-y-auto bg-paper border border-rule shadow-lg">
            {showCustom && (
              <button
                type="button"
                onClick={addCustom}
                className="flex items-center gap-2 w-full text-left text-xs text-ink px-3 py-2 hover:bg-wash cursor-pointer border-b border-rule"
              >
                <Plus className="w-3.5 h-3.5 text-accent" />
                Tambah “{custom}”
              </button>
            )}
            {matches.length === 0 && !showCustom && (
              <p className="text-xs text-ink-faint px-3 py-2">Tidak ada saran yang cocok.</p>
            )}
            <div className="grid grid-cols-2 sm:grid-cols-3">
              {matches.map(tag => {
                const active = selected.has(tag.toLowerCase());
                return (
                  <button
                    key={tag}
                    type="button"
                    onClick={() => toggle(tag)}
                    className={`flex items-center gap-1.5 text-left text-xs px-3 py-2 cursor-pointer hover:bg-wash ${active ? 'text-ink font-semibold' : 'text-ink-soft'}`}
                  >
                    <span className={`w-3.5 h-3.5 shrink-0 border flex items-center justify-center ${active ? 'bg-accent border-accent text-paper' : 'border-rule'}`}>
                      {active && <Check className="w-2.5 h-2.5" />}
                    </span>
                    {tag}
                  </button>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
};

/** Reads a stored JSON-array field value as a list of tag strings. */
export function tagList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === 'string');
  if (typeof value === 'string' && value.trim().startsWith('[')) {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed.filter((v): v is string => typeof v === 'string');
    } catch { /* fall through to empty */ }
  }
  return [];
}
