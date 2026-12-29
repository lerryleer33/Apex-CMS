# Backup & restore

Settings → **Backup & Restore Workspace** (Admin): download a JSON
document (collections, content, media metadata; never users, keys or
secrets) and import it into any workspace. Import **merges** —
collections upsert by slug, content by collection+slug, media by id —
and never deletes. Items that fail schema validation, relation checks
or plugin hooks are skipped and counted in the result. Only absolute
http(s) media URLs travel; local `/uploads/...` rows are skipped so a
backup cannot claim another tenant's files. Physical media files stay
in storage; move them separately if you change hosts.
