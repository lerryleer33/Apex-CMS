package handlers

import (
	"regexp"
	"strings"
	"testing"
)

const testResetLink = "https://cms.example.com/reset-password?token=abc123DEF_-"

func TestPasswordResetMessage_CarriesTheLinkInBothParts(t *testing.T) {
	msg := passwordResetMessage("writer@example.com", testResetLink, 30)

	if msg.To != "writer@example.com" {
		t.Errorf("To = %q", msg.To)
	}
	// The e2e suite greps the subject and the text for these; the wording is a
	// contract with the inbox, so it is asserted here too.
	if msg.Subject != "Reset your CMS password" {
		t.Errorf("Subject = %q", msg.Subject)
	}
	for name, body := range map[string]string{"text": msg.Text, "html": msg.HTML} {
		if !strings.Contains(body, "reset-password?token=abc123DEF_-") {
			t.Errorf("%s part does not carry the reset link", name)
		}
	}
	if msg.HTML == "" {
		t.Fatal("HTML part is empty — the message would render as unformatted text")
	}
}

// The button label is what the e2e suite looks for in the provider payload, and
// what a sighted recipient clicks. Asserting it here keeps a copy tweak from
// silently breaking the deployed suite.
func TestPasswordResetMessage_ButtonLabelIsStable(t *testing.T) {
	msg := passwordResetMessage("writer@example.com", testResetLink, 30)
	if !strings.Contains(msg.HTML, ">Choose a new password</a>") {
		t.Error("HTML does not contain the button labelled \"Choose a new password\"")
	}
}

// A link that reaches a browser's address bar and the href of a mail client's
// anchor has to survive two different parsers; escaping once and reusing the
// value is what keeps the visible URL identical to the linked one.
func TestPasswordResetMessage_LinkIsEscapedEverywhereAndIdentical(t *testing.T) {
	msg := passwordResetMessage("writer@example.com", testResetLink, 30)
	// Three occurrences, and each one has to be the same string: the button's
	// href, the visible URL's text, and the href of that same visible URL — so a
	// reader can copy what is shown and land exactly where the button goes.
	if got := strings.Count(msg.HTML, "https://cms.example.com/reset-password?token=abc123DEF_-"); got != 3 {
		t.Errorf("expected the link exactly 3 times (button, visible url as text and as href), found %d", got)
	}
	if strings.Contains(msg.HTML, "{{") {
		t.Error("a template placeholder was left unfilled")
	}
}

func TestPasswordResetMessage_HostileInputCannotBreakOut(t *testing.T) {
	// The address is attacker-chosen at signup, and the link's host comes from the
	// request's Host header when APP_URL is unset, so both are untrusted input.
	msg := passwordResetMessage(
		`victim"<script>alert(1)</script>@example.com`,
		`https://evil.example/" onmouseover="steal()?a=1&b=2`,
		30,
	)

	for _, forbidden := range []string{"<script", `" onmouseover=`, `onmouseover="`} {
		if strings.Contains(msg.HTML, forbidden) {
			t.Errorf("raw %q survived into the HTML", forbidden)
		}
	}
	// The query separator must arrive as an entity, or the URL breaks in clients
	// that treat a bare & as the start of the next parameter's reference.
	if !strings.Contains(msg.HTML, "&amp;b=2") {
		t.Error("the link's & was not escaped as &amp;")
	}
	if !strings.Contains(msg.HTML, "&lt;script&gt;") {
		t.Error("the recipient address was not escaped")
	}
}

// The document must be self-contained: nothing loads from the network, so a
// reader opening it is not reported anywhere, and no client blocks a logo it
// cannot fetch.
func TestPasswordResetMessage_SelfContainedAndSafeForClients(t *testing.T) {
	msg := passwordResetMessage("writer@example.com", testResetLink, 30)

	if !strings.HasPrefix(msg.HTML, "<!DOCTYPE html>") {
		t.Error("HTML is not a complete document")
	}
	for _, forbidden := range []string{"<img", "<script", "@import", "url(", "<iframe", "<link ", "<form"} {
		if strings.Contains(msg.HTML, forbidden) {
			t.Errorf("HTML contains %q, but the reset email must stay self-contained and inert", forbidden)
		}
	}
	if strings.Count(msg.HTML, `role="presentation"`) < 5 {
		t.Error("layout tables should all be marked role=presentation for screen readers")
	}
	// Inline styles carry the light design; the <style> block only adds dark mode
	// and phone gutters. If the palette ever moves into the block completely,
	// clients that strip it would show an unstyled document.
	if !strings.Contains(msg.HTML, "background-color:#fafaf7") {
		t.Error("the paper background is not set inline — a client that strips <style> would lose the card")
	}
	if !strings.Contains(msg.HTML, "prefers-color-scheme: dark") {
		t.Error("no dark-mode override: an inbox in dark mode would show the light card")
	}
	if !strings.Contains(msg.HTML, `name="color-scheme" content="light dark"`) {
		t.Error("color-scheme meta is missing, so some clients will not follow the dark palette")
	}

	// The emphasis rules of the spec block invert with the palette. If they did
	// not, the strong boundary would vanish into the dark card while the weak
	// hairline stayed visible, reading the hierarchy upside down.
	if !strings.Contains(msg.HTML, ".rule-strong { border-color: #fafaf7 !important; }") {
		t.Error("the strong rule does not invert for dark mode")
	}
	if !strings.Contains(msg.HTML, `class="rule-strong ink"`) {
		t.Error("the spec block's first rule is not marked as the strong one")
	}
}

