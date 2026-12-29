# SDKs

Apex CMS clients are available in the repository for TypeScript, Python, PHP, and Go. Each one wraps the same CMS API. Choose the guide for your runtime to see its installation options and method examples.

| SDK | Runtime | Source |
|---|---|---|
| [TypeScript](../sdk/README.md) | Node.js 18+ or a runtime with Fetch | `sdk/` |
| [Python](../sdk-python/README.md) | Python 3.9+ | `sdk-python/` |
| [PHP](../sdk-php/README.md) | PHP 8.0+ with cURL | `sdk-php/` |
| [Go](../sdk-go/README.md) | Go 1.22+ | `sdk-go/` |

## Install from a checkout

Run these commands from the Apex CMS repository root. Choose the section for your runtime.

### TypeScript

Build the package and install it into your app. Replace the paths with your checkout and application paths.

```bash
npm --prefix sdk install
npm --prefix sdk run build
cd /path/to/your-app
npm install /path/to/Modern-headless-CMS/sdk
```

### Python

```bash
python -m pip install ./sdk-python
```

### PHP

The SDK has a single source file you can load with `require_once`. For Composer integration, add `sdk-php` as a local path repository.

### Go

In your Go app, point the module at the SDK from your Apex checkout.

```bash
go mod edit -require=github.com/lerryleer33/Modern-headless-CMS/sdk-go@v0.0.0
go mod edit -replace=github.com/lerryleer33/Modern-headless-CMS/sdk-go=/path/to/Modern-headless-CMS/sdk-go
go mod tidy
```

## Read published content

Use the root URL of your CMS, including the scheme and port when needed. The SDK adds the `/api` prefix. Use a collection slug you have published, such as `posts` from [Getting started](getting-started.md).

```ts
import { createClient } from '@apex-cms/sdk';

const cms = createClient({ baseUrl: 'http://localhost:3000' });
const { items, total } = await cms.content('posts').list({ limit: 10 });
console.log(items, total);
```

## Authenticate server-side integrations

A public reader can omit the key. Use a collection-scoped Viewer key for authenticated reads or an Editor key for writes. Pass the key from a server-side environment variable. See [Permissions](permissions.md) for scope and quota settings.

Most SDK failures expose the HTTP status. Check the base URL and slug for 404, the key for 401, the role or collection scope for 403, the field values for 422, and the key quota for 429. Use the [API reference](api-reference.md) when building a raw HTTP integration.
