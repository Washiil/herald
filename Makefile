.DEFAULT_GOAL := help
.PHONY: help dev local tailscale funnel status build test check

ifneq ($(word 2,$(filter dev local tailscale funnel,$(MAKECMDGOALS))),)
$(error Choose one run mode at a time)
endif

help:
	@printf '%s\n' \
	  'Herald  ·  choose one mode and press Ctrl+C to stop' \
	  '' \
	  '  make dev         Local app and Vite hot reload (also make local)' \
	  '  make tailscale   Private HTTPS on your tailnet' \
	  '  make funnel      PUBLIC HTTPS on the internet, Discord login only' \
	  '' \
	  '  make status      Show Tailscale sharing rules' \
	  '  make build       Rebuild the dashboard' \
	  '  make test        Run tests' \
	  '  make check       Typecheck, lint and run all tests'

dev local:
	@exec bun src/index.ts dev

tailscale funnel:
	@bun run admin:ensure
	@test -s admin/build/index.html || { echo "Dashboard build missing. Run make build." >&2; exit 1; }
	@exec bun src/index.ts $@

status:
	@tailscale serve status

build:
	@bun run admin:build

test:
	@bun test --no-env-file

check:
	@bun run check
