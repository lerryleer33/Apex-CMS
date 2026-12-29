# Deploy ke Dokploy

Panduan ini men-deploy **Modern Headless CMS** ke [Dokploy](https://dokploy.com) sebagai **satu container** (Go menyajikan API + SPA), dengan Postgres sebagai database service dan volume persisten untuk media.

## Arsitektur yang di-deploy

| Bagian | Disajikan oleh | Port |
|---|---|---|
| REST API | Go (Gin) | `/api/*` |
| File media | disk lokal (`UPLOAD_DIR`) | `/uploads/*` |
| SPA (React + Vite) | `dist/` yang di-build di image | sisanya + fallback routing |

Satu origin → tidak ada preflight CORS, tidak perlu dua domain.

## File yang sudah disiapkan

```
Dockerfile                    multi-stage: node (SPA) → golang (API) → alpine (runtime)
.dockerignore                 context build tetap kecil (node_modules, dist, uploads, e2e dikecualikan)
docker-compose.dokploy.yml    stack uji lokal (app + Postgres + volume, MinIO opsional)
.env.deploy.example           daftar lengkap environment variable produksi
```

Media secara default disimpan di disk container (`/app/uploads`). Kalau nanti Anda butuh lebih dari satu replika atau ingin media dilayani CDN, lihat [Langkah 10 — Object storage (MinIO)](#langkah-10--object-storage-minio-opsional).

> Catatan kejujuran: image ini belum pernah di-build di mesin kerja Anda karena Docker tidak terpasang di sana. Langkah 0 di bawah adalah cara memverifikasinya lebih dulu; kalau Anda tidak punya Docker lokal, lewati saja — Dokploy akan mem-build-nya dan setiap masalah akan terlihat di log build.

## Langkah 0 — Uji lokal dulu (opsional, sangat disarankan)

```bash
JWT_SECRET=$(openssl rand -hex 32) \
ADMIN_EMAIL=you@example.com \
ADMIN_PASSWORD='change-me-please' \
docker compose -f docker-compose.dokploy.yml -f docker-compose.local.yml up --build

# di terminal lain:
curl -s http://localhost:3000/api/health
open http://localhost:3000        # login dengan ADMIN_EMAIL/ADMIN_PASSWORD
```

`docker-compose.local.yml` hanya menambahkan publishing port 3000 untuk laptop. **File itu sengaja tidak dinamai `docker-compose.override.yml`** — Compose memuat nama itu secara otomatis, yang akan menyelundupkan publish port host ke deployment Dokploy dan memicu konflik dengan panel Dokploy di :3000.

Kalau stack ini jalan, deployment Dokploy akan jalan — image dan environment-nya identik.

## Langkah 1 — Push repo

Dokploy mengambil kode dari Git (GitHub/GitLab/Gitea/Bitbucket). Push branch yang ingin di-deploy:

```bash
git add Dockerfile .dockerignore docker-compose.dokploy.yml .env.deploy.example DEPLOY-DOKPLOY.md
git commit -m "Add Docker/Dokploy deployment artifacts"
git push origin main
```

Jangan pernah commit file `.env` berisi rahasia; `.dockerignore` sudah mengabaikannya.

## Langkah 2 — Buat Project di Dokploy

**Projects → Create Project** (misal `modern-cms`) → buka project itu → pilih environment (default `production`).

## Langkah 3 — Buat database Postgres

**Create Service → Database → Postgres**

- Name: `cms-db`
- Database Name: `cms`
- User: `cms`
- Password: biarkan generated (simpan!)
- External Port: **kosongkan** — biarkan hanya di jaringan internal

Setelah dibuat, salin **Internal Connection URL** (formatnya `postgres://cms:PASSWORD@cms-db:5432/cms`). Ini yang dipakai aplikasi.

## Langkah 4 — Buat Application

**Create Service → Application**

| Field | Nilai |
|---|---|
| Name | `modern-cms-app` |
| Provider | GitHub/Git (hubungkan akun bila perlu) |
| Repository | repo CMS Anda |
| Branch | `main` |
| Build Path | `/` |
| Build Type | **Dockerfile** |
| Dockerfile Path | `./Dockerfile` |
| Docker Context Path | `.` |

**Build Type harus `Dockerfile`, bukan Nixpacks.** Nixpacks tidak mengenali monorepo Node + Go ini dan akan gagal saat build.

## Langkah 5 — Environment variables

**Application → Environment**, tempel (lihat `.env.deploy.example` untuk daftar lengkap):

```env
# WAJIB isi hasil `openssl rand -hex 32`. Nilai contoh di kanan DITOLAK — server
# memperlakukannya sebagai "belum diisi" dan menolak menandatangani sesi dengan
# secret yang dipublikasikan di repo ini. Jadi jangan tempel apa adanya.
JWT_SECRET=hasil_openssl_rand_hex_32
UPLOAD_DIR=/app/uploads
SEED_DEMO_USERS=0
RESEND_API_KEY=re_kunci_resend_anda
MAIL_FROM=Nama Studio <link@domain-anda>

# JANGAN set keduanya kalau Anda belum punya nilainya — biarkan kosong.
# Akun pertama yang mendaftar di database kosong otomatis jadi Admin.
# ADMIN_EMAIL=email-anda@domain-anda
# ADMIN_PASSWORD=password-yang-kuat
# ADMIN_NAME=Nama Anda

# Login dengan Google / GitHub (opsional). Tombol hanya muncul kalau
# client id DAN secret terisi. Callback yang didaftarkan di provider:
#   https://domain-anda/api/auth/oauth/google/callback
#   https://domain-anda/api/auth/oauth/github/callback
# GOOGLE_CLIENT_ID=your-google-client-id.apps.googleusercontent.com
# GOOGLE_CLIENT_SECRET=your-google-client-secret
# GITHUB_CLIENT_ID=your-github-client-id
# GITHUB_CLIENT_SECRET=your-github-client-secret

# JANGAN set DATABASE_URL kalau database-nya service di Compose yang sama:
# default compose sudah menunjuk ke sana. Isi hanya untuk Postgres di luar stack.
# DATABASE_URL=postgres://cms:PASSWORD_ANDA@db:5432/cms?sslmode=disable
```

Penjelasan yang paling penting:

- **`DATABASE_URL`** — **kemungkinan besar Anda tidak perlu ini.** Compose sudah menunjuk ke service `db` di stack yang sama; menambahkannya hanya perlu kalau Postgres-nya di luar stack. Kalau diisi, isinya harus DSN sungguhan: nilai yang masih memuat placeholder (`THE_DB_HOST`, `THE_PASSWORD`) membuat container **menolak start** dengan pesan yang menyebut perbaikannya — itu pengaman, bukan contoh yang rusak. Setiap boot juga mencetak database mana yang dipakai dan dari sumber mana.
- **`JWT_SECRET`** — `openssl rand -hex 32`. Nilai contoh di blok atas sudah terisi sebagai dokumentasi, dan **nilai itu dikenali sebagai placeholder**: kalau ditempel apa adanya, server memperlakukannya seperti belum diisi dan **menolak boot** (`[fatal] auth`), karena alternatifnya adalah menandatangani sesi dengan secret dev yang dipublikasikan di repo ini — siapa pun yang membaca sumber bisa memalsukan token Admin. Hanya pengembangan lokal yang boleh mengizinkannya, secara eksplisit, dengan `ALLOW_DEV_JWT_SECRET=1`; dalam mode itu `GET /api/health` melaporkannya sebagai `capabilities.jwtSecret: "development"`.
- **`SEED_DEMO_USERS=0`** — demo user sekarang mati secara default; hanya `SEED_DEMO_USERS=1` (pengembangan lokal) yang membuat kredensial demo yang passwordnya tertulis di repo ini: `alex.rivera@cms-studio.io` / `demo1234` dengan role **Admin**. Deployment lama yang pernah boot dengan seeding aktif harus menghapus akun demo itu manual di studio — mengubah env tidak menghapus akun yang sudah ada.
- **`ADMIN_EMAIL` + `ADMIN_PASSWORD`** — **baris yang paling berbahaya untuk ditempel apa adanya.** Kalau keduanya terisi, boot pertama membuat akun Admin sungguhan; placeholder contoh (`you@example.com`, `ganti-dengan-yang-kuat`) **ditolak** dan dicatat di log, karena itu berarti publik bisa masuk sebagai Admin. Sengaja tidak fatal: server tetap boot, dan Anda bisa mendaftar lewat UI (akun pertama di database kosong otomatis jadi Admin). Kalau email itu sudah ada, password-nya **tidak** ditimpa.
- **`DATABASE_URL`** menang atas `PGHOST`/`PGUSER`/dst, jadi cukup satu baris ini.
- **`RESEND_API_KEY` + `MAIL_FROM`** — supaya tautan reset dikirim lewat email (Resend). Tanpa key-nya tautan ditulis ke log server. `MAIL_FROM` harus memakai domain yang sudah **diverifikasi di Resend**; kalau belum, kosongkan saja: Resend memakai sender uji `onboarding@resend.dev` yang hanya bisa mengirim ke alamat pemilik API key.

> **Memakai tipe deployment Compose?** Repo ini menyertakan `docker-compose.dokploy.yml`. Compose hanya meneruskan variabel yang **namanya disebut** di blok `environment:` service `app`, jadi menambah key di **Application → Environment** saja tidak akan berpengaruh — `/api/health` tetap menjawab `capabilities.mail: "none"`. File compose di repo sudah memuat semua variabel yang didokumentasikan di `.env.deploy.example`; yang perlu Anda lakukan adalah menarik versi terbarunya lalu redeploy. Verifikasinya:
>
> ```bash
> curl -s https://cms.domain-anda/api/health | jq -r .capabilities.mail   # harus: resend
> ```
>
> Tipe deployment **Application (Dockerfile)** tidak punya batasan ini — variabelnya langsung disuntikkan.

### Boot sekarang melaporkan **semua** masalah konfigurasi sekaligus

Sebelumnya boot berhenti di masalah pertama, jadi satu setelan yang salah = satu siklus rebuild per masalah: hapus `DATABASE_URL`, redeploy, kena `S3_BUCKET` yang kurang, redeploy lagi. Sekarang seluruh set diperiksa lebih dulu, dan yang tersisa diperiksa bersamaan:

```
[Modern Headless CMS] configuration check: 3 problems (2 fatal, 1 warning)
  1. [fatal] postgres: DATABASE_URL still contains the template placeholder "THE_PASSWORD" …
     Either unset DATABASE_URL to use the bundled db service, or set it to a real DSN, e.g.
     DATABASE_URL="postgres://cms:YOUR_PASSWORD@db:5432/cms?sslmode=disable"  (service name inside the same Compose stack: db)
  2. [fatal] auth: JWT_SECRET is not set (or is the documented placeholder) — …
     fix: generate one with: openssl rand -hex 32
  3. [warning] ai: OPENROUTER_API_KEY is still the documented placeholder "sk-or-v1-..." …
     fix: put a real key here, set one in the studio (Settings → AI & Models), or remove the variable
Nothing was started. Fix all 3 above, then deploy once.
```

Dua fase, dan bedanya penting saat membaca log:

| Fase | Kapan | Isinya |
|---|---|---|
| `configuration check` | sebelum apa pun dibuka | nilai env yang salah bentuk: placeholder, variabel storage yang kurang, `MAIL_FROM` tanpa alamat, password Admin terlalu pendek |
| `startup` | setelah config lolos | kegagalan **menyambung**: DB tidak menjawab, bucket tidak ada/tidak terjangkau, dan **keduanya sekaligus** |

**`[warning]` tidak pernah menghentikan boot.** Secret yang harus dirotasi atau kredensial yang berupa nilai contoh membuat server berjalan dengan aman-tapi-tidak-seperti-yang-terlihat, dan mematikannya hanya menukar masalah keamanan dengan outage. Karena itu keduanya dilaporkan di log **dan** di `/api/health`, tapi prosesnya tetap jalan.

**AI (Gemini / OpenRouter / Alibaba Qwen) tidak butuh env sama sekali.** Setelah deploy, buka studio sebagai Admin → **Settings → AI & Models**, pilih provider, tempel API key, pilih model, lalu **Uji koneksi**. Key tersimpan terenkripsi (AES-256-GCM, kunci diturunkan dari `JWT_SECRET`), jadi dump atau backup database tidak memuatnya. Konsekuensi yang disengaja: **merotasi `JWT_SECRET` membuat key tersimpan tidak terbaca** — studio akan mengatakannya (`unreadable`) dan meminta Anda memasukkannya lagi, sementara fitur AI sementara jatuh ke hasil rule-based, bukan gagal.

Khusus **Alibaba Qwen**: API key Alibaba terikat pada region tempat ia dibuat, dan key dari region lain dijawab `401 Incorrect API key provided` — pesan yang terbaca seperti key salah padahal bukan. Karena itu studio punya kolom **Base URL** di samping key: kosongkan untuk memakai endpoint bawaan (Singapura), atau isi endpoint region yang menerbitkan key Anda (mis. `https://dashscope.aliyuncs.com/compatible-mode/v1` untuk Beijing). Perhatikan juga bahwa Model Studio kini menerbitkan endpoint **per-workspace** (`https://<workspaceId>.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1`) — kalau console Anda memberi hostname seperti itu, itu yang harus diisi. Server akan menyebut soal ikatan region ini di pesan errornya, sehingga `401` dari Alibaba tidak lagi menyesatkan ke arah key.

**Satu draf artikel butuh waktu, dan itu normal.** Permintaan generasi tidak di-stream: provider tidak mengirim apa pun sampai seluruh jawaban selesai, dan draf 500-800 kata memakan sekitar **30 detik**. Batas bawaan di server adalah 150 detik, dan `AI_TIMEOUT_SECONDS` menaikkannya kalau provider Anda memang lebih lambat. Kalau batas itu habis, jawabannya **bukan** kegagalan provider — teks yang muncul adalah hasil rule-based, dan panel AI menyebut alasannya secara eksplisit supaya tidak terbaca sebagai “modelnya jelek”.

**Selama menunggu itu server tidak diam.** Diam terbaca sebagai origin mati oleh apa pun yang berdiri di depan CMS: **Cloudflare memutus permintaan pada 100 detik** dan mengirim halamannya sendiri ke browser, sehingga deploy Anda yang sehat terlihat gagal — dan studio, yang mengharapkan JSON, hanya bisa melaporkan `Unexpected token '<'`. Karena itu cms-server menulis satu newline setiap **10 detik** selama menunggu (newline adalah awalan yang sah untuk dokumen JSON, jadi `res.json()` di studio tetap mem-parse jawaban aslinya tanpa perubahan), dan jawaban cepat tidak dipadding sama sekali sehingga tetap membawa status serta `Content-Length` aslinya. `AI_HEARTBEAT_SECONDS` menurunkannya kalau gateway Anda lebih keras dari Cloudflare (nilai dijepit ke 2–60 detik).

Env `AI_PROVIDER` / `AI_MODEL` / `OPENROUTER_API_KEY` / `GEMINI_API_KEY` / `QWEN_API_KEY` / `QWEN_API_BASE` tetap ada sebagai **default tingkat deploy** — berguna kalau Anda ingin AI siap sebelum ada yang login, atau sebagai cadangan ketika key tersimpan dihapus. Konfigurasi yang tersimpan selalu menang atas env.

> Jebakan ini tidak lagi bergantung pada ingatan: `go test ./...` menjalankan `cms-go/e2e/env_contract_test.go`, yang **gagal** begitu ada variabel di `.env.deploy.example` yang tidak terdaftar di blok `environment:` service `app`, atau yang didaftarkan dengan nilai literal sehingga tidak bisa ditimpa platform. Jadi kalau Anda menambah env baru: tambahkan key-nya di compose, jalankan `go test ./...` — dan tesnya akan berteriak kalau lupa. Pengecualian (mis. `PG*`, `PORT`, `DEV_HEADER_AUTH`) harus ditulis di peta `notForwarded` beserta alasannya.

Alternatif tanpa `ADMIN_*`: pakai jalur bootstrap bawaan — **akun pertama yang mendaftar di database kosong otomatis jadi Admin**. Berguna kalau Anda lebih suka mengatur lewat UI.

## Langkah 6 — Port & healthcheck

**Application → Advanced** (nama tab bisa berbeda antar versi):

- Container Port: `3000` (server juga menghormati env `PORT` bila platform memaksakan port lain)
- Health Check: aktif, Path `/api/health`, Port `3000`
- Restart Policy: `unless-stopped`

Endpoint `/api/health` sengaja bisa diakses tanpa token, jadi healthcheck berfungsi tanpa kredensial.

## Langkah 7 — Domain + HTTPS

> Kalau Anda deploy lewat **Compose** (bukan Application), komposenya memakai `expose: 3000`, bukan `ports: 3000:3000`. Dokumen resmi Dokploy menyarankan hal yang sama: *"Exposing the ports can lead to conflicts with other applications or ports"* — dan di server Dokploy, :3000 dikuasai panel Dokploy sendiri. Untuk compose, saat menambah domain sebutkan **service `app`** dan **port `3000`**, lalu **redeploy** (perubahan domain pada compose baru berlaku setelah redeploy).

**Application → Domains → Add Domain**

- Host: `cms.example.com` (arahkan DNS A record ke IP server Dokploy)
- Path: `/`
- Container Port: `3000`
- HTTPS: aktifkan (Let's Encrypt)

Dokploy/Traefik mengurus sertifikatnya. Tidak perlu konfigurasi CORS tambahan karena SPA dan API satu origin. Kalau Anda memakai domain terpisah untuk API (setup dua app), tambahkan origin frontend Anda ke header CORS di `cms-go/main.go` yang saat ini `Access-Control-Allow-Origin: *`.

## Langkah 8 — Volume untuk media (WAJIB)

**Application → Advanced → Volumes / Mounts → Add Mount**

- Type: Volume
- Name: `cms-uploads`
- Mount Path: `/app/uploads`

Tanpa ini, seluruh media library **hilang setiap redeploy** karena file disimpan di filesystem container, bukan di image. Direktori ini sudah dimiliki user non-root `app` di image, jadi tidak ada masalah permission.

## Langkah 9 — Deploy & verifikasi

Klik **Deploy**, lalu pantau log build (dua tahap: `npm run build`, lalu `go build`).

Checklist setelah status `running`:

```bash
# 1. API hidup
curl -s https://cms.example.com/api/health

# 2. SPA tersaji
curl -sI https://cms.example.com/ | head -1

# 3. Routing SPA tidak 404 (fallback index.html)
curl -sI https://cms.example.com/some/deep/route | head -1

# 4. Endpoint API yang salah tetap JSON 404, bukan HTML
curl -s https://cms.example.com/api/tidak-ada

# 5. Login admin bootstrap berhasil
curl -s -X POST https://cms.example.com/api/auth/login \
  -H 'Content-Type: application/json' \
  -d '{"email":"you@example.com","password":"ganti-dengan-yang-kuat"}'
```

Lalu di UI:

1. Login → **Media → Upload** satu gambar → buka gambarnya di tab baru (harus tampil dari `/uploads/...`).
2. **Redeploy** aplikasi (Deploy ulang tanpa perubahan kode).
3. Buka lagi URL gambar tadi → **masih tampil**. Kalau hilang, volume belum ter-mount pada path `/app/uploads`.
4. Cek **Trash** dan **History** berfungsi (soft-delete + revisi tersimpan di Postgres, bukan di disk).

## Langkah 10 — Object storage (MinIO), opsional

Default disk lokal berarti **satu container saja**: dua replika tidak bisa berbagi direktori. Begitu Anda perlu scaling horizontal, media di CDN, atau backup media terpisah dari server, pindah ke object storage — tanpa mengubah kode, cukup env.

**A. Buat MinIO di Dokploy:** Create Service → Database → **MinIO**. Catat endpoint internal (`minio:9000`), access key, dan secret key.

Satu catatan soal image: MinIO Inc. berhenti menerbitkan image pada Oktober 2025 dan meng-archive repo `minio/minio` pada Februari 2026 — repositori Docker Hub-nya kini hilang sepenuhnya, dan image resmi terakhir tidak lagi menerima patch keamanan. Template MinIO resmi Dokploy karena itu memakai fork komunitas yang aktif dirawat (**`pgsty/minio`**, drop-in: env, perintah `server`, dan tata letak `/data` sama), dan `docker-compose.dokploy.yml` di repo ini mengikuti pilihan yang sama. Kalau Anda ingin menghindari MinIO sepenuhnya, driver `s3` ini netral vendor: Garage, SeaweedFS, Ceph RGW, Cloudflare R2, dan Backblaze B2 semuanya bekerja dengan env `S3_*` yang sama.

**B. Set env di Application:**

```env
STORAGE_DRIVER=s3
S3_ENDPOINT=minio:9000            # host:port internal Dokploy
S3_BUCKET=cms-media
S3_ACCESS_KEY=...                  # dari service MinIO
S3_SECRET_KEY=...
S3_PATH_STYLE=true                 # MinIO butuh path-style; AWS S3 justru false
S3_CREATE_BUCKET=true              # bucket dibuat otomatis saat boot
# S3_PREFIX=cms/                   # opsional: namespace di dalam bucket
# S3_PUBLIC_BASE_URL=https://cdn.example.com/cms-media   # opsional, lihat di bawah
```

Bucket boleh privat. Tanpa `S3_PUBLIC_BASE_URL`, URL media tetap `/uploads/...` dan **di-stream oleh server ini** dari bucket — jadi tidak perlu bucket policy, CORS, atau aturan Traefik tambahan. Saat Anda pasang CDN atau membuat bucket publik, set `S3_PUBLIC_BASE_URL` dan URL yang baru akan absolut; URL lama `/uploads/...` tetap dilayani, sehingga media yang di-upload sebelum pergantian tidak rusak.

**C. Verifikasi setelah deploy:**

1. `curl -s https://cms.example.com/api/health | jq .capabilities.storage` → harus `"s3"` (sebelumnya `"local"`).
2. Upload satu gambar, lalu buka objeknya di konsol MinIO — file harus ada di dalam bucket, dan **tidak** ada di disk container.
3. Buka URL gambar dari UI → harus tampil (ini menguji jalur proxy/stream).
4. Hapus aset di Media Library → objeknya ikut hilang dari bucket.
5. Baru setelah itu scale aplikasi ke lebih dari satu replika.

Dua catatan penting untuk mode object storage:

- **Alt-text AI**: generator alt-text memuat gambar ke `<canvas crossorigin="anonymous">`, jadi bila Anda memakai `S3_PUBLIC_BASE_URL` (URL lintas-origin), bucket/CDN perlu mengizinkan CORS untuk domain studio Anda. Tanpa CORS fitur itu gagal dengan tenang (fallback), bukan crash. Mode proxy `/uploads/...` tidak terkena masalah ini karena satu origin.
- **Migrasi media lama**: objek yang sudah ada di disk tidak otomatis ikut pindah. Sebelum berganti driver, salin isi volume `/app/uploads` ke bucket dengan prefix yang sama (mis. `mc mirror /data/uploads minio/cms-media`), atau biarkan URL lama apa adanya bila masih memakai volume yang sama.

Untuk uji lokal sebelum menyentuh Dokploy:

```bash
STORAGE_DRIVER=s3 S3_ENDPOINT=minio:9000 S3_BUCKET=cms-media \
S3_ACCESS_KEY=cms-minio S3_SECRET_KEY=cms-minio-secret \
docker compose --profile minio -f docker-compose.dokploy.yml up --build
# konsol MinIO: http://localhost:9001
```

## Langkah 11 — Import schema dari frontend (opsional, tanpa konfigurasi)

Tab **Blueprints → Import schema from a deployed frontend** memindai URL frontend Anda dan mengusulkan koleksi beserta field-nya. Tidak ada env tambahan yang wajib; yang perlu Anda tahu:

- **Admin-only.** Endpoint `POST /api/introspect/scan` menolak Editor dan Viewer (403), dan pemindaian tidak membuat apa pun — penerapan tetap lewat `POST /api/collections`.
- **Butuh egress keluar** dari container (HTTPS ke frontend Anda). Kalau server tanpa internet keluar, pemindaian akan gagal dengan 502.
- **Alamat privat diblokir** secara default: loopback, `10/8`, `172.16/12`, `192.168/16`, link-local, dan `169.254.169.254` (metadata cloud). Ini yang mencegah endpoint ini jadi pintu SSRF ke jaringan internal Anda, dan blokir itu juga berlaku di **setiap hop redirect**.
- **`INTROSPECT_ALLOW_PRIVATE=1`** mematikan guard itu dan hanya boleh dipakai untuk fixture lokal/testing. Jangan pernah menyalakannya di server yang bisa diakses publik.

Setelan opsional:

```env
INTROSPECT_TIMEOUT_SECONDS=45   # batas total satu pemindaian (default 45)
INTROSPECT_MAX_BUNDLES=6        # maksimum file JS yang diunduh (default 6)
```

Kalau `GEMINI_API_KEY` di-set, hasil pemindaian dirapikan AI (nama, deskripsi, tipe field). Lapisan itu tidak pernah menambah atau menghapus field — ia hanya memperbaiki yang sudah ditemukan.

## Langkah 12 — MCP untuk agen (opsional, tanpa konfigurasi tambahan)

CMS ini sudah berbicara Model Context Protocol di **`https://cms.bulktube.pro/api/mcp`** — domain yang sama, port yang sama, sertifikat yang sama. Tidak ada env baru yang perlu Anda tambahkan di Dokploy, tidak ada port yang perlu diekspos, dan tidak ada kontainer tambahan.

Yang perlu Anda lakukan hanya memberi agennya **kunci dengan peran cukup**:

1. Studio → tab **API** → sub-tab **Rate Limits** → **Create API Key with Limit**
2. Pilih **Role**: `Viewer` (hanya baca), `Editor` (boleh menulis konten), atau `Admin` (semuanya)
3. Simpan kuncinya, lalu berikan ke klien MCP:

```json
{
  "mcpServers": {
    "apex-cms": {
      "command": "cms-mcp",
      "env": { "CMS_URL": "https://cms.bulktube.pro", "CMS_API_KEY": "cms_live_…" }
    }
  }
}
```

Untuk agen yang tidak bisa menjalankan proses lokal, endpoint HTTP-nya bisa dipanggil langsung:

```bash
curl -s https://cms.bulktube.pro/api/mcp \
  -H "x-api-key: cms_live_…" -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'
```

**Yang perlu Anda ingat soal keamanan:** kunci adalah kredensial penuh untuk apa yang diizinkan perannya. Kunci `Editor` bisa membuat, mengubah, mempublikasikan, dan memindahkan konten ke trash — persis seperti Editor manusia. Jadi:

- Berikan kunci `Viewer` kalau agennya hanya perlu membaca.
- Batasi **Scope** kuncinya ke koleksi yang memang boleh disentuh, kalau bukan `*`.
- Kunci tidak bisa dipakai untuk login ke studio sebagai manusia; ia hanya berlaku di API dan MCP, dan bisa dicabut kapan saja dari tab API.
- Rotasi `JWT_SECRET` **tidak** mematikan kunci API (yang disegel dengan `JWT_SECRET` adalah key provider AI, bukan kunci API). Kunci API dihapus atau dinonaktifkan dari studio.

---

## Update & rollback

- **Update:** push ke branch yang di-deploy, lalu **Deploy** (atau aktifkan auto-deploy dari Git webhook).
- **Rollback:** Deploy dari commit sebelumnya. Skema database bersifat idempoten dan aditif (semua migrasi memakai `IF NOT EXISTS`), jadi image lama tetap jalan di database baru.

## Troubleshooting

| Gejala | Penyebab & solusi |
|---|---|
| Container restart terus-menerus | Log akan menunjukkan `postgres: …`. Kalau `DATABASE_URL` diisi, **host-nya harus nama service DB di stack ini, yaitu `db`** (bukan `localhost`, bukan nama container di stack lain). Cara paling aman: **hapus** variabelnya dan pakai default compose |
| Situs blank / 404 di `/` | Tahap build `web` gagal atau `dist/` kosong; cek log build tahap `node` |
| Semua route dalam 404 JSON | `dist/index.html` tidak ditemukan saat runtime — pastikan image memuat `/app/dist` (Dockerfile sudah begitu) |
| `password authentication failed for user "cms"` | Password di `DATABASE_URL` tidak sama dengan yang di-set di service Postgres |
| Upload hilang setelah redeploy | Volume `/app/uploads` belum ditambahkan (Langkah 8) |
| Upload berhasil tapi gambar 404 | `UPLOAD_DIR` tidak sama dengan mount path; keduanya harus `/app/uploads` |
| Semua user ter-logout setelah deploy | `JWT_SECRET` berubah atau tidak di-set sama sekali |
| Log memuat `configuration check: N problems` | Bukan crash acak: ada N setelan yang salah dan semuanya sudah disebut satu per satu di blok itu. Perbaiki seluruhnya, lalu deploy sekali |
| Log memuat `startup: N problems` | Konfigurasi lolos pemeriksaan, tapi ada yang tidak bisa dijangkau: DB, bucket, atau keduanya (disebut bersamaan dalam satu boot) |
| Log memuat `[warning]` saja, server tetap jalan | Sengaja untuk kredensial contoh yang tidak membuat akun (placeholder Admin/AI). Pengecualiannya `JWT_SECRET`: kosong/placeholder itu `[fatal]` dan server tidak jalan, kecuali `ALLOW_DEV_JWT_SECRET=1` untuk pengembangan lokal |
| Log memuat `[warning] admin: ADMIN_EMAIL is still the documented placeholder …` | `ADMIN_EMAIL`/`ADMIN_PASSWORD` masih berisi nilai contoh, jadi **tidak ada** akun Admin yang dibuat — itu pengaman, bukan kegagalan. Isi nilai sungguhan, atau daftar lewat UI: akun pertama di database kosong otomatis jadi Admin |
| `hostname resolving error: lookup X … server misbehaving` | Host di `DATABASE_URL` tidak ada di jaringan Compose ini. Dua sebab yang paling sering: (a) `X` masih placeholder dari contoh env (`THE_DB_HOST`); (b) `X` adalah **nama user atau nama database**, bukan nama service — perhatikan bahwa `postgres://cms:pw@cms:5432/cms` punya `cms` di tiga tempat, dan satu-satunya yang harus nama service adalah yang **setelah `@`**: `db`. Solusinya sama untuk keduanya: **hapus `DATABASE_URL`** di Dokploy (default compose sudah menunjuk `db:5432`), lalu deploy ulang. Docker DNS (`127.0.0.11`) hanya mengenal nama di jaringan stack ini, jadi Postgres di stack/host lain tidak akan pernah bisa dipanggil dari sini |
| `JWT_SECRET` masih bernilai contoh (`hasil_openssl_rand_hex_32`) | Dikenali sebagai placeholder dan server **menolak boot**. Ganti dengan `openssl rand -hex 32` lalu deploy ulang; ingat key AI yang tersimpan ikut tidak terbaca karena disegel dengan turunan `JWT_SECRET` |
| `capabilities.jwtSecret` bernilai `development` | Sesi ditandatangani dengan secret yang dipublikasikan di repo ini — siapa pun yang membaca sumber bisa membuat token Admin. Set `JWT_SECRET` (`openssl rand -hex 32`) lalu deploy ulang |
| Webhook ke layanan luar gagal TLS | Seharusnya tidak terjadi: `ca-certificates` sudah ada di image. Kalau tetap gagal, cek egress jaringan server |
| Boot gagal dengan `storage: STORAGE_DRIVER=s3 requires …` | Env S3 kurang lengkap — pesan errornya menyebut variabel yang hilang. Server sengaja gagal saat boot, bukan saat upload pertama |
| Boot gagal `s3 bucket "…" unreachable at …` | Endpoint/host salah atau MinIO belum siap. Endpoint pakai `host:port` internal (mis. `minio:9000`), bukan `localhost` |
| Upload sukses tapi gambar 404/502 di mode s3 | Objek tidak ada di bucket, atau kredensial salah baca. Cek `capabilities.storage` di `/api/health` dan isi bucket di konsol MinIO |
| Media hilang setelah pindah driver | Objek lama masih di volume disk, tidak ikut pindah. Salin dengan `mc mirror` (lihat Langkah 10) |
| Build gagal di Nixpacks | Ganti Build Type ke **Dockerfile** (Langkah 4) |
| `Bind for 0.0.0.0:3000 failed: port is already allocated` | Compose Anda mem-publish port host 3000, yang sudah dipakai panel Dokploy sendiri. **Perbaikan cepat tanpa ubah kode:** set env `APP_PORT=8080` di service Dokploy lalu deploy ulang. **Perbaikan benar:** compose di repo ini kini memakai `expose: 3000` (Traefik yang mengarahkan domain), jadi tarik commit terbaru lalu deploy ulang |
| Container `unhealthy` dan domain tak jalan | Dokploy tidak me-root domain ke container yang healthcheck-nya gagal. Cek `/api/health` dari dalam container, atau hapus healthcheck dari compose bila lingkungan Anda memblokir loopback |
| Domain compose 404 walau deploy sukses | Domain pada compose diset lewat label Traefik: pastikan service `app`, port `3000`, lalu **redeploy** — perubahan domain pada compose tidak berlaku otomatis |
| Import schema: `… is a private address` | URL yang Anda tempel menunjuk ke jaringan internal (atau `localhost`). Pakai URL publik; guard SSRF sengaja menolaknya |
| Import schema: 502 / timeout | Container tidak bisa keluar ke internet, atau situsnya lambat. Cek egress server; naikkan `INTROSPECT_TIMEOUT_SECONDS` bila situsnya memang berat |
| Import schema: proposal kosong | Bundle frontend tidak menyebut `/api/content/<slug>` dan tidak ada sitemap. Pakai blueprint manual, atau arahkan pemindai ke halaman yang memuat daftar konten |
| Panel AI berlabel **Smart Fallback Engine** | Teks itu dibuat server, bukan model. Banner di panel menyebut alasannya: `not_configured` (belum ada key / key tidak terbaca setelah rotasi `JWT_SECRET`), `provider_error` (provider menolak — status dan pesannya dikutip apa adanya), atau `invalid_response` |
| AI menjawab `did not answer within …` | Batas waktu server habis sebelum provider selesai. Naikkan `AI_TIMEOUT_SECONDS` (mis. `300`); periksa juga bila proxy di depan server memutus koneksi lebih cepat |
| Studio bilang `Unexpected token '<', "<!DOCTYPE "... is not valid JSON` | Jawaban yang tiba bukan JSON: yang paling sering adalah **Cloudflare 524**, yaitu edge menyerah pada origin yang diam 100 detik, lalu mengirim halaman error-nya sendiri. Commit yang memuat heartbeat menutup ini — server kini mengirim satu newline tiap 10 detik selama menunggu. Kalau masih terjadi: turunkan `AI_HEARTBEAT_SECONDS` (mis. `5`), pilih model yang lebih cepat, atau naikkan batas waktu edge (Cloudflare Enterprise bisa, Free tidak) |

## Catatan keamanan produksi

- `JWT_SECRET` wajib diisi; `SEED_DEMO_USERS` biarkan `0`/kosong di production.
- Ganti password admin bootstrap setelah login pertama (UI: profil → ganti password, atau `PUT /api/auth/password`).
- Postgres tidak perlu di-expose ke internet; biarkan di jaringan internal Dokploy.
- Untuk Postgres terkelola di luar Dokploy yang mewajibkan TLS, ubah `sslmode` menjadi `require` di `DATABASE_URL`.
- Backup: aktifkan backup terjadwal pada service Postgres di Dokploy + salin berkala volume `cms-uploads`.
