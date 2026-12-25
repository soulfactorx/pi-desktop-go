package webserver

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/sha256"
	"crypto/tls"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"fmt"
	"math/big"
	"net"
	"os"
	"path/filepath"
	"strings"
	"time"
)

// certificate returns the app's own certificate, kept in file with its key,
// and its fingerprint. Nobody signed it: a browser warns before the first
// visit, and only the fingerprint proves that this is the app. It is made
// again only when it is about to end, so that browsers warn once.
func certificate(file string) (tls.Certificate, string, error) {
	if b, err := os.ReadFile(file); err == nil {
		c, err := tls.X509KeyPair(b, b)
		if err == nil && time.Now().Before(c.Leaf.NotAfter.AddDate(0, -1, 0)) {
			return c, fingerprint(c), nil
		}
	}
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		return tls.Certificate{}, "", err
	}
	serial, err := rand.Int(rand.Reader, new(big.Int).Lsh(big.NewInt(1), 120))
	if err != nil {
		return tls.Certificate{}, "", err
	}
	t := &x509.Certificate{
		SerialNumber: serial, Subject: pkix.Name{CommonName: "Pi Desktop"},
		NotBefore: time.Now().Add(-time.Hour), NotAfter: time.Now().AddDate(2, 0, 0),
		KeyUsage: x509.KeyUsageDigitalSignature, ExtKeyUsage: []x509.ExtKeyUsage{x509.ExtKeyUsageServerAuth},
		DNSNames: []string{"localhost"}, IPAddresses: append(addresses(), net.IPv4(127, 0, 0, 1), net.IPv6loopback),
	}
	der, err := x509.CreateCertificate(rand.Reader, t, t, &key.PublicKey, key)
	if err != nil {
		return tls.Certificate{}, "", err
	}
	secret, err := x509.MarshalPKCS8PrivateKey(key)
	if err != nil {
		return tls.Certificate{}, "", err
	}
	b := append(pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), pem.EncodeToMemory(&pem.Block{Type: "PRIVATE KEY", Bytes: secret})...)
	if err := writeSecret(file, b); err != nil {
		return tls.Certificate{}, "", err
	}
	c, err := tls.X509KeyPair(b, b)
	return c, fingerprint(c), err
}

// fingerprint is a certificate's SHA-256 as browsers show it.
func fingerprint(c tls.Certificate) string {
	if len(c.Certificate) == 0 {
		return ""
	}
	return strings.ReplaceAll(fmt.Sprintf("% X", sha256.Sum256(c.Certificate[0])), " ", ":")
}

// writeSecret puts b in the place of file at once, for this user alone.
func writeSecret(file string, b []byte) error {
	if err := os.MkdirAll(filepath.Dir(file), 0o700); err != nil {
		return err
	}
	if err := os.WriteFile(file+".new", b, 0o600); err != nil {
		return err
	}
	return os.Rename(file+".new", file)
}

// addresses are this machine's on the networks it is in. Android doesn't let
// programs list them; there, the ones it would reach other private networks
// from are found (nothing is sent for that).
func addresses() []net.IP {
	var found []net.IP
	add := func(ip net.IP) {
		v4 := ip.To4()
		if v4 == nil || v4.IsLoopback() || v4.IsLinkLocalUnicast() {
			return
		}
		for _, f := range found {
			if f.Equal(v4) {
				return
			}
		}
		found = append(found, v4)
	}
	if list, err := net.InterfaceAddrs(); err == nil {
		for _, a := range list {
			if n, ok := a.(*net.IPNet); ok {
				add(n.IP)
			}
		}
	}
	if len(found) > 0 {
		return found
	}
	// The last is Tailscale's.
	for _, there := range []string{"192.168.0.1", "192.168.1.1", "192.168.43.2", "10.0.0.1", "172.16.0.1", "100.100.100.100"} {
		if c, err := net.Dial("udp4", there+":9"); err == nil {
			add(c.LocalAddr().(*net.UDPAddr).IP)
			_ = c.Close()
		}
	}
	return found
}
