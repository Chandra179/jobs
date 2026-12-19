GO ?= go
GOLANGCI_LINT ?= golangci-lint
NPM ?= npm
PODMAN ?= podman
WRANGLER_VERSION ?= 4.170.0
WRANGLER ?= npx --yes wrangler@$(WRANGLER_VERSION)
WRANGLER_CONFIG ?= wrangler.jsonc

BINARY ?= bin/jobs-server
APP_ENVIRONMENT ?= dev
SQLITE_DSN ?= jobs.db
BADGER_DIR ?= jobs

.PHONY: all build run test lint fmt tidy verify migrate-up podman-build \
	web-install web-dev web-build web-lint web-typecheck cf-local cf-deploy cf-parity

all: verify lint test build

build:
	@mkdir -p "$(dir $(BINARY))"
	CGO_ENABLED=0 $(GO) build -trimpath -o "$(BINARY)" ./server/cmd/example

run:
	APP_ENVIRONMENT="$(APP_ENVIRONMENT)" SQLITE_DSN="$(SQLITE_DSN)" BADGER_DIR="$(BADGER_DIR)" $(GO) run ./server/cmd/example

test:
	$(GO) test -short -race -count=1 ./...

lint:
	$(GOLANGCI_LINT) run ./...

fmt:
	gofmt -w $$(find server -type f -name '*.go' -print)

tidy:
	$(GO) mod tidy

verify:
	$(GO) mod verify

migrate-up:
	$(GO) run github.com/pressly/goose/v3/cmd/goose@latest -dir server/store/migrations/sqlite sqlite3 "$(SQLITE_DSN)" up

podman-build:
	$(PODMAN) build -t jobs-server .

web-install:
	$(NPM) --prefix web ci

web-dev:
	$(NPM) --prefix web run dev

web-build:
	$(NPM) --prefix web run build

web-lint:
	$(NPM) --prefix web run lint

web-typecheck:
	$(NPM) --prefix web run typecheck

cf-local: web-build
	$(WRANGLER) dev -c "$(WRANGLER_CONFIG)" --local

cf-deploy: web-build
	@node deploy/verify-edge.mjs origin
	@$(WRANGLER) secret list -c "$(WRANGLER_CONFIG)" --format json | node deploy/verify-edge.mjs secret
	$(WRANGLER) deploy -c "$(WRANGLER_CONFIG)"
	@node deploy/verify-edge.mjs public

cf-parity: web-build
	@: "$${JOBS_PARITY_DIR:?Set JOBS_PARITY_DIR to the absolute directory of the captured vendor JSON files}"
	cp scripts/cloudflare-parity-queries.json "$$JOBS_PARITY_DIR/queries.json"
	$(GO) test ./server/internal/jobs -run '^TestCloudflareReference$$' -count=1
	node scripts/cloudflare-parity.mjs
