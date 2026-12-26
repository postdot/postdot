#!/bin/sh
# Installs Postdot with Docker Compose, or updates the installation of this folder.
#
#     curl -fsSL https://postdot.app/install.sh | sh
#     curl -fsSL https://postdot.app/install.sh | sh -s -- --domain postdot.example.com
#
# It writes compose.yaml and .env in a folder of its own, starts the published image and prints
# the address where the first account is created. It never changes a secret that exists, installs
# nothing on the host, and asks for no administrator right beyond the use of Docker.
set -eu

VERSION=0.13.0
IMAGE=ghcr.io/postdot/postdot:0.13.0@sha256:20cc8135ca7dbcb6b525354e984a1df1e29d929d93cb722cff85630060eee977
POSTDOT_SOURCE=8721be13af44dc37ce2b790f946bbb48cfbc58ae
FILES="https://raw.githubusercontent.com/postdot/postdot/$POSTDOT_SOURCE"
GUIDE=https://postdot.app/docs/installation

usage() {
    cat <<EOF
Installs or updates Postdot $VERSION with Docker Compose.

  --dir FOLDER      where to keep compose.yaml and .env (default: ./postdot)
  --port NUMBER     port on this machine (default: 3000, or the next free one)
  --domain NAME     serve this domain over HTTPS, with Caddy and a certificate of its own
  --volume NAME     Docker volume that holds the data (default: postdot-data)
  --yes             update without asking
  --help            this text
EOF
}

say() { printf '%s\n' "$*"; }
step() { printf '  %s\n' "$*"; }
fail() {
    printf '\nPostdot was not installed: %s\n' "$1" >&2
    shift
    for line in "$@"; do printf '  %s\n' "$line" >&2; done
    exit 1
}

# Everything is in a function, called on the last line: a download cut in the middle runs nothing.
main() {
    dir=postdot
    port=
    domain=
    volume=
    yes=false
    # Run again from the folder of an installation, it updates that one.
    if [ -f .env ] && [ -f compose.yaml ] && grep -q '^POSTDOT_PUBLISHER_ENCRYPTION_KEY=' .env; then dir=.; fi
    while [ $# -gt 0 ]; do
        case "$1" in
            --dir | --port | --domain | --volume)
                [ $# -ge 2 ] || fail "$1 needs a value."
                case "$1" in
                    --dir) dir=$2 ;;
                    --port) port=$2 ;;
                    --domain) domain=$2 ;;
                    --volume) volume=$2 ;;
                esac
                shift 2
                ;;
            --yes)
                yes=true
                shift
                ;;
            --help)
                usage
                return 0
                ;;
            *) fail "$1 is not an option." "--help lists them." ;;
        esac
    done
    case "$port" in *[!0-9]*) fail "the port must be a number." ;; esac
    case "$domain" in
        '') ;;
        *[!a-zA-Z0-9.-]* | .* | *. | *..*) fail "$domain is not a domain name." "Give the name alone, without https:// or a path." ;;
        *.*) ;;
        *) fail "$domain is not a domain name." "It has at least one dot, such as postdot.example.com." ;;
    esac
    case "$volume" in *[!a-zA-Z0-9_.-]*) fail "a volume name takes letters, digits, dots, hyphens and underscores." ;; esac

    check_tools
    mkdir -p "$dir" || fail "the folder $dir cannot be created."
    cd "$dir"
    if [ -f .env ]; then update; else install; fi
}

check_tools() {
    command -v curl >/dev/null 2>&1 || fail "curl is missing."
    command -v docker >/dev/null 2>&1 ||
        fail "Docker is missing." "Install it first: https://docs.docker.com/engine/install/"
    if ! problem=$(docker info --format '{{.ServerVersion}}' 2>&1 >/dev/null); then
        case "$problem" in
            *"permission denied"*)
                fail "this account may not use Docker." \
                    "Run the command as a member of the docker group, or as root." ;;
            *) fail "Docker is installed but does not answer." "Start it, then run this command again." ;;
        esac
    fi
    compose=$(docker compose version --short 2>/dev/null | sed 's/^v//') || compose=
    major=${compose%%.*}
    rest=${compose#*.}
    minor=${rest%%.*}
    case "$major$minor" in '' | *[!0-9]*) fail "Docker Compose is missing." "Postdot needs version 2.36 or newer: https://docs.docker.com/compose/install/" ;; esac
    if [ "$major" -lt 2 ] || { [ "$major" -eq 2 ] && [ "$minor" -lt 36 ]; }; then
        fail "Docker Compose $compose is too old." "Postdot needs version 2.36 or newer."
    fi
}

