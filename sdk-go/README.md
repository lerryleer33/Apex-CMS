# Apex CMS Go SDK

Official Go client for [Apex CMS](../../docs/README.md) (Modern Headless CMS).
Zero dependencies, Go 1.22+.

```bash
go get github.com/lerryleer33/Modern-headless-CMS/sdk-go
```

```go
package main

import (
	"context"
	"fmt"

	apexcms "github.com/lerryleer33/Modern-headless-CMS/sdk-go"
)

func main() {
	cms := apexcms.New("https://apexcms.id", "cms_...") // key optional for public reads
	posts, err := cms.Content("posts").List(context.Background(), apexcms.ListOptions{Limit: 10})
	if err != nil {
		panic(err)
	}
	for _, p := range posts.Items {
		fmt.Println(p.Slug, p.Data["title"])
	}
	fmt.Println(cms.Media.TransformURL("media_id", 800, 0, ""))
}
```

Full API mirrors the TypeScript SDK: collections, content CRUD + publish,
media list/import/transform, GraphQL, forms, comments, analytics, AI translate.
Errors are `*apexcms.Error` with `Status`.
