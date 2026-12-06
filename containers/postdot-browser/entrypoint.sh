#!/bin/sh
# cspell:ignore conntrack ctstate dport setpriv privs reuid regid userns apparmor
set -eu

BROWSER_UID=65000
BROWSER_GID=65000
PROXY_UID=65100
PROXY_GID=65100

ALLOW_UNSANDBOXED="${POSTDOT_BROWSER_ALLOW_UNSANDBOXED:-false}"
case "$ALLOW_UNSANDBOXED" in
    true|false) ;;
    *)
        echo "postdot-browser: invalid POSTDOT_BROWSER_ALLOW_UNSANDBOXED value '$ALLOW_UNSANDBOXED' (use 'true' or 'false')." >&2
        exit 1
        ;;
esac

FIREWALLS="iptables"
if [ -e /proc/net/if_inet6 ]; then
    FIREWALLS="iptables ip6tables"
fi

# Permit responses to Postdot's requests but refuse new connections on its network.
if [ -n "${POSTDOT_BROWSER_CONTROL_INTERFACE:-}" ]; then
    if [ ! -d "/sys/class/net/$POSTDOT_BROWSER_CONTROL_INTERFACE" ]; then
        echo "postdot-browser: control interface '$POSTDOT_BROWSER_CONTROL_INTERFACE' not found (available: $(ls -1 /sys/class/net | tr '\n' ' '))" >&2
        exit 1
    fi
    for firewall in $FIREWALLS; do
        "$firewall" -A OUTPUT -o "$POSTDOT_BROWSER_CONTROL_INTERFACE" \
            -m conntrack ! --ctstate ESTABLISHED,RELATED -j REJECT
    done
fi

# The control server and Chromium share the unprivileged browser user.
# They may only answer incoming control requests or talk on loopback (proxy and CDP).
for firewall in $FIREWALLS; do
    "$firewall" -A OUTPUT -m owner --uid-owner "$BROWSER_UID" \
        -m conntrack --ctstate ESTABLISHED,RELATED -j ACCEPT
    "$firewall" -A OUTPUT -m owner --uid-owner "$BROWSER_UID" -o lo -j ACCEPT
    "$firewall" -A OUTPUT -m owner --uid-owner "$BROWSER_UID" -j REJECT
done

mkdir -p /profiles /run/chromium
chown "$BROWSER_UID:$BROWSER_GID" /profiles /run/chromium
chmod 0700 /profiles /run/chromium

umask 077

# Verify Chromium's user-namespace sandbox can start unless the operator explicitly opted out.
if [ "$ALLOW_UNSANDBOXED" = "true" ]; then
    echo "postdot-browser: WARNING: POSTDOT_BROWSER_ALLOW_UNSANDBOXED=true is set; Chromium will run with --no-sandbox. Non-root UID isolation, capability drop, seccomp, and egress proxy filtering remain active." >&2
else
    if ! probe_err=$(setpriv \
        --reuid="$BROWSER_UID" \
        --regid="$BROWSER_GID" \
        --clear-groups \
        --bounding-set=-all \
        --inh-caps=-all \
        --no-new-privs \
        unshare --user --map-root-user --pid --net --fork true 2>&1); then
        cat >&2 <<EOF
postdot-browser: Chromium's user-namespace sandbox cannot start on this host (${probe_err:-permission denied}).
On Ubuntu 24.04 and later, AppArmor restricts unprivileged user namespaces by default.
Recommended fix: install the postdot-browser AppArmor profile on the host:
  sudo install -m 0644 containers/postdot-browser/apparmor-profile /etc/apparmor.d/postdot-browser
  sudo apparmor_parser -r -W /etc/apparmor.d/postdot-browser
Then attach security_opt: [apparmor=postdot-browser] in compose.override.yaml, and keep seccomp=./containers/postdot-browser/seccomp.json configured.
If this host cannot load an AppArmor profile or permit unprivileged user namespaces, you may explicitly opt out of Chromium's internal sandbox by setting POSTDOT_BROWSER_ALLOW_UNSANDBOXED=true.
EOF
        exit 1
    fi
fi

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
if ! node -e "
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
"; then
    echo "postdot-browser: egress proxy failed to bind on 127.0.0.1:3128 within 5s" >&2
    exit 1
fi

export POSTDOT_BROWSER_EXTERNAL_PROXY=1
export POSTDOT_BROWSER_ALLOW_UNSANDBOXED="$ALLOW_UNSANDBOXED"
exec setpriv \
    --reuid="$BROWSER_UID" \
    --regid="$BROWSER_GID" \
    --clear-groups \
    --bounding-set=-all \
    --inh-caps=-all \
    --no-new-privs \
    node /app/server.mjs
