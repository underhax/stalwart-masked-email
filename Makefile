SHELL := /bin/bash

.PHONY: install biome biome-fix biome-migrate typecheck test coverage build ext-lint static-scan audit outdated outdated-all security-trivy secrets-scan verify clean clean-all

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
