.DEFAULT_GOAL := help
SECURE_MODES := secure secure-dev secure-tailscale secure-funnel secure-import secure-check
.PHONY: help dev local tailscale funnel status build test check $(SECURE_MODES)

ifneq ($(word 2,$(filter dev local tailscale funnel $(SECURE_MODES),$(MAKECMDGOALS))),)
$(error Choose one run mode at a time)
endif

help:
	@printf '%s\n' \
	  'Herald  ·  choose one mode and press Ctrl+C to stop' \
	  '' \
	  '  make secure      Rootless Podman or Docker, configured local dashboard' \
	  '  make secure-dev  Container with local Vite hot reload' \
	  '  make secure-tailscale / secure-funnel  Container with private / PUBLIC HTTPS' \
	  '  make secure-import  Copy stopped local guild data into an empty container volume' \
	  '  make secure-check   Test isolation with disposable storage and no credentials' \
	  '' \
	  'Native modes run task code directly on this machine' \
	  '  make dev         Local app and Vite hot reload (also make local)' \
	  '  make tailscale   Private HTTPS on your tailnet' \
	  '  make funnel      PUBLIC HTTPS on the internet, Discord login only' \
	  '' \
	  '  make status      Show Tailscale sharing rules' \
	  '  make build       Rebuild the dashboard' \
	  '  make test        Run tests' \
	  '  make check       Typecheck, lint and run all tests'

$(SECURE_MODES):
	@exec bun --no-env-file src/secure.ts $@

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
