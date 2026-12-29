package introspect

import (
	"regexp"
	"sort"
	"strings"
)

// Field type strings mirror the types the CMS schema accepts (store.FieldType).
// A unit test pins the two lists together so a rename there cannot silently
// break every generated schema.
const (
	TypeText     = "text"
	TypeTextarea = "textarea"
	TypeMarkdown = "markdown"
	TypeNumber   = "number"
	TypeBoolean  = "boolean"
	TypeDate     = "date"
	TypeSelect   = "select"
	TypeImage    = "image"
	TypeSlug     = "slug"
	TypeJSON     = "json"
	TypeRelation = "relation"
)

// AllowedFieldTypes is what a proposal — or an AI refinement — may emit.
var AllowedFieldTypes = []string{
	TypeText, TypeTextarea, TypeMarkdown, TypeNumber, TypeBoolean,
	TypeDate, TypeSelect, TypeImage, TypeSlug, TypeJSON, TypeRelation,
}

// IsAllowedFieldType reports whether t is a type the CMS understands.
func IsAllowedFieldType(t string) bool {
	for _, a := range AllowedFieldTypes {
		if a == t {
			return true
		}
	}
	return false
}

// fieldSpec is one CMS field the scanner knows how to recognise, together with
// the surface forms frontends use for it.
type fieldSpec struct {
	Key      string
	Name     string
	Type     string
	HelpText string
	Aliases  []string
	// Weak marks a generic word ("content", "date", "name") that also appears
	// constantly in unrelated JavaScript. It still counts as evidence, just
	// much less of it.
	Weak bool
}

// fieldLexicon maps the names frontends actually use — camelCase, snake_case,
// schema.org spellings — onto a CMS field. Adding an entry is the supported way
// to teach the scanner a new field name.
var fieldLexicon = []fieldSpec{
	{Key: "title", Name: "Title", Type: TypeText,
		Aliases: []string{"title", "headline", "heading", "postTitle", "articleTitle", "productName", "itemName", "displayName"}},
	{Key: "slug", Name: "Slug", Type: TypeSlug,
		Aliases: []string{"slug", "handle", "permalink", "urlSlug"}},
	{Key: "excerpt", Name: "Excerpt", Type: TypeTextarea,
		Aliases: []string{"excerpt", "summary", "teaser", "subtitle", "shortDescription", "standfirst", "metaDescription", "ogDescription", "intro"}},
	{Key: "description", Name: "Description", Type: TypeTextarea,
		Aliases: []string{"description", "longDescription", "overview", "details", "about"}, Weak: true},
	{Key: "body", Name: "Body", Type: TypeMarkdown,
		Aliases: []string{"body", "content", "articleBody", "markdown", "richText", "htmlBody"}, Weak: true},
	{Key: "coverImage", Name: "Cover Image", Type: TypeImage,
		Aliases: []string{"coverImage", "cover_image", "featuredImage", "heroImage", "thumbnail", "thumbnailUrl", "mainImage", "imageUrl", "ogImage", "image", "bannerImage"}},
	{Key: "gallery", Name: "Gallery", Type: TypeJSON,
		HelpText: "Array of image URLs.",
		Aliases:  []string{"gallery", "galleryImages", "images", "media", "slideshow"}},
	{Key: "publishedAt", Name: "Published At", Type: TypeDate,
		Aliases: []string{"publishedAt", "publishDate", "datePublished", "datePosted", "createdAt", "postedAt", "date"}, Weak: true},
	{Key: "eventDate", Name: "Event Date", Type: TypeDate,
		Aliases: []string{"eventDate", "startDate", "startsAt", "startTime"}},
	{Key: "endDate", Name: "End Date", Type: TypeDate,
		Aliases: []string{"endDate", "endsAt", "endTime", "expiresAt", "deadline"}},
	{Key: "author", Name: "Author", Type: TypeText,
		Aliases: []string{"author", "authorName", "authors", "byline", "writer", "postedBy"}},
	{Key: "category", Name: "Category", Type: TypeText,
		Aliases: []string{"category", "categories", "section", "genre"}, Weak: true},
	{Key: "tags", Name: "Tags", Type: TypeJSON,
		HelpText: "Array of strings.",
		Aliases:  []string{"tags", "keywords", "labels", "hashtags", "topics"}},
	{Key: "price", Name: "Price", Type: TypeNumber,
		Aliases: []string{"price", "amount", "cost", "basePrice", "salePrice", "priceAmount", "offers"}},
	{Key: "compareAtPrice", Name: "Compare At Price", Type: TypeNumber,
		Aliases: []string{"compareAtPrice", "originalPrice", "listPrice", "msrp"}},
	{Key: "currency", Name: "Currency", Type: TypeText,
		Aliases: []string{"currency", "currencyCode", "currencySymbol", "priceCurrency"}},
	{Key: "sku", Name: "SKU", Type: TypeText,
		Aliases: []string{"sku", "productCode", "itemCode", "partNumber"}},
	{Key: "quantity", Name: "Quantity", Type: TypeNumber,
		Aliases: []string{"quantity", "stock", "stockQuantity", "inventory", "availableSeats"}},
	{Key: "rating", Name: "Rating", Type: TypeNumber,
		Aliases: []string{"rating", "ratingValue", "score", "stars"}},
	{Key: "duration", Name: "Duration", Type: TypeText,
		Aliases: []string{"duration", "readingTime", "readTime", "runtime"}},
	{Key: "role", Name: "Role", Type: TypeText,
		Aliases: []string{"role", "jobTitle", "position", "designation"}},
	{Key: "company", Name: "Company", Type: TypeText,
		Aliases: []string{"company", "organization", "employer", "hiringOrganization", "brand", "vendor", "client", "publisher"}},
	{Key: "location", Name: "Location", Type: TypeText,
		Aliases: []string{"location", "address", "city", "country", "venue", "place", "region"}, Weak: true},
	{Key: "avatar", Name: "Avatar", Type: TypeImage,
		Aliases: []string{"avatar", "avatarUrl", "profileImage", "profilePicture", "headshot"}},
	{Key: "faqItems", Name: "FAQ Items", Type: TypeJSON,
		HelpText: "Array of { question, answer }.",
		Aliases:  []string{"faqItems", "faq", "questions", "mainEntity"}},
	{Key: "quote", Name: "Quote", Type: TypeMarkdown,
		Aliases: []string{"quote", "testimonial", "reviewText", "blurb", "citation"}},
	{Key: "videoUrl", Name: "Video URL", Type: TypeText,
		Aliases: []string{"videoUrl", "video", "trailerUrl", "youtubeUrl", "embedUrl"}},
	{Key: "featured", Name: "Featured", Type: TypeBoolean,
		Aliases: []string{"featured", "isFeatured", "highlighted", "pinned", "isPinned"}},
	{Key: "externalUrl", Name: "External URL", Type: TypeText,
		Aliases: []string{"externalUrl", "sourceUrl", "canonicalUrl", "website", "linkUrl"}},
}

