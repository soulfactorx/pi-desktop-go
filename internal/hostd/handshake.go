package hostd

import (
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net"
	"os"
	"strings"
	"time"

	"github.com/soulfactorx/pi-desktop-go/internal/protocol"
)

// Before JSON-RPC the two ends show each other that they know the token, a
// file only this user can read:
//
//	daemon → {"piDesktopAuth":1,"nonce":S}
//	client → {"nonce":C,"proof":HMAC(token, "client:"+S)}
//	daemon → {"proof":HMAC(token, "server:"+C)}
//
// The client passes nothing on before the daemon has proved itself: a
// request may hold an API key.

const (
	authWait    = 5 * time.Second
	authLineMax = 4096
)

type authLine struct {
	Auth  int    `json:"piDesktopAuth,omitempty"`
	Nonce string `json:"nonce,omitempty"`
	Proof string `json:"proof,omitempty"`
}

func random(n int) string {
	b := make([]byte, n)
	_, _ = rand.Read(b) // never fails
	return hex.EncodeToString(b)
}

func proof(token, role, nonce string) string {
	m := hmac.New(sha256.New, []byte(token))
	io.WriteString(m, role+":"+nonce)
	return hex.EncodeToString(m.Sum(nil))
}

// readAuth reads one line a byte at a time, so that nothing after it is
// taken from who reads next.
func readAuth(c net.Conn) (authLine, error) {
	var line []byte
	var b [1]byte
	for {
		if _, err := io.ReadFull(c, b[:]); err != nil {
			return authLine{}, fmt.Errorf("인증 중에 연결이 끊겼습니다: %w", err)
		}
		if b[0] == '\n' {
			break
		}
		if line = append(line, b[0]); len(line) > authLineMax {
			return authLine{}, errors.New("인증 줄이 너무 깁니다")
		}
	}
	var a authLine
	if err := json.Unmarshal(line, &a); err != nil {
		return authLine{}, errors.New("인증 줄을 읽을 수 없습니다")
	}
	return a, nil
}

func writeAuth(c net.Conn, a authLine) error {
	b, err := protocol.Encode(a)
	if err != nil {
		return err
	}
	_, err = c.Write(b)
	return err
}

func serverHandshake(c net.Conn, token string) error {
	_ = c.SetDeadline(time.Now().Add(authWait))
	defer c.SetDeadline(time.Time{})
	nonce := random(16)
	if err := writeAuth(c, authLine{Auth: 1, Nonce: nonce}); err != nil {
		return err
	}
	a, err := readAuth(c)
	if err != nil {
		return err
	}
	if a.Nonce == "" || !hmac.Equal([]byte(a.Proof), []byte(proof(token, "client", nonce))) {
		return errors.New("인증에 실패했습니다")
	}
	return writeAuth(c, authLine{Proof: proof(token, "server", a.Nonce)})
}

func clientHandshake(c net.Conn, token func() (string, error)) error {
	_ = c.SetDeadline(time.Now().Add(authWait))
	defer c.SetDeadline(time.Time{})
	hello, err := readAuth(c)
	if err != nil {
		return err
	}
	if hello.Auth != 1 || hello.Nonce == "" {
		return errors.New("데몬의 인사가 아닙니다")
	}
	secret, err := token()
	if err != nil {
		return fmt.Errorf("데몬 인증 토큰을 읽지 못했습니다: %w", err)
	}
	nonce := random(16)
	if err := writeAuth(c, authLine{Nonce: nonce, Proof: proof(secret, "client", hello.Nonce)}); err != nil {
		return err
	}
	a, err := readAuth(c)
	if err != nil || !hmac.Equal([]byte(a.Proof), []byte(proof(secret, "server", nonce))) {
		return errors.New("Host Agent 데몬의 신원을 확인하지 못했습니다. 다른 프로그램이 같은 이름의 소켓이나 파이프를 쓰고 있을 수 있습니다")
	}
	return nil
}

func readToken() (string, error) {
	b, err := os.ReadFile(tokenPath())
	return strings.TrimSpace(string(b)), err
}

// writeToken puts a new token in place whole: a half-written one is never read.
func writeToken(token string) error {
	tmp := fmt.Sprintf("%s.%d.tmp", tokenPath(), os.Getpid())
	if err := os.WriteFile(tmp, []byte(token), 0o600); err != nil {
		return err
	}
	return os.Rename(tmp, tokenPath())
}