secret() {
    if command -v openssl >/dev/null 2>&1; then openssl rand -hex 32; else od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; fi
}

fetch() {
    curl -fsSL --retry 3 --output "$2.part" "$FILES/$1" ||
        fail "$1 could not be downloaded." "Check the connection, then run this command again."
    mv "$2.part" "$2"
}

# The value of a name in .env, without quotes.
setting() { sed -n "s/^$1=//p" .env | tail -n 1 | sed "s/^[\"']//; s/[\"']\$//"; }

# Something answers on this port, whatever it speaks.
taken() {
    code=0
    curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$1/" || code=$?
    [ "$code" -ne 7 ]
}

install() {
    say "Installing Postdot $VERSION in $(pwd)"
    if [ -f compose.yaml ]; then
        fail "this folder has a compose.yaml of something else." "Choose another folder with --dir."
    fi
    volume=${volume:-postdot-data}
    # Its data is written with keys that are not here: starting on it would lock both out.
    if docker volume inspect "$volume" >/dev/null 2>&1; then
        fail "the Docker volume $volume already holds data." \
            "To update that installation, run this command from the folder that has its .env file." \
            "To install a second one, add --dir another-folder --volume another-name."
    fi
    if [ -z "$port" ]; then
        port=3000
        while taken "$port"; do
            port=$((port + 1))
            [ "$port" -le 3020 ] || fail "no port is free between 3000 and 3020." "Choose one with --port."
        done
    elif taken "$port"; then
        fail "port $port is already used on this machine." "Choose another with --port."
    fi
    origin=http://127.0.0.1:$port
    if [ -n "$domain" ]; then
        origin=https://$domain
        for busy in 80 443; do
            if taken "$busy"; then
                fail "port $busy is already used, and HTTPS needs it." \
                    "Install without --domain and point your proxy at Postdot: https://postdot.app/docs/reverse-proxy"
            fi
        done
    fi

    fetch compose.yaml compose.yaml
    step "Deployment file downloaded"
    if [ -n "$domain" ]; then write_proxy; fi

    # Written apart and moved at the end: an .env that exists is always complete.
    (
        umask 077
        cat >.env.part <<EOF
# Settings of this Postdot. Keep a copy of this file somewhere safe and out of Git: without
# POSTDOT_PUBLISHER_ENCRYPTION_KEY, the accounts you connect can no longer be read.
# Every option: $FILES/compose.env.example
POSTDOT_IMAGE=$IMAGE
POSTDOT_HTTP_PORT=$port
BETTER_AUTH_URL=$origin
POSTDOT_WEB_ORIGIN=$origin
BETTER_AUTH_SECRET=$(secret)
POSTDOT_MEDIA_PUBLIC_URL_SECRET=$(secret)
POSTDOT_PUBLISHER_ENCRYPTION_KEY=$(secret)
POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID=v1
POSTDOT_MEDIA_STORE=local
POSTDOT_MEDIA_STORE_ID=local-default
POSTDOT_DATA_VOLUME=$volume
LOG_LEVEL=error
EOF
        if [ -n "$domain" ]; then say 'POSTDOT_TRUSTED_PROXIES=172.30.77.10/32' >>.env.part; fi
    )
    mv .env.part .env
    step "Secrets created in .env"

    start
    token=$(docker compose exec -T postdot cat /data/bootstrap-token 2>/dev/null | tr -d '\r\n') || token=
    say
    if [ -n "$token" ]; then
        say "Postdot is running. Create your account here, the link works once:"
        say
        say "  $origin/setup#token=$token"
        say
        say "If the page asks for a setup token, paste the part after token=."
    else
        say "Postdot is running at $origin"
    fi
    if [ -z "$domain" ] && [ -n "${SSH_CONNECTION:-}" ]; then
        say
        say "This machine is a server: Postdot answers on it alone. From your own computer, run"
        # "client port server port": the third word is the address of this machine.
        server=${SSH_CONNECTION% *}
        say "  ssh -L $port:127.0.0.1:$port $(id -un)@${server##* }"
        say "then open the address above. For a public address, install with --domain."
    fi
    if [ -n "$domain" ]; then
        say "The domain must point at this machine, with ports 80 and 443 open: the certificate"
        say "arrives in the next minute."
    fi
    say
    say "Keep a copy of $(pwd)/.env somewhere safe: it holds the keys of your data."
    say "To update later, run the same command from that folder."
}

