package handlers

import (
	"image"
	"image/color"
	"testing"
)

func TestResizeImage(t *testing.T) {
	src := image.NewRGBA(image.Rect(0, 0, 400, 200))
	for y := 0; y < 200; y++ {
		for x := 0; x < 400; x++ {
			src.Set(x, y, color.RGBA{200, 100, 50, 255})
		}
	}
	if got := resizeImage(src, 100, 0, "contain").Bounds(); got.Dx() != 100 || got.Dy() != 50 {
		t.Fatalf("contain width-only = %v, want 100x50", got)
	}
	if got := resizeImage(src, 100, 100, "contain").Bounds(); got.Dx() != 100 || got.Dy() != 50 {
		t.Fatalf("contain box = %v, want 100x50", got)
	}
	if got := resizeImage(src, 100, 100, "cover").Bounds(); got.Dx() != 100 || got.Dy() != 100 {
		t.Fatalf("cover = %v, want 100x100", got)
	}
	if got := resizeImage(src, 800, 0, "contain").Bounds(); got.Dx() != 400 {
		t.Fatalf("contain must not upscale, got %v", got)
	}
	if hasAlpha(src) {
		t.Fatal("opaque image reported alpha")
	}
}