// name is deliberately absent from the lexicon above: it is far too generic in
// JavaScript to search for, but inside JSON-LD it is exactly how schema.org
// spells a title, so it is recognised there and marked weak.
const jsonLDNameAlias = "name"

var (
	specByKey      map[string]*fieldSpec
	keyByAlias     map[string]string
	weakKeys       map[string]bool
	vocabularyRe   *regexp.Regexp
	vocabularySize int
)

func init() {
	specByKey = make(map[string]*fieldSpec, len(fieldLexicon))
	keyByAlias = make(map[string]string, len(fieldLexicon)*4)
	weakKeys = make(map[string]bool, len(fieldLexicon))

	aliases := map[string]string{}
	for i := range fieldLexicon {
		spec := &fieldLexicon[i]
		specByKey[spec.Key] = spec
		if spec.Weak {
			weakKeys[spec.Key] = true
		}
		for _, a := range append([]string{spec.Key}, spec.Aliases...) {
			aliases[a] = spec.Key
			keyByAlias[normalizeName(a)] = spec.Key
		}
	}
	aliases[jsonLDNameAlias] = "title"
	keyByAlias[normalizeName(jsonLDNameAlias)] = "title"

	// One alternation instead of one regex per alias: a single linear pass over
	// a multi-megabyte bundle rather than dozens.
	list := make([]string, 0, len(aliases))
	for a := range aliases {
		list = append(list, a)
	}
	sort.Slice(list, func(i, j int) bool { return len(list[i]) > len(list[j]) })
	vocabularySize = len(list)
	parts := make([]string, 0, len(list))
	for _, a := range list {
		parts = append(parts, regexp.QuoteMeta(a))
	}
	vocabularyRe = regexp.MustCompile(`(?i)\b(?:` + strings.Join(parts, "|") + `)\b`)
}

// normalizeName lowercases and strips separators so "cover_image", "coverImage"
// and "cover-image" all resolve to the same field.
func normalizeName(s string) string {
	var b strings.Builder
	for _, r := range s {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
		case r >= 'A' && r <= 'Z':
			b.WriteRune(r + ('a' - 'A'))
		}
	}
	return b.String()
}

// FieldNamesFor returns the canonical key for a name seen in the wild, if any.
func FieldNamesFor(name string) (string, *fieldSpec, bool) {
	key, ok := keyByAlias[normalizeName(name)]
	if !ok {
		return "", nil, false
	}
	spec, ok := specByKey[key]
	if !ok {
		return "", nil, false
	}
	return key, spec, true
}

// VocabularySize is how many surface forms the scanner searches for; reported
// as a signal so an empty scan is explainable.
func VocabularySize() int { return vocabularySize }
