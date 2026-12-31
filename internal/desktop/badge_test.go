package desktop

import (
	"bytes"
	"image/color"
	"image/png"
	"os"
	"testing"
)

func TestBadged(t *testing.T) {
	icon, err := os.ReadFile("../../build/icon.png")
	if err != nil {
		t.Fatal(err)
	}
	got, err := Badged(icon)
	if err != nil {
		t.Fatal(err)
	}
	was, _ := png.Decode(bytes.NewReader(icon))
	now, err := png.Decode(bytes.NewReader(got))
	if err != nil {
		t.Fatal(err)
	}
	if now.Bounds() != was.Bounds() {
		t.Fatalf("size %v, not %v", now.Bounds(), was.Bounds())
	}
	at := func(x, y int) color.NRGBA { return color.NRGBAModel.Convert(now.At(x, y)).(color.NRGBA) }
	if c := at(727, 727); c != (color.NRGBA{R: 0xff, G: 0x3b, B: 0x30, A: 0xff}) {
		t.Errorf("the dot is %v", c)
	}
	if c := at(727, 400); c.A != 0 {
		t.Errorf("around the dot is %v, not cut out", c)
	}
	if want := color.NRGBAModel.Convert(was.At(300, 300)); at(300, 300) != want {
		t.Errorf("the icon changed: %v, not %v", at(300, 300), want)
	}
	if _, err := Badged([]byte("no picture")); err == nil {
		t.Error("no error for what is no picture")
	}
}
