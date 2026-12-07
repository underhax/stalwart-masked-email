SHELL := /bin/bash

.PHONY: install biome biome-fix biome-migrate typecheck test coverage build ext-lint static-scan bump package audit outdated outdated-all security-trivy secrets-scan verify clean clean-all

install:
	npm ci --ignore-scripts

biome:
	biome ci --error-on-warnings .

biome-fix:
	biome check --write .

biome-migrate:
	biome migrate --write

typecheck:
	npm run typecheck

test:
	npm test

coverage:
	npm run coverage

build:
	npm run build

ext-lint:
	npm run lint:ext

static-scan:
	set -euo pipefail; \
	test -d dist; \
	if grep -rnE 'innerHTML|outerHTML|insertAdjacentHTML|eval\(|new Function|<all_urls>' dist; then exit 1; fi; \
	maps="$$(find dist -name '*.map')"; \
	if [ -n "$$maps" ]; then printf '%s\n' "$$maps"; exit 1; fi

bump:
	@set -euo pipefail; \
	version="$(VERSION)"; \
	if [[ ! "$$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$$ ]]; then \
		printf 'Usage: make bump VERSION=X.Y.Z\n' >&2; \
		exit 1; \
	fi; \
	node -e 'const fs = require("node:fs"); const v = process.argv[1]; for (const p of ["public/manifest.json", "package.json", "package-lock.json"]) { const d = JSON.parse(fs.readFileSync(p, "utf8")); d.version = v; if (p === "package-lock.json" && d.packages && d.packages[""]) { d.packages[""].version = v; } fs.writeFileSync(p, JSON.stringify(d, null, 2) + "\n"); }' "$$version"; \
	biome format --write package.json public/manifest.json

package: build ext-lint static-scan
	@set -euo pipefail; \
	version="$$(node -e 'const fs = require("node:fs"); process.stdout.write(JSON.parse(fs.readFileSync("public/manifest.json", "utf8")).version);')"; \
	./node_modules/.bin/web-ext build --source-dir dist --artifacts-dir web-ext-artifacts --filename "stalwart-masked-email-$${version}.xpi" --overwrite-dest

audit:
	npm ls --all
	npm audit

outdated:
	npm outdated

outdated-all:
	npm outdated --all

security-trivy:
	trivy fs --include-dev-deps --severity CRITICAL,HIGH --exit-code 1 .

secrets-scan:
	gitleaks detect --source . --no-git --no-color --exit-code 1

verify: biome typecheck test audit build ext-lint static-scan security-trivy secrets-scan

clean:
	rm -rf coverage dist web-ext-artifacts

clean-all: clean
	rm -rf node_modules
