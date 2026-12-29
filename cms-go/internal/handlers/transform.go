package handlers

import (
	"bytes"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"image"
	"image/color"
	"image/gif"
	"image/jpeg"
	"image/png"
	"io"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/gin-gonic/gin"
	"golang.org/x/image/draw"
	_ "golang.org/x/image/webp"

	"moderncms/internal/introspect"
	"moderncms/internal/storage"
)

// TransformMedia mirrors GET /api/media/transform?id=<mediaId>&w=&h=&fit=&q=&format=
// On-the-fly resize/crop like Directus: contain (default, preserve
// aspect inside the box), cover (fill the box, center-crop), width or
// height alone scales proportionally. Output jpeg or png (auto picks
// png only when the source has alpha). Results are cacheable for a
// day at the edge; the ETag covers asset + parameters.
func (d *Deps) TransformMedia(c *gin.Context) {
	id := c.Query("id")
	if id == "" {
		fail(c, http.StatusBadRequest, "id query parameter (media asset id) is required")
		return
	}
	asset, err := d.Queries.GetMedia(c.Request.Context(), id)
	if err != nil || asset == nil {
		fail(c, http.StatusNotFound, "Media asset not found")
		return
	}
	w := clampDim(c.Query("w"))
	h := clampDim(c.Query("h"))
	if w == 0 && h == 0 {
		fail(c, http.StatusBadRequest, "give w and/or h (1-4000)")
		return
	}
	fit := c.Query("fit")
	if fit == "" {
		fit = "contain"
	}
	if fit != "contain" && fit != "cover" {
		fail(c, http.StatusBadRequest, "fit must be contain or cover")
		return
	}
	quality := 82
	if q, err := strconv.Atoi(c.Query("q")); err == nil && q >= 1 && q <= 100 {
		quality = q
	}
	format := strings.ToLower(c.Query("format"))
	if format == "" {
		format = "auto"
	}
	if format != "auto" && format != "jpeg" && format != "jpg" && format != "png" {
		fail(c, http.StatusBadRequest, "format must be auto, jpeg or png")
		return
	}

	etag := transformETag(asset.ID, asset.URL, w, h, fit, quality, format)
	if c.GetHeader("If-None-Match") == etag {
		c.Status(http.StatusNotModified)
		return
	}

	raw, err := d.readAssetBytes(c, asset.URL)
	if err != nil {
		fail(c, http.StatusBadGateway, "could not read source image: "+err.Error())
		return
	}
	src, _, err := image.Decode(bytes.NewReader(raw))
	if err != nil {
		fail(c, http.StatusUnsupportedMediaType, "source is not a decodable image (jpeg/png/gif/webp)")
		return
	}
	out := resizeImage(src, w, h, fit)

	var buf bytes.Buffer
	contentType := "image/jpeg"
	if format == "png" || (format == "auto" && hasAlpha(src)) {
		contentType = "image/png"
		err = png.Encode(&buf, out)
	} else {
		err = jpeg.Encode(&buf, flattenOnWhite(out), &jpeg.Options{Quality: quality})
	}
	if err != nil {
		fail(c, http.StatusInternalServerError, err.Error())
		return
	}
	c.Header("ETag", etag)
	c.Header("Cache-Control", "public, s-maxage=86400, stale-while-revalidate=604800")
	UploadSecurityHeaders(c)
	c.Data(http.StatusOK, contentType, buf.Bytes())
}

func clampDim(s string) int {
	n, err := strconv.Atoi(s)
	if err != nil || n < 1 {
		return 0
	}
	if n > 4000 {
		return 4000
	}
	return n
}

func transformETag(parts ...interface{}) string {
	sum := sha256.Sum256([]byte(fmt.Sprint(parts...)))
	return `"` + hex.EncodeToString(sum[:16]) + `"`
}