// A fixed width="600" attribute is not just a preference: it sets a minimum the
// client will not go below. Rendered in a 390px viewport, the card overflowed the
// screen until the table was made fluid — width:100% capped by max-width:600px.
func TestPasswordResetMessage_CardFitsAPhone(t *testing.T) {
	html := passwordResetMessage("writer@example.com", testResetLink, 30).HTML

	if strings.Contains(html, `width="600"`) {
		t.Error("a width=\"600\" attribute is present: it sets a minimum width that phone clients cannot shrink, so the card overflows the screen")
	}
	if !strings.Contains(html, `class="card" style="width:100%;max-width:600px;`) {
		t.Error("the card is not fluid: it needs width:100% capped by max-width:600px")
	}
	if !strings.Contains(html, ".card { width: 100% !important; }") {
		t.Error("the phone breakpoint no longer overrides the card width")
	}
	// Outlook on Windows honours the attribute when the style is ignored, so the
	// fluid attribute is what keeps the card at 600px where the CSS is stripped.
	if !strings.Contains(html, `<table role="presentation" width="100%"`) {
		t.Error("no fluid table: the card relies on the width attribute for clients that drop CSS")
	}
}

// The design tokens are the studio's, not a second palette invented for email.
func TestPasswordResetMessage_UsesTheEditorialPalette(t *testing.T) {
	html := passwordResetMessage("writer@example.com", testResetLink, 30).HTML
	light := map[string]string{
		"paper":     "#fafaf7",
		"ink":       "#161616",
		"ink-soft":  "#52525a",
		"ink-faint": "#a3a39b",
		"rule":      "#d9d9d2",
		"wash":      "#f0f0ea",
		"accent":    "#d92c1f",
	}
	for name, hex := range light {
		if !strings.Contains(html, hex) {
			t.Errorf("light token %s (%s) is missing from the email", name, hex)
		}
	}
	// #1f1f1c is the dark wash: without it the card would vanish into the page
	// background, since both would be the dark paper colour.
	for _, hex := range []string{"#2e2e2a", "#ff4d3d", "#6b6b66", "#1f1f1c"} {
		if !strings.Contains(html, hex) {
			t.Errorf("dark token %s is missing from the email's dark-mode block", hex)
		}
	}
}

func TestPasswordResetMessage_StatesItWorksOnceAndExpires(t *testing.T) {
	for _, minutes := range []int{1, 30} {
		msg := passwordResetMessage("writer@example.com", testResetLink, minutes)
		want := "30 minutes"
		if minutes == 1 {
			want = "1 minute"
		}
		if strings.Contains(msg.Text, "30 minutes") && minutes == 1 {
			t.Errorf("minutes=%d was not pluralised correctly", minutes)
		}
		for name, body := range map[string]string{"text": msg.Text, "html": msg.HTML} {
			if !strings.Contains(body, want) {
				t.Errorf("%s part does not state the %s lifetime", name, want)
			}
			if !strings.Contains(strings.ToLower(body), "once") {
				t.Errorf("%s part does not say the link is single-use", name)
			}
			if !strings.Contains(body, "did not ask") && !strings.Contains(body, "did not ask for this") {
				t.Errorf("%s part does not address the \"I did not ask for this\" case", name)
			}
		}
	}
}

func TestPasswordResetMessage_NamesTheDeploymentInTheFooter(t *testing.T) {
	withHost := passwordResetMessage("writer@example.com", testResetLink, 30)
	if !strings.Contains(withHost.HTML, "cms.example.com") {
		t.Error("the footer does not name the deployment the link belongs to")
	}
	hostless := passwordResetMessage("writer@example.com", "not a url", 30)
	if strings.Contains(hostless.HTML, "{{") {
		t.Error("an unparseable link left a placeholder unfilled")
	}
	if !strings.Contains(hostless.HTML, "the studio that runs this site") {
		t.Error("the footer has no fallback wording when the host is unknown")
	}
}

// Whitespace in an inbox is not CSS: a stray tab or a doubly escaped entity in
// the template is invisible in review, so it is checked mechanically.
func TestResetEmailTemplate_HasNoStrayArtifacts(t *testing.T) {
	// Collapse the template's Go source form (raw string, single line breaks).
	htmlOut := passwordResetMessage("writer@example.com", testResetLink, 30).HTML
	if regexp.MustCompile(`&amp;(amp|lt|gt|#9632);`).MatchString(htmlOut) {
		t.Error("HTML contains a doubly escaped entity")
	}
	if strings.Contains(htmlOut, "&amp;mdash;") {
		t.Error("a literal entity in the template was escaped, so it will show as text")
	}
	if regexp.MustCompile(`\n[ \t]+\n`).MatchString(htmlOut) {
		t.Error("HTML has blank lines with trailing whitespace")
	}
}
