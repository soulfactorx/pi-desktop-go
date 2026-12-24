// Package protocol is what the app and the host daemon say to each other:
// JSON-RPC 2.0, one message a line. The method names and message shapes are
// pi-desktop's, so its daemon tests can be run against this daemon.
package protocol

import (
	"bufio"
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"sync"
	"time"
)

// Error codes: JSON-RPC's own, and this protocol's from -32000 on.
const (
	CodeMethodNotFound   = -32601
	CodeInvalidParams    = -32602
	CodeInternal         = -32603
	CodeConnectionClosed = -32000
	CodeSessionNotFound  = -32010
	CodePiNotFound       = -32011
	CodeNotWriter        = -32012
)

// Error is a JSON-RPC error, sent as it is.
type Error struct {
	Code    int    `json:"code"`
	Message string `json:"message"`
	Data    any    `json:"data,omitempty"`
}

func (e *Error) Error() string { return e.Message }

// Errorf makes an Error with a code.
func Errorf(code int, format string, args ...any) *Error {
	return &Error{Code: code, Message: fmt.Sprintf(format, args...)}
}

// ErrClosed is what calls in flight end with when the connection goes.
var ErrClosed = &Error{Code: CodeConnectionClosed, Message: "연결이 닫혔습니다"}

// Encode makes one line of v. HTML characters stay as they are: what Pi
// wrote is passed on unchanged.
func Encode(v any) ([]byte, error) {
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil { // Encode ends with the newline
		return nil, err
	}
	return b.Bytes(), nil
}

// ReadLine reads up to the next LF, and only LF: U+2028 may stand inside a
// JSON string. A CR before it is dropped, and so are empty lines. The last
// line may have no LF.
func ReadLine(r *bufio.Reader) ([]byte, error) {
	for {
		line, err := r.ReadBytes('\n')
		line = bytes.TrimSuffix(bytes.TrimSuffix(line, []byte("\n")), []byte("\r"))
		if len(line) > 0 {
			return line, nil
		}
		if err != nil {
			return nil, err
		}
	}
}

// Later is a handler's result that takes time. The handler itself runs in
// the order the requests came; what it returns as Later runs beside others.
type Later func() (any, error)

// Handler answers a request.
type Handler func(params json.RawMessage) (any, error)

type message struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  json.RawMessage `json:"params,omitempty"`
	Result  json.RawMessage `json:"result,omitempty"`
	Error   *Error          `json:"error,omitempty"`
}

type outMessage struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id,omitempty"`
	Method  string          `json:"method,omitempty"`
	Params  any             `json:"params,omitempty"`
}

type outResult struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Result  any             `json:"result"`
}

type outError struct {
	JSONRPC string          `json:"jsonrpc"`
	ID      json.RawMessage `json:"id"`
	Error   *Error          `json:"error"`
}

type reply struct {
	result json.RawMessage
	err    error
}

// maxQueued is how much may wait for a peer that doesn't read. Past it the
// connection is closed rather than a message dropped: whoever was behind
// connects again and goes on from the last event it has.
const maxQueued = 256 << 20

// Peer is one end of a connection.
type Peer struct {
	conn     io.ReadWriteCloser
	handlers map[string]Handler
	notified map[string]func(json.RawMessage)

	mu      sync.Mutex
	cond    *sync.Cond
	out     [][]byte
	bytes   int
	nextID  int64
	pending map[string]chan reply
	closing bool // no more is taken; what is queued still goes out
	closed  chan struct{}
	once    sync.Once
	flushed chan struct{}
}

// NewPeer makes the peer; set Handle and On, then Run it.
func NewPeer(conn io.ReadWriteCloser) *Peer {
	p := &Peer{conn: conn, handlers: map[string]Handler{}, notified: map[string]func(json.RawMessage){},
		pending: map[string]chan reply{}, closed: make(chan struct{}), flushed: make(chan struct{})}
	p.cond = sync.NewCond(&p.mu)
	go p.write()
	return p
}

// Handle answers method with h.
func (p *Peer) Handle(method string, h Handler) { p.handlers[method] = h }

// On hears the notifications of method, in order.
func (p *Peer) On(method string, f func(json.RawMessage)) { p.notified[method] = f }

// Done is closed when the connection is.
func (p *Peer) Done() <-chan struct{} { return p.closed }