// readAssetBytes loads a stored asset: local/S3 via the storage
// driver, external URLs through the SSRF guard.
func (d *Deps) readAssetBytes(c *gin.Context, url string) ([]byte, error) {
	if strings.HasPrefix(url, "/uploads/") && d.Storage != nil {
		// LocalStore is deliberately not an Opener (that switches the
		// /uploads route to the proxy), so read its files directly.
		if local, ok := d.Storage.(*storage.LocalStore); ok {
			key := strings.TrimPrefix(url, "/uploads/")
			clean := path.Clean("/" + key)
			full := filepath.Join(local.Dir, filepath.FromSlash(strings.TrimPrefix(clean, "/")))
			if !strings.HasPrefix(full, filepath.Clean(local.Dir)+string(filepath.Separator)) {
				return nil, fmt.Errorf("invalid asset path")
			}
			return os.ReadFile(full)
		}
		obj, err := storage.Open(c.Request.Context(), d.Storage, strings.TrimPrefix(url, "/uploads/"))
		if err != nil {
			return nil, err
		}
		defer obj.Body.Close()
		return io.ReadAll(io.LimitReader(obj.Body, 25<<20))
	}
	if strings.HasPrefix(url, "http://") || strings.HasPrefix(url, "https://") {
		client := introspect.PublicHTTPClient(30 * time.Second)
		req, err := http.NewRequestWithContext(c.Request.Context(), http.MethodGet, url, nil)
		if err != nil {
			return nil, err
		}
		req.Header.Set("User-Agent", "ApexCMS-Transform/1.0")
		resp, err := client.Do(req)
		if err != nil {
			return nil, err
		}
		defer resp.Body.Close()
		if resp.StatusCode != http.StatusOK {
			return nil, fmt.Errorf("source answered %d", resp.StatusCode)
		}
		return io.ReadAll(io.LimitReader(resp.Body, 25<<20))
	}
	return nil, fmt.Errorf("unsupported asset URL")
}

func resizeImage(src image.Image, w, h int, fit string) image.Image {
	bounds := src.Bounds()
	sw, sh := bounds.Dx(), bounds.Dy()
	if fit == "cover" && w > 0 && h > 0 {
		scale := maxFloat(float64(w)/float64(sw), float64(h)/float64(sh))
		cropW, cropH := int(float64(w)/scale), int(float64(h)/scale)
		x0 := bounds.Min.X + (sw-cropW)/2
		y0 := bounds.Min.Y + (sh-cropH)/2
		dst := image.NewRGBA(image.Rect(0, 0, w, h))
		draw.CatmullRom.Scale(dst, dst.Bounds(), src, image.Rect(x0, y0, x0+cropW, y0+cropH), draw.Over, nil)
		return dst
	}
	// contain / single dimension: preserve aspect, never upscale.
	scale := 1.0
	if w > 0 {
		scale = minFloat(scale, float64(w)/float64(sw))
	}
	if h > 0 {
		scale = minFloat(scale, float64(h)/float64(sh))
	}
	dw, dh := maxInt(1, int(float64(sw)*scale+0.5)), maxInt(1, int(float64(sh)*scale+0.5))
	dst := image.NewRGBA(image.Rect(0, 0, dw, dh))
	draw.CatmullRom.Scale(dst, dst.Bounds(), src, bounds, draw.Over, nil)
	return dst
}

func hasAlpha(img image.Image) bool {
	bounds := img.Bounds()
	stepX, stepY := maxInt(1, bounds.Dx()/64), maxInt(1, bounds.Dy()/64)
	for y := bounds.Min.Y; y < bounds.Max.Y; y += stepY {
		for x := bounds.Min.X; x < bounds.Max.X; x += stepX {
			if _, _, _, a := img.At(x, y).RGBA(); a < 0xffff {
				return true
			}
		}
	}
	return false
}

func flattenOnWhite(img image.Image) image.Image {
	bounds := img.Bounds()
	dst := image.NewRGBA(bounds)
	draw.Draw(dst, bounds, &image.Uniform{color.White}, image.Point{}, draw.Src)
	draw.Draw(dst, bounds, img, bounds.Min, draw.Over)
	return dst
}

func minFloat(a, b float64) float64 {
	if a < b {
		return a
	}
	return b
}
func maxFloat(a, b float64) float64 {
	if a > b {
		return a
	}
	return b
}
func maxInt(a, b int) int {
	if a > b {
		return a
	}
	return b
}

// gif registers its decoder via image/gif import side effects in Decode.
var _ = gif.Decode
