#!/bin/sh
# cspell:ignore conntrack ctstate dport setpriv privs
set -eu

# Permit responses to Postdot's requests but refuse new connections on its network.
if [ -n "${POSTDOT_BROWSER_CONTROL_INTERFACE:-}" ]; then
    test -d "/sys/class/net/$POSTDOT_BROWSER_CONTROL_INTERFACE"
    for firewall in iptables ip6tables; do
        "$firewall" -A OUTPUT -o "$POSTDOT_BROWSER_CONTROL_INTERFACE" \
            -m conntrack ! --ctstate ESTABLISHED,RELATED -j REJECT
    done
fi

# Chromium runs as dedicated unprivileged users. Outbound connections use the filtering proxy.
iptables -A OUTPUT -m owner --uid-owner 65000-65003 -m conntrack --ctstate ESTABLISHED -j ACCEPT
iptables -A OUTPUT -m owner --uid-owner 65000-65003 -d 127.0.0.1 -p tcp --dport 3128 -j ACCEPT
iptables -A OUTPUT -m owner --uid-owner 65000-65003 -j REJECT
ip6tables -A OUTPUT -m owner --uid-owner 65000-65003 -j REJECT

umask 077
exec setpriv --bounding-set=-net_admin --no-new-privs node /app/server.mjs