// Run reads until the connection ends.
func (p *Peer) Run() {
	defer p.Close()
	r := bufio.NewReaderSize(p.conn, 64<<10)
	for {
		line, err := ReadLine(r)
		if err != nil {
			return
		}
		var m message
		if json.Unmarshal(line, &m) != nil || m.JSONRPC != "2.0" {
			continue
		}
		switch {
		case m.Method != "" && m.ID != nil:
			p.answer(m)
		case m.Method != "":
			if f := p.notified[m.Method]; f != nil {
				f(m.Params)
			}
		case m.ID != nil:
			p.mu.Lock()
			ch := p.pending[string(m.ID)]
			delete(p.pending, string(m.ID))
			p.mu.Unlock()
			if ch == nil {
				continue
			}
			if m.Error != nil {
				ch <- reply{err: m.Error}
			} else {
				ch <- reply{result: m.Result}
			}
		}
	}
}

func (p *Peer) answer(m message) {
	h := p.handlers[m.Method]
	if h == nil {
		p.send(outError{"2.0", m.ID, Errorf(CodeMethodNotFound, "알 수 없는 메서드: %s", m.Method)})
		return
	}
	finish := func(v any, err error) {
		if err != nil {
			var e *Error
			if !errors.As(err, &e) {
				e = &Error{Code: CodeInternal, Message: err.Error()}
			}
			p.send(outError{"2.0", m.ID, e})
			return
		}
		p.send(outResult{"2.0", m.ID, v})
	}
	v, err := h(m.Params)
	if later, ok := v.(Later); ok && err == nil {
		go func() { finish(later()) }()
		return
	}
	finish(v, err)
}

// Notify sends a notification. It never waits for the other end.
func (p *Peer) Notify(method string, params any) {
	p.send(outMessage{JSONRPC: "2.0", Method: method, Params: params})
}

// Call sends a request and waits for its answer; into may be nil.
func (p *Peer) Call(ctx context.Context, method string, params, into any) error {
	return p.Start(method, params)(ctx, into)
}

// Start sends a request and returns how to wait for its answer: the request
// has its place among the others when Start returns.
func (p *Peer) Start(method string, params any) func(ctx context.Context, into any) error {
	ch := make(chan reply, 1)
	p.mu.Lock()
	p.nextID++
	id := json.RawMessage(fmt.Sprint(p.nextID))
	p.pending[string(id)] = ch
	p.mu.Unlock()
	forget := func() {
		p.mu.Lock()
		delete(p.pending, string(id))
		p.mu.Unlock()
	}
	sent := p.send(outMessage{"2.0", id, method, params})
	return func(ctx context.Context, into any) error {
		if sent != nil {
			forget()
			return sent
		}
		var r reply
		select {
		case r = <-ch:
		case <-p.closed:
			// The answer may have come just before the end.
			select {
			case r = <-ch:
			default:
				forget()
				return ErrClosed
			}
		case <-ctx.Done():
			forget()
			return ctx.Err()
		}
		if r.err != nil || into == nil {
			return r.err
		}
		return json.Unmarshal(r.result, into)
	}
}

func (p *Peer) send(v any) error {
	b, err := Encode(v)
	if err != nil {
		return err
	}
	p.mu.Lock()
	if p.closing {
		p.mu.Unlock()
		return ErrClosed
	}
	p.out = append(p.out, b)
	p.bytes += len(b)
	over := p.bytes > maxQueued
	p.cond.Signal()
	p.mu.Unlock()
	if over {
		p.Close()
		return ErrClosed
	}
	return nil
}

func (p *Peer) write() {
	defer close(p.flushed)
	for {
		p.mu.Lock()
		for len(p.out) == 0 && !p.closing {
			p.cond.Wait()
		}
		batch := p.out
		p.out, p.bytes = nil, 0
		p.mu.Unlock()
		if len(batch) == 0 {
			return
		}
		if _, err := p.conn.Write(bytes.Join(batch, nil)); err != nil {
			go p.Close()
			return
		}
	}
}

// CloseAfter sends what is queued, for up to d, and then closes.
func (p *Peer) CloseAfter(d time.Duration) {
	p.mu.Lock()
	p.closing = true
	p.cond.Signal()
	p.mu.Unlock()
	select {
	case <-p.flushed:
	case <-time.After(d):
	}
	p.Close()
}

// Close ends the connection now.
func (p *Peer) Close() {
	p.once.Do(func() {
		p.mu.Lock()
		p.closing = true
		p.out = nil
		p.cond.Signal()
		p.mu.Unlock()
		close(p.closed)
		p.conn.Close()
	})
}
