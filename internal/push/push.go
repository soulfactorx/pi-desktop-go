// Package push sends notices to browsers through their makers' push services
// (Web Push), so that they come also when the browser sleeps or is closed.
// What a notice says is encrypted for the browser it goes to.
package push

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"sync"
	"time"

	webpush "github.com/SherClockHolmes/webpush-go"

	"github.com/soulfactorx/pi-desktop-go/internal/outbound"
)

// Subscription is what a browser gives to be sent notices with.
type Subscription = webpush.Subscription

// Message is what the service worker (frontend/public/sw.js) shows.
type Message struct {
	Title   string `json:"title"`
	Text    string `json:"text"`
	Host    string `json:"host"`
	Session string `json:"session"`
}

// Center keeps this program's keys and the browsers that want notices, in
// one file that only this user can read.
type Center struct {
	file   string
	client *http.Client

	mu     sync.Mutex
	loaded bool
	kept   kept
}

type kept struct {
	PublicKey     string         `json:"publicKey"`
	PrivateKey    string         `json:"privateKey"`
	Subscriptions []Subscription `json:"subscriptions"`
}

func New(file string) *Center { return &Center{file: file, client: outbound.Client(20 * time.Second)} }

// load reads the file, or makes the keys the first time. A file that can't
// be understood is made anew: the pages see another key and subscribe again.
func (c *Center) load() error {
	if c.loaded {
		return nil
	}
	b, err := os.ReadFile(c.file)
	if err != nil && !errors.Is(err, os.ErrNotExist) {
		return err
	}
	var k kept
	if json.Unmarshal(b, &k) != nil || k.PublicKey == "" || k.PrivateKey == "" {
		k = kept{}
		if k.PrivateKey, k.PublicKey, err = webpush.GenerateVAPIDKeys(); err != nil {
			return err
		}
		if err := c.save(k); err != nil {
			return err
		}
	}
	c.kept, c.loaded = k, true
	return nil
}

func (c *Center) save(k kept) error {
	b, err := json.MarshalIndent(k, "", "  ")
	if err != nil {
		return err
	}
	if err := os.MkdirAll(filepath.Dir(c.file), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(c.file+".new", b, 0o600); err != nil {
		return err
	}
	return os.Rename(c.file+".new", c.file)
}

// Key is the public key a browser subscribes with.
func (c *Center) Key() (string, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	err := c.load()
	return c.kept.PublicKey, err
}

// Subscribe adds a browser.
func (c *Center) Subscribe(s Subscription) error {
	if !strings.HasPrefix(s.Endpoint, "https://") || s.Keys.Auth == "" || s.Keys.P256dh == "" {
		return errors.New("알림을 받을 주소가 올바르지 않습니다")
	}
	c.mu.Lock()
	defer c.mu.Unlock()
	if err := c.load(); err != nil {
		return err
	}
	if slices.Contains(c.kept.Subscriptions, s) {
		return nil
	}
	return c.set(append(without(c.kept.Subscriptions, s.Endpoint), s))
}

func (c *Center) set(list []Subscription) error {
	k := c.kept
	k.Subscriptions = list
	if err := c.save(k); err != nil {
		return err
	}
	c.kept = k
	return nil
}

func without(list []Subscription, endpoint string) []Subscription {
	return slices.DeleteFunc(slices.Clone(list), func(s Subscription) bool { return s.Endpoint == endpoint })
}

// Send sends m to every browser, and forgets those that are no more. It
// tells how many push services took it, and why others did not.
func (c *Center) Send(ctx context.Context, m Message) (int, error) {
	c.mu.Lock()
	err := c.load()
	k := c.kept
	c.mu.Unlock()
	if err != nil || len(k.Subscriptions) == 0 {
		return 0, err
	}
	body, err := json.Marshal(m)
	if err != nil {
		return 0, err
	}
	body = slices.Clip(body) // each send appends to it
	errs := make([]error, len(k.Subscriptions))
	var wait sync.WaitGroup
	for i, s := range k.Subscriptions {
		wait.Go(func() { errs[i] = c.send(ctx, k, s, body) })
	}
	wait.Wait()
	sent := 0
	for i, err := range errs {
		if err == nil {
			sent++
		} else if errors.Is(err, errGone) {
			c.mu.Lock()
			_ = c.set(without(c.kept.Subscriptions, k.Subscriptions[i].Endpoint))
			c.mu.Unlock()
		}
	}
	return sent, errors.Join(errs...)
}

var errGone = errors.New("브라우저가 알림 받기를 그만두었습니다")

func (c *Center) send(ctx context.Context, k kept, s Subscription, body []byte) error {
	r, err := webpush.SendNotificationWithContext(ctx, body, &s, &webpush.Options{
		HTTPClient:      c.client,
		Subscriber:      "https://github.com/soulfactorx/pi-desktop-go", // whom a push service may ask
		TTL:             3600,
		Urgency:         webpush.UrgencyHigh, // else a sleeping phone shows it late
		VAPIDPublicKey:  k.PublicKey,
		VAPIDPrivateKey: k.PrivateKey,
	})
	if err != nil {
		return err
	}
	defer r.Body.Close()
	switch {
	case r.StatusCode == http.StatusNotFound || r.StatusCode == http.StatusGone:
		return errGone
	case r.StatusCode >= 300:
		why, _ := io.ReadAll(io.LimitReader(r.Body, 300))
		return fmt.Errorf("푸시 서버가 거절했습니다 (%d): %s", r.StatusCode, strings.TrimSpace(string(why)))
	}
	return nil
}
