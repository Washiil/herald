#!/bin/sh
set -eu

nft -f /etc/firewall.nft
# Docker, slirp4netns and pasta use different DNS addresses. Allow only the
# configured IPv4 resolvers on port 53, including pasta's link-local forwarder.
awk '$1 == "nameserver" && $2 ~ /^[0-9.]+$/ {print $2}' /etc/resolv.conf |
while read -r resolver; do
    nft add element inet herald resolvers "{ $resolver }"
done
# PID 1 must handle termination explicitly so Podman can stop the helper promptly.
trap 'exit 0' TERM INT
touch /tmp/ready
sleep infinity &
wait
