package handlers

import (
	"fmt"
	"html"
	"net/url"
	"strings"

	"moderncms/internal/mail"
)

// The password-reset email is the only page in this product that a user reads
// outside the studio, so it carries the same editorial design as the studio: a
// paper card on a wash, hairline rules instead of rounded corners, a serif
// headline, monospace labels in small caps, and the one red accent used as a
// marker rather than decoration. "Light: paper on ink. Dark: ink paper, paper
// ink" — the same two palettes as src/index.css, so an inbox in dark mode shows
// the same document the editor saw while building it.
//
// Everything below is deliberately conservative, because email clients are not
// browsers:
//
//   - layout is nested <table role="presentation"> with cellpadding/cellspacing
//     zeroed, which is what Outlook and Gmail both render predictably;
//   - the light design lives in inline styles, so a client that strips <style>
//     still shows the intended document;
//   - the <style> block only *enhances*: the dark palette, a hover, and a
//     narrower gutter on phones;
//   - no web fonts. Instrument Serif and IBM Plex Mono are named first — a
//     client that happens to have them gets the exact studio face — and Georgia
//     and the system monospace stack carry the design everywhere else;
//   - no images, no tracking pixel, no external CSS: the promise that the reset
//     link is the only thing that leaves this server stays true.
//   - the card is fluid (width="100%") and capped by max-width, never a fixed
//     width attribute: rendered in a 390px viewport the fixed form overflowed the
//     screen, because an attribute sets a minimum the client will not go below.

// resetEmailWordmark fronts the message, matching the studio's own header.
const resetEmailWordmark = "Apex CMS"

// resetEmailTitle is both the <title> and the headline, so the inbox list and
// the document agree.
const resetEmailTitle = "Reset your password"

