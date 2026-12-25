package protocol

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"net"
	"strings"
	"testing"
	"time"
)

func TestReadLineSplitsOnlyAtLF(t *testing.T) {
	r := bufio.NewReader(strings.NewReader("\"가\u2028나\"\r\n\n{\"a\":1}"))
	for _, want := range []string{"\"가\u2028나\"", `{"a":1}`} {
		got, err := ReadLine(r)
		if err != nil || string(got) != want {
			t.Fatalf("got %q, %v; want %q", got, err, want)
		}
	}
	if _, err := ReadLine(r); err == nil {
		t.Fatal("no error at the end")
	}
}

func pair(t *testing.T) (*Peer, *Peer) {
	a, b := net.Pipe()
	pa, pb := NewPeer(a), NewPeer(b)
	t.Cleanup(func() { pa.Close(); pb.Close() })
	return pa, pb
}

func TestCalls(t *testing.T) {
	a, b := pair(t)
	release := make(chan struct{})
	b.Handle("slow", func(json.RawMessage) (any, error) {
		return Later(func() (any, error) { <-release; return "slow", nil }), nil
	})
	b.Handle("fast", func(p json.RawMessage) (any, error) { return p, nil })
	b.Handle("bad", func(json.RawMessage) (any, error) { return nil, Errorf(CodeNotWriter, "안 됨") })
	go a.Run()
	go b.Run()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()

	slow := make(chan string, 1)
	go func() {
		var s string
		_ = a.Call(ctx, "slow", nil, &s)
		slow <- s
	}()
	var got map[string]string
	if err := a.Call(ctx, "fast", map[string]string{"k": "<한글>\u2028"}, &got); err != nil || got["k"] != "<한글>\u2028" {
		t.Fatalf("fast: %v %v", got, err)
	}
	close(release)
	if s := <-slow; s != "slow" {
		t.Fatalf("slow: %q", s)
	}
	var e *Error
	if err := a.Call(ctx, "bad", nil, nil); !errors.As(err, &e) || e.Code != CodeNotWriter {
		t.Fatalf("bad: %v", err)
	}
	if err := a.Call(ctx, "none", nil, nil); !errors.As(err, &e) || e.Code != CodeMethodNotFound {
		t.Fatalf("none: %v", err)
	}
}

func TestCallEndsWithTheConnection(t *testing.T) {
	a, b := pair(t)
	b.Handle("never", func(json.RawMessage) (any, error) {
		go b.Close()
		return Later(func() (any, error) { select {} }), nil
	})
	go a.Run()
	go b.Run()
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := a.Call(ctx, "never", nil, nil); !errors.Is(err, ErrClosed) {
		t.Fatal(err)
	}
}
