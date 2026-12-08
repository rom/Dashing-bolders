// Package web embeds the browser client (HTML, CSS, JavaScript).
package web

import "embed"

// Files holds the static web client.
//
//go:embed index.html favicon.svg manifest.webmanifest css js
var Files embed.FS