// resetEmailTemplate is filled with strings.NewReplacer rather than
// fmt.Sprintf: the document is full of literal percent signs (width="100%"),
// which Sprintf would read as verbs.
const resetEmailTemplate = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>{{TITLE}}</title>
<style>
  /* Progressive enhancement only: the document is complete without this block. */
  a { text-decoration: none; }
  .btn a:hover { text-decoration: underline; }
  @media (prefers-color-scheme: dark) {
    .bg    { background-color: #1f1f1c !important; }
    .card  { background-color: #161616 !important; border-color: #2e2e2a !important; }
    .ink   { color: #fafaf7 !important; }
    .soft  { color: #a3a39b !important; }
    .faint { color: #6b6b66 !important; }
    .rule  { border-color: #2e2e2a !important; }
    /* --rule-strong is paper in dark, ink in light: it has to invert, or the
       emphasised boundary would vanish into the card and the hierarchy of the
       spec block would read upside down. */
    .rule-strong { border-color: #fafaf7 !important; }
    .accent { color: #ff4d3d !important; }
    .btn   { background-color: #fafaf7 !important; }
    .btn a { color: #161616 !important; }
    .code  { background-color: #1f1f1c !important; border-color: #2e2e2a !important; }
    .code a { color: #fafaf7 !important; }
  }
  @media (max-width: 620px) {
    .pad { padding-left: 22px !important; padding-right: 22px !important; }
    .h1  { font-size: 26px !important; }
    .card { width: 100% !important; }
  }
</style>
</head>
<body class="bg" style="margin:0;padding:0;background-color:#f0f0ea;color:#161616">
<div style="display:none;font-size:1px;line-height:1px;max-height:0;max-width:0;opacity:0;overflow:hidden">{{PREHEADER}}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="bg" style="background-color:#f0f0ea">
  <tr>
    <td align="center" style="padding:34px 12px 30px">
      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="card" style="width:100%;max-width:600px;background-color:#fafaf7;border:1px solid #161616">

        <tr>
          <td class="pad" style="padding:18px 34px;border-bottom:1px solid #d9d9d2">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td class="ink" style="font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:#161616">{{WORDMARK}}</td>
                <td align="right" class="faint" style="font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;letter-spacing:.14em;text-transform:uppercase;color:#a3a39b">Content Studio</td>
              </tr>
            </table>
          </td>
        </tr>

        <tr>
          <td class="pad" style="padding:36px 34px 0">
            <p class="soft" style="margin:0 0 16px;font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;letter-spacing:.2em;text-transform:uppercase;color:#52525a;mso-line-height-rule:exactly;line-height:16px"><span class="accent" style="color:#d92c1f">&#9632;</span>&nbsp;&nbsp;Password reset</p>

            <h1 class="h1 ink" style="margin:0 0 20px;font-family:'Instrument Serif',Georgia,'Times New Roman',serif;font-weight:400;font-size:34px;line-height:1.15;letter-spacing:-.01em;color:#161616">Choose a new password.</h1>

            <p class="soft" style="margin:0 0 30px;font-family:Georgia,'Times New Roman',serif;font-size:16px;line-height:1.65;color:#52525a">Someone asked to reset the password for <span class="ink" style="color:#161616">{{EMAIL}}</span>. If that was you, use the button below. It works once.</p>
          </td>
        </tr>

        <tr>
          <td class="pad" style="padding:0 34px">
            <table role="presentation" cellpadding="0" cellspacing="0" border="0" class="btn" style="background-color:#161616">
              <tr>
                <td style="padding:16px 28px;mso-line-height-rule:exactly">
                  <a href="{{LINK}}" class="btn-text" style="display:inline-block;font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;letter-spacing:.18em;text-transform:uppercase;color:#fafaf7;line-height:16px">Choose a new password</a>
                </td>
              </tr>
            </table>
          </td>
        </tr>

        <tr>
          <td class="pad" style="padding:28px 34px 0">
            <p class="faint" style="margin:0 0 10px;font-family:Georgia,'Times New Roman',serif;font-size:13px;line-height:1.5;color:#a3a39b">Nothing to click? Paste this into your browser:</p>
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" class="code" style="background-color:#f0f0ea;border:1px solid #d9d9d2">
              <tr>
                <td class="code" style="padding:13px 15px;background-color:#f0f0ea;word-break:break-all;-ms-word-break:break-all"><a href="{{LINK}}" style="font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.6;color:#161616;text-decoration:underline">{{LINK}}</a></td>
              </tr>
            </table>
          </td>
        </tr>

        <tr>
          <td class="pad" style="padding:30px 34px 38px">
            <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
              <tr>
                <td class="rule-strong ink" width="42%" style="border-top:1px solid #161616;padding:13px 0 11px;font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#161616;vertical-align:top">Works</td>
                <td class="rule-strong soft" style="border-top:1px solid #161616;padding:13px 0 11px;font-family:Georgia,'Times New Roman',serif;font-size:14px;line-height:1.5;color:#52525a;vertical-align:top">Once &mdash; then the link is dead</td>
              </tr>
              <tr>
                <td class="rule ink" style="border-top:1px solid #d9d9d2;padding:11px 0;font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:#161616;vertical-align:top">Expires</td>
                <td class="soft" style="border-top:1px solid #d9d9d2;padding:11px 0;font-family:Georgia,'Times New Roman',serif;font-size:14px;line-height:1.5;color:#52525a;vertical-align:top">{{EXPIRY}}</td>
              </tr>
            </table>

            <p class="soft" style="margin:28px 0 0;font-family:Georgia,'Times New Roman',serif;font-size:14px;line-height:1.65;color:#52525a">If you did not ask for this, ignore this email. Nothing has changed, and the password you use today still works.</p>
          </td>
        </tr>

      </table>

      <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;max-width:600px">
        <tr>
          <td class="faint" style="padding:16px 2px 0;font-family:'IBM Plex Mono',ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:11px;line-height:1.6;letter-spacing:.08em;color:#a3a39b">{{FOOTER}}</td>
        </tr>
      </table>

    </td>
  </tr>
</table>
</body>
</html>
`

// passwordResetMessage is the email itself: a designed HTML document, the same
// content as plain text for clients that prefer it, and the single-use link.
//
// The link and the recipient address are HTML-escaped. Both are attacker
// influenceable: the address comes from signup, and the link's host is derived
// from the request's Host header whenever APP_URL is unset (see publicBaseURL),
// so a quote or an angle bracket in either one must not be able to open a tag.
func passwordResetMessage(to, link string, minutes int) mail.Message {
	host := linkHost(link)
	return mail.Message{
		To:      to,
		Subject: "Reset your CMS password",
		Text:    resetEmailText(to, link, minutes),
		HTML:    resetEmailHTML(to, link, host, minutes),
	}
}

// resetEmailHTML fills the designed template. hrefs carry the link escaped for
// an attribute, visible text carries it escaped as text.
func resetEmailHTML(to, link, host string, minutes int) string {
	footer := "Sent by " + resetEmailWordmark + " &mdash; the studio that runs this site."
	if host != "" {
		footer = "Sent by " + resetEmailWordmark + " at " + html.EscapeString(host) + " &mdash; nothing else left the server."
	}
	expiry := fmt.Sprintf("%d minutes from now", minutes)
	if minutes == 1 {
		expiry = "1 minute from now"
	}
	preheader := fmt.Sprintf("A single-use link to choose a new password. It expires in %d minutes.", minutes)

	return strings.NewReplacer(
		"{{TITLE}}", html.EscapeString(resetEmailTitle),
		"{{WORDMARK}}", html.EscapeString(resetEmailWordmark),
		"{{EMAIL}}", html.EscapeString(to),
		// Same value in three places (button href, link text, href of the text):
		// escapting once keeps them identical, which is what makes the visible
		// URL trustworthy — it is the URL being linked to.
		"{{LINK}}", html.EscapeString(link),
		"{{EXPIRY}}", html.EscapeString(expiry),
		"{{FOOTER}}", footer,
		"{{PREHEADER}}", html.EscapeString(preheader),
	).Replace(resetEmailTemplate)
}

// resetEmailText is the plain-text alternative. It is not a degraded copy: the
// link, its lifetime and the "you did not ask for this" line all live here, so a
// text-only client is never left without a route back into the account.
func resetEmailText(to, link string, minutes int) string {
	expiry := fmt.Sprintf("%d minutes", minutes)
	if minutes == 1 {
		expiry = "1 minute"
	}
	return fmt.Sprintf(`%s — Content Studio

CHOOSE A NEW PASSWORD

Someone asked to reset the password for %s. Open this link to set a new one:

%s

Works once, then the link is dead. It expires in %s.

If you did not ask for this, ignore this email. Nothing has changed, and the
password you use today still works.
`, resetEmailWordmark, to, link, expiry)
}

// linkHost names the deployment in the email footer, so a recipient who uses
// several installs can tell which one is writing to them. An unparseable link
// yields "", and the footer falls back to a hostless sentence.
func linkHost(link string) string {
	u, err := url.Parse(link)
	if err != nil {
		return ""
	}
	return u.Host
}

// verificationEmailMessage menyusun email verifikasi akun baru dengan link sekali pakai.
func verificationEmailMessage(to, link string, minutes int) mail.Message {
	body := fmt.Sprintf(`%s — Content Studio

VERIFY YOUR EMAIL

Welcome! Open this link to verify %s and activate your workspace:

%s

Works once, then the link is dead. It expires in %d minutes.
`, resetEmailWordmark, to, link, minutes)

	escapedLink := html.EscapeString(link)
	escapedTo := html.EscapeString(to)
	htmlBody := fmt.Sprintf(`<!DOCTYPE html>
<html lang="en"><body style="font-family:Georgia,serif;background:#f7f7f4;color:#161616;padding:32px 16px;">
<div style="max-width:520px;margin:0 auto;background:#ffffff;border:1px solid #e2e2dc;padding:32px;">
  <p style="font-family:monospace;font-size:11px;letter-spacing:0.2em;text-transform:uppercase;color:#6b6b66;margin:0 0 12px;">%s</p>
  <h1 style="font-size:26px;font-weight:400;margin:0 0 16px;">Verify your email</h1>
  <p style="font-size:14px;line-height:1.6;color:#4a4a44;margin:0 0 24px;">Confirm <strong>%s</strong> to activate your studio workspace. This single-use link expires in %d minutes.</p>
  <p style="margin:0 0 24px;"><a href="%s" style="display:inline-block;background:#161616;color:#fafaf7;padding:12px 20px;font-family:monospace;font-size:11px;letter-spacing:0.16em;text-transform:uppercase;text-decoration:none;">Verify Email &rarr;</a></p>
  <p style="font-family:monospace;font-size:11px;color:#6b6b66;word-break:break-all;margin:0;"><a href="%s" style="color:#6b6b66;">%s</a></p>
</div></body></html>`,
		html.EscapeString(resetEmailWordmark), escapedTo, minutes, escapedLink, escapedLink, escapedLink)

	return mail.Message{
		To:      to,
		Subject: "Verify your CMS email",
		Text:    body,
		HTML:    htmlBody,
	}
}
