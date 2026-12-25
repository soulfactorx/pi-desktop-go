// Command devserver serves the UI and the App's methods over HTTP on
// 127.0.0.1, for working on the UI in a browser and for browser tests, where
// the desktop window can't be built or isn't wanted. It asks for no password.
//
//	go run ./cmd/build -host          # the daemon's program, once
//	go run ./cmd/devserver            # then npm run dev in frontend/
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"

	"github.com/soulfactorx/pi-desktop-go/internal/app"
	"github.com/soulfactorx/pi-desktop-go/internal/hostd"
	"github.com/soulfactorx/pi-desktop-go/internal/webserver"
)

func main() {
	port := flag.Int("port", 34117, "port on 127.0.0.1")
	dist := flag.String("dist", "frontend/dist", "built UI to serve")
	flag.Parse()
	a := app.New()
	defer app.Stop(a)
	app.SetDoor(a, webserver.NewDoor(a, os.DirFS(*dist), hostd.Home()))
	go app.Push(context.Background(), a)
	addr := fmt.Sprintf("127.0.0.1:%d", *port)
	log.Printf("Pi Desktop dev server on http://%s", addr)
	log.Fatal(http.ListenAndServe(addr, webserver.Handler(a, os.DirFS(*dist))))
}
