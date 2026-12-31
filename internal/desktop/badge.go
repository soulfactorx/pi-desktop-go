package desktop

import (
	"bytes"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"math"
)

// Badged is the icon, a PNG, with a red dot in its lower right corner. The dot
// is large, because a tray shows the icon 16 pixels wide, and what is around it
// is cut out, so that it stands out from the icon on any taskbar.
func Badged(icon []byte) ([]byte, error) {
	from, err := png.Decode(bytes.NewReader(icon))
	if err != nil {
		return nil, err
	}
	b := from.Bounds()
	to := image.NewNRGBA(image.Rect(0, 0, b.Dx(), b.Dy()))
	size := float64(min(b.Dx(), b.Dy()))
	r, gap := size*0.29, size*0.07
	x, y := float64(b.Dx())-r, float64(b.Dy())-r
	red := image.NewUniform(color.NRGBA{R: 0xff, G: 0x3b, B: 0x30, A: 0xff})
	draw.DrawMask(to, to.Rect, from, b.Min, disc{to.Rect, x, y, r + gap, true}, image.Point{}, draw.Src)
	draw.DrawMask(to, to.Rect, red, image.Point{}, disc{to.Rect, x, y, r, false}, image.Point{}, draw.Over)
	var out bytes.Buffer
	err = png.Encode(&out, to)
	return out.Bytes(), err
}

// disc is a mask with a smooth edge: a filled circle, or all but that.
type disc struct {
	in      image.Rectangle
	x, y, r float64
	outside bool
}

func (d disc) ColorModel() color.Model { return color.AlphaModel }
func (d disc) Bounds() image.Rectangle { return d.in }
func (d disc) At(x, y int) color.Color {
	far := math.Hypot(float64(x)+0.5-d.x, float64(y)+0.5-d.y)
	a := uint8(255 * min(max(d.r-far+0.5, 0), 1))
	if d.outside {
		a = 255 - a
	}
	return color.Alpha{A: a}
}
