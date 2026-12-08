# Dashing Boulders build targets
BINARY  := dashing-boulders
PKG     := ./cmd/dashing-boulders
VERSION ?= $(shell git describe --tags --always --dirty 2>/dev/null || echo dev)
LDFLAGS := -s -w -buildid= -X main.version=$(VERSION)
# CGO must stay off: Landlock/capability changes are applied to all threads
# with syscall.AllThreadsSyscall, which is unavailable with cgo.
export CGO_ENABLED := 0
GOFLAGS := -trimpath

.PHONY: all build run dev test test-go test-js vet fmt check certs release docker install clean

all: check build

build:
	go build $(GOFLAGS) -ldflags '$(LDFLAGS)' -o build/$(BINARY) $(PKG)

run: build
	./build/$(BINARY) -data-dir ./data

# serve web/ from disk so edits to JS/CSS show up on reload
dev: build
	./build/$(BINARY) -data-dir ./data -static-dir ./web -access-log -log-level debug

test: test-go test-js

test-go:
	go test ./...

test-js:
	node --test test/*.test.mjs

vet:
	go vet ./...
	GOOS=linux GOARCH=arm64 go vet ./internal/harden
	GOOS=darwin go vet ./...

fmt:
	gofmt -w .

check: vet test
	@test -z "$$(gofmt -l .)" || (echo "gofmt needed:"; gofmt -l .; exit 1)
	go run $(PKG) -check

certs:
	./scripts/gen-selfsigned.sh -o ./tls

release:
	@for arch in amd64 arm64; do \
	  GOOS=linux GOARCH=$$arch go build $(GOFLAGS) -ldflags '$(LDFLAGS)' -o build/$(BINARY)-linux-$$arch $(PKG) && \
	  echo "built build/$(BINARY)-linux-$$arch"; \
	done

docker:
	docker build -t dashing-boulders:$(VERSION) .

install: build
	sudo ./scripts/install.sh

clean:
	go clean
	rm -f build/$(BINARY) build/$(BINARY)-linux-amd64 build/$(BINARY)-linux-arm64
