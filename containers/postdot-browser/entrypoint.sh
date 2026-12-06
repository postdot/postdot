#!/bin/sh
# cspell:ignore conntrack ctstate dport setpriv privs reuid regid
set -eu

BROWSER_UID=65000
BROWSER_GID=65000
PROXY_UID=65100
PROXY_GID=65100

# Permit responses to Postdot's requests but refuse new connections on its network.
if [ -n "${POSTDOT_BROWSER_CONTROL_INTERFACE:-}" ]; then
    test -d "/sys/class/net/$POSTDOT_BROWSER_CONTROL_INTERFACE"
    for firewall in iptables ip6tables; do
        "$firewall" -A OUTPUT -o "$POSTDOT_BROWSER_CONTROL_INTERFACE" \
            -m conntrack ! --ctstate ESTABLISHED,RELATED -j REJECT
    done
fi

# The control server and Chromium share the unprivileged browser user.
# They may only answer incoming control requests or talk on loopback (proxy and CDP).
for firewall in iptables ip6tables; do
    "$firewall" -A OUTPUT -m owner --uid-owner "$BROWSER_UID" \
        -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
    "$firewall" -A OUTPUT -m owner --uid-owner "$BROWSER_UID" -o lo -j ACCEPT
    "$firewall" -A OUTPUT -m owner --uid-owner "$BROWSER_UID" -j REJECT
done

mkdir -p /profiles /run/chromium
chown "$BROWSER_UID:$BROWSER_GID" /profiles /run/chromium
chmod 0700 /profiles /run/chromium

umask 077

# Start the filtering egress proxy under its own unprivileged user without the control token.
env -u POSTDOT_BROWSER_TOKEN setpriv \
    --reuid="$PROXY_UID" \
    --regid="$PROXY_GID" \
    --clear-groups \
    --bounding-set=-all \
    --inh-caps=-all \
    --no-new-privs \
    node /app/proxy.mjs &

# Wait briefly for the loopback proxy listener before serving browser commands.
node -e "
const net = require('node:net');
const deadline = Date.now() + 5000;
(function check() {
    const socket = net.connect(3128, '127.0.0.1');
    socket.once('connect', () => { socket.destroy(); process.exit(0); });
    socket.once('error', () => {
        socket.destroy();
        if (Date.now() > deadline) process.exit(1);
        setTimeout(check, 25);
    });
})();
"

export POSTDOT_BROWSER_EXTERNAL_PROXY=1
exec setpriv \
    --reuid="$BROWSER_UID" \
    --regid="$BROWSER_GID" \
    --clear-groups \
    --bounding-set=-all \
    --inh-caps=-all \
    --no-new-privs \
    node /app/server.mjs
