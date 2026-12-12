# Only this small, separate helper can configure the private network namespace.
FROM docker.io/library/alpine:3.23@sha256:469c9ea410b9215eaee7976ba6c0639039b444be8e5d638f7abbada189971eb2 AS firewall
RUN apk add --no-cache nftables
COPY docker/firewall.nft docker/firewall.sh /etc/
CMD ["sh", "/etc/firewall.sh"]

FROM docker.io/oven/bun:1.4.5-debian@sha256:3dddea58e1f8f2240eca906b023fedb944f9a8352515a35309fd0c879fe00aaa AS base
WORKDIR /app
COPY package.json bun.lock tsconfig.json ./
COPY admin/package.json admin/

# Vite needs Node. Neither Node nor the frontend toolchain goes into the bot.
FROM docker.io/library/node:24-bookworm-slim@sha256:115c0283a4266dd3efe6c0cd3841738842d8fd66fb8b4fd2eebbaee2ff7d27b8 AS node
FROM base AS dashboard
COPY --from=node /usr/local/bin/node /usr/local/bin/node
RUN bun install --frozen-lockfile --ignore-scripts
COPY admin/ admin/
COPY src/admin/api.ts src/admin/
RUN RAYON_NUM_THREADS=2 NODE_OPTIONS=--max-old-space-size=1536 bun run admin:build

FROM base AS dependencies
RUN bun install --production --frozen-lockfile --ignore-scripts

FROM base AS herald
COPY --from=dependencies /app/node_modules node_modules/
COPY --from=dashboard /app/admin/build admin/build/
COPY src/ src/
RUN install -d -m 0700 -o bun -g bun /data
USER bun
ENTRYPOINT ["bun", "--no-env-file", "src/index.ts", "container"]
