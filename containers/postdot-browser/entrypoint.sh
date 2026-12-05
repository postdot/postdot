#!/bin/sh
# cspell:ignore conntrack ctstate dport setpriv privs
set -eu

# Chromium runs as dedicated unprivileged users. Its only outbound socket can reach the filtering proxy.
iptables -A OUTPUT -m owner --uid-owner 65000-65003 -m conntrack --ctstate ESTABLISHED -j ACCEPT
iptables -A OUTPUT -m owner --uid-owner 65000-65003 -d 127.0.0.1 -p tcp --dport 3128 -j ACCEPT
iptables -A OUTPUT -m owner --uid-owner 65000-65003 -j REJECT
ip6tables -A OUTPUT -m owner --uid-owner 65000-65003 -j REJECT

umask 077
exec setpriv --bounding-set=-net_admin --no-new-privs node /app/server.mjs