# Postdot trusts the address of a proxy by its address: Caddy gets one that does not change.
write_proxy() {
    cat >compose.override.yaml <<'EOF'
# HTTPS for the domain in Caddyfile. Compose reads this file beside compose.yaml.
services:
    postdot:
        networks:
            proxy:
    caddy:
        image: caddy:2-alpine
        restart: unless-stopped
        ports:
            - '80:80'
            - '443:443'
            - '443:443/udp'
        volumes:
            - ./Caddyfile:/etc/caddy/Caddyfile:ro
            - caddy-data:/data
            - caddy-config:/config
        networks:
            proxy:
                ipv4_address: 172.30.77.10

networks:
    proxy:
        ipam:
            config:
                - subnet: 172.30.77.0/28
                  # The others are numbered from here, and never take the address of Caddy.
                  ip_range: 172.30.77.0/29

volumes:
    caddy-data:
    caddy-config:
EOF
    cat >Caddyfile <<EOF
$domain {
    encode zstd gzip
    reverse_proxy postdot:3000 {
        flush_interval -1
    }
}
EOF
    step "HTTPS prepared for $domain"
}

start() {
    docker compose config --quiet || fail "the settings cannot be read." "Look at .env in $(pwd)."
    step "Downloading the image, which can take a few minutes"
    docker compose pull --quiet || fail "the image could not be downloaded." "Run this command again from $(pwd)."
    if ! docker compose up -d --no-build --wait --quiet-pull >.start.log 2>&1; then
        tail -n 20 .start.log >&2
        docker compose logs --tail 30 postdot >&2 || true
        fail "it did not start." "The lines above say why. Help: https://postdot.app/docs/help"
    fi
    rm -f .start.log
    step "Postdot $VERSION is running"
}

number() { printf '%s' "$1" | awk -F. '{ printf "%d%04d%04d", $1, $2, $3 }'; }

update() {
    current=$(setting POSTDOT_IMAGE)
    [ -n "$current" ] || fail "this installation builds its own image." "Update its source instead: $GUIDE"
    case "$current" in
        ghcr.io/postdot/postdot*) ;;
        *) fail "this installation uses an image of its own: $current" "Change POSTDOT_IMAGE in .env yourself." ;;
    esac
    old=$(printf '%s' "$current" | sed -n 's/^[^@]*:\([0-9][0-9.]*\).*$/\1/p')
    if [ "$current" = "$IMAGE" ] || [ "$old" = "$VERSION" ]; then
        say "Postdot $VERSION is already installed in $(pwd)"
        start
        say "It answers at $(setting POSTDOT_WEB_ORIGIN)"
        return 0
    fi
    if [ -n "$old" ] && [ "$(number "$old")" -gt "$(number "$VERSION")" ]; then
        fail "Postdot $old is installed, newer than $VERSION." "Going back to an older version is not possible."
    fi
    say "Updating Postdot ${old:-} to $VERSION in $(pwd)"
    say "What changes: https://postdot.app/docs/releases"
    if [ "$yes" != true ]; then
        # The script itself comes through the standard input: the answer is asked on the terminal.
        if ! (: </dev/tty) 2>/dev/null; then fail "nobody can answer here." "Add --yes to update without a question."; fi
        printf 'Postdot stops for a moment. A copy of the database is kept first. Go on? [y/N] ' >/dev/tty
        read -r answer </dev/tty || answer=
        case "$answer" in y | Y | yes | YES) ;; *) fail "nothing was changed." ;; esac
    fi
    if [ -z "$(setting POSTDOT_DATABASE_URL)" ]; then
        copy=before-$VERSION-$(date -u +%Y%m%dT%H%M%SZ).bundle
        docker compose run --rm --no-deps -T postdot backup --output "/data/$copy" >.start.log 2>&1 || {
            tail -n 20 .start.log >&2
            fail "the copy of the database failed, so nothing was changed."
        }
        rm -f .start.log
        step "Database copied to /data/$copy, in the volume"
    else
        say "  This installation uses PostgreSQL: back it up with your own tools before you go on."
    fi
    fetch compose.yaml compose.yaml.new
    if cmp -s compose.yaml compose.yaml.new; then
        rm compose.yaml.new
    else
        mv compose.yaml compose.yaml.old
        mv compose.yaml.new compose.yaml
        step "Deployment file replaced. The one you had is compose.yaml.old"
    fi
    # In place through a copy, so that the file keeps its rights and its other lines.
    sed "s|^POSTDOT_IMAGE=.*|POSTDOT_IMAGE=$IMAGE|" .env >.env.part
    cat .env.part >.env
    rm .env.part
    start
    say
    say "Postdot answers at $(setting POSTDOT_WEB_ORIGIN)"
}

main "$@"
