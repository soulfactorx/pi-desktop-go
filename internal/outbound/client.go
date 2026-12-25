// Package outbound makes the requests that leave this machine work also on
// Android, where Go finds neither name servers nor all certificates.
package outbound

import (
	"context"
	"crypto/tls"
	"crypto/x509"
	"net"
	"net/http"
	"os"
	"path/filepath"
	"runtime"
	"strings"
	"sync/atomic"
	"time"
)

// Client gives up on a request, its answer read to the end, after timeout.
func Client(timeout time.Duration) *http.Client {
	t := http.DefaultTransport.(*http.Transport).Clone()
	if runtime.GOOS == "android" {
		etc := filepath.Join(os.Getenv("PREFIX"), "etc") // Termux's
		t.DialContext = (&net.Dialer{Timeout: 10 * time.Second, Resolver: resolver(nameservers(filepath.Join(etc, "resolv.conf")))}).DialContext
		if pem, err := os.ReadFile(filepath.Join(etc, "tls", "cert.pem")); err == nil {
			roots, err := x509.SystemCertPool()
			if err != nil {
				roots = x509.NewCertPool()
			}
			roots.AppendCertsFromPEM(pem)
			t.TLSClientConfig = &tls.Config{RootCAs: roots}
		}
	}
	return &http.Client{Transport: t, Timeout: timeout}
}

// resolver asks the servers in turn. Android has no /etc/resolv.conf, where
// a Go program built without cgo looks for them.
func resolver(servers []string) *net.Resolver {
	var turn atomic.Uint32
	return &net.Resolver{PreferGo: true, Dial: func(ctx context.Context, network, _ string) (net.Conn, error) {
		server := servers[int(turn.Add(1)-1)%len(servers)]
		return (&net.Dialer{Timeout: 5 * time.Second}).DialContext(ctx, network, server)
	}}
}

// nameservers reads the servers in a resolv.conf; public ones follow, for
// when it has none.
func nameservers(file string) []string {
	var list []string
	b, _ := os.ReadFile(file)
	for line := range strings.Lines(string(b)) {
		if f := strings.Fields(line); len(f) > 1 && f[0] == "nameserver" && net.ParseIP(f[1]) != nil {
			list = append(list, net.JoinHostPort(f[1], "53"))
		}
	}
	return append(list, "1.1.1.1:53", "8.8.8.8:53")
}

// Registry is where npm's packages come from, for this user.
func Registry() string {
	if r := os.Getenv("npm_config_registry"); r != "" {
		return strings.TrimRight(r, "/")
	}
	return "https://registry.npmjs.org"
}
