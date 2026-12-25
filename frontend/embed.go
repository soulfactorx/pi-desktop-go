// Package frontend holds the built UI (npm run build), for the programs that
// serve it.
package frontend

import "embed"

// Dist is the built UI, under "dist".
//
//go:embed all:dist
var Dist embed.FS
