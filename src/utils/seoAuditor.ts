import { ContentItem, SeoAuditResult } from '../types';
import { fieldText } from './fieldValue';

export function runSeoAudit(item: ContentItem, contentText: string = ''): SeoAuditResult {
  const checks: SeoAuditResult['checks'] = [];
  const seo = item.seo || { metaTitle: '', metaDescription: '', focusKeyword: '' };
  const title = (seo.metaTitle || fieldText(item.data?.title) || fieldText(item.data?.name)).trim();
  const desc = (seo.metaDescription || fieldText(item.data?.excerpt) || fieldText(item.data?.summary)).trim();
  const keyword = (seo.focusKeyword || '').trim().toLowerCase();
  const slug = (item.slug || '').trim().toLowerCase();
  const bodyText = (contentText || fieldText(item.data?.content) || fieldText(item.data?.description)).toLowerCase();

  // 1. Meta Title Length
  if (!title) {
    checks.push({
      id: 'title_missing',
      label: 'Meta Title',
      passed: false,
      status: 'bad',
      message: 'Title is empty. Add an engaging SEO title.'
    });
  } else if (title.length >= 45 && title.length <= 65) {
    checks.push({
      id: 'title_length',
      label: 'Meta Title Length',
      passed: true,
      status: 'good',
      message: `Optimal length (${title.length}/60 characters). Will display cleanly in Google search.`
    });
  } else if (title.length > 65) {
    checks.push({
      id: 'title_length',
      label: 'Meta Title Length',
      passed: false,
      status: 'warning',
      message: `Too long (${title.length}/60 chars). Google may truncate the ending with "...".`
    });
  } else {
    checks.push({
      id: 'title_length',
      label: 'Meta Title Length',
      passed: false,
      status: 'warning',
      message: `Too short (${title.length}/60 chars). Consider expanding to 45-60 characters.`
    });
  }

  // 2. Meta Description Length
  if (!desc) {
    checks.push({
      id: 'desc_missing',
      label: 'Meta Description',
      passed: false,
      status: 'bad',
      message: 'Meta description is missing. Google will generate an arbitrary snippet.'
    });
  } else if (desc.length >= 120 && desc.length <= 165) {
    checks.push({
      id: 'desc_length',
      label: 'Meta Description Length',
      passed: true,
      status: 'good',
      message: `Ideal length (${desc.length}/160 characters). Rich and informative snippet.`
    });
  } else if (desc.length > 165) {
    checks.push({
      id: 'desc_length',
      label: 'Meta Description Length',
      passed: false,
      status: 'warning',
      message: `Slightly long (${desc.length}/160 chars). May be truncated on mobile viewports.`
    });
  } else {
    checks.push({
      id: 'desc_length',
      label: 'Meta Description Length',
      passed: false,
      status: 'warning',
      message: `Short description (${desc.length}/160 chars). Aim for 120-160 chars for high CTR.`
    });
  }

  // 3. Focus Keyword Defined
  if (!keyword) {
    checks.push({
      id: 'keyword_defined',
      label: 'Focus Keyword',
      passed: false,
      status: 'bad',
      message: 'No focus keyword defined. Set a primary search term.'
    });
  } else {
    checks.push({
      id: 'keyword_defined',
      label: 'Focus Keyword',
      passed: true,
      status: 'good',
      message: `Targeting keyword: "${keyword}"`
    });

    // 4. Keyword in Title
    const titleLower = title.toLowerCase();
    if (titleLower.includes(keyword)) {
      checks.push({
        id: 'keyword_in_title',
        label: 'Keyword in Title',
        passed: true,
        status: 'good',
        message: 'Primary keyword found in meta title.'
      });
    } else {
      checks.push({
        id: 'keyword_in_title',
        label: 'Keyword in Title',
        passed: false,
        status: 'warning',
        message: `Keyword "${keyword}" is missing from the title.`
      });
    }

    // 5. Keyword in Meta Description
    const descLower = desc.toLowerCase();
    if (descLower.includes(keyword)) {
      checks.push({
        id: 'keyword_in_desc',
        label: 'Keyword in Description',
        passed: true,
        status: 'good',
        message: 'Primary keyword found in meta description.'
      });
    } else {
      checks.push({
        id: 'keyword_in_desc',
        label: 'Keyword in Description',
        passed: false,
        status: 'warning',
        message: `Keyword "${keyword}" is missing from the meta description.`
      });
    }

    // 6. Keyword in Slug
    const slugClean = slug.replace(/-/g, ' ');
    if (slugClean.includes(keyword) || slug.includes(keyword.replace(/\s+/g, '-'))) {
      checks.push({
        id: 'keyword_in_slug',
        label: 'Keyword in URL Slug',
        passed: true,
        status: 'good',
        message: 'Clean SEO-friendly URL slug containing the target keyword.'
      });
    } else {
      checks.push({
        id: 'keyword_in_slug',
        label: 'Keyword in URL Slug',
        passed: false,
        status: 'warning',
        message: 'URL slug does not include the primary keyword.'
      });
    }

    // 7. Keyword in Body Content
    if (bodyText) {
      const occurrences = (bodyText.match(new RegExp(keyword.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g')) || []).length;
      if (occurrences >= 1) {
        checks.push({
          id: 'keyword_in_body',
          label: 'Keyword in Body Content',
          passed: true,
          status: 'good',
          message: `Keyword appears ${occurrences} time(s) across the body content.`
        });
      } else {
        checks.push({
          id: 'keyword_in_body',
          label: 'Keyword in Body Content',
          passed: false,
          status: 'warning',
          message: 'Target keyword was not found in the body text.'
        });
      }
    }
  }

  // 8. Word Count Check
  const wordCount = bodyText ? bodyText.split(/\s+/).filter(Boolean).length : 0;
  if (wordCount >= 250) {
    checks.push({
      id: 'word_count',
      label: 'Content Depth',
      passed: true,
      status: 'good',
      message: `Solid content depth (${wordCount} words). Meets in-depth search criteria.`
    });
  } else if (wordCount > 50) {
    checks.push({
      id: 'word_count',
      label: 'Content Depth',
      passed: false,
      status: 'warning',
      message: `Moderate content (${wordCount} words). Consider adding more details.`
    });
  } else {
    checks.push({
      id: 'word_count',
      label: 'Content Depth',
      passed: false,
      status: 'warning',
      message: `Thin content (${wordCount} words). Add substantial information for search ranking.`
    });
  }

  // 9. Structured Data (Schema.org)
  if (seo.schemaJsonLd) {
    try {
      JSON.parse(seo.schemaJsonLd);
      checks.push({
        id: 'schema_markup',
        label: 'Structured Data (Schema.org)',
        passed: true,
        status: 'good',
        message: 'Valid JSON-LD schema ready for Google Rich Snippets.'
      });
    } catch {
      checks.push({
        id: 'schema_markup',
        label: 'Structured Data (Schema.org)',
        passed: false,
        status: 'bad',
        message: 'Schema JSON-LD contains syntax errors.'
      });
    }
  } else {
    checks.push({
      id: 'schema_markup',
      label: 'Structured Data (Schema.org)',
      passed: false,
      status: 'warning',
      message: 'No Schema.org markup defined yet. Click "Generate Schema" to create.'
    });
  }

  // 10. Canonical & Robots
  if (seo.canonicalUrl) {
    checks.push({
      id: 'canonical_url',
      label: 'Canonical Tag',
      passed: true,
      status: 'good',
      message: 'Canonical URL defined to prevent duplicate content penalties.'
    });
  } else {
    checks.push({
      id: 'canonical_url',
      label: 'Canonical Tag',
      passed: false,
      status: 'warning',
      message: 'Canonical URL not specified (recommended for cross-domain syndication).'
    });
  }

  // Calculate score
  const totalWeight = checks.length;
  let passedWeight = 0;
  checks.forEach(c => {
    if (c.status === 'good') passedWeight += 1;
    else if (c.status === 'warning') passedWeight += 0.5;
  });

  const score = Math.round((passedWeight / totalWeight) * 100);

  return {
    score,
    checks
  };
}
