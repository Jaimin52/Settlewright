#!/bin/bash
set -euo pipefail
umask 077
cd /var/lib/postgresql/data
if [ "$(id -u)" = 0 ]; then
  if [ ! -s /keys/backup.key ]; then
    if compgen -G '*.gpg' >/dev/null; then echo "Missing backup key. Recover the original key before continuing." >&2; exit 1; fi
    tmp=$(mktemp /keys/.new-XXXXXXXX)
    openssl rand -hex 32 > "$tmp"
    chown postgres:postgres "$tmp"
    ln "$tmp" /keys/backup.key || test -s /keys/backup.key
    unlink "$tmp"
  fi
  exec gosu postgres bash /vault.sh "$@"
fi
export PGUSER=rf_app PGHOST=db PGDATABASE=${PGDATABASE:-settlewright}
export GNUPGHOME=/tmp/rf-gpg
mkdir -p "$GNUPGHOME"
chmod 700 "$GNUPGHOME"
crypt(){ gpg --batch --yes --quiet --no-symkey-cache --pinentry-mode loopback --passphrase-file /keys/backup.key "$@"; }
verify(){ crypt --decrypt "$1" | pg_restore --list >/dev/null; }
snapshot(){
  local dst=$1 tmp
  tmp=$(mktemp .encrypted-XXXXXXXX)
  if ! pg_dump --exclude-schema=rf_admin --format=custom --no-owner --no-privileges | crypt --symmetric --cipher-algo AES256 --compress-algo none --output "$tmp"; then unlink "$tmp"; return 1; fi
  verify "$tmp"
  mv "$tmp" "$dst"
  echo "Verified encrypted archive $dst"
}
case "${1:-loop}" in
 check)
  file=$(cat latest-encrypted)
  test -s "$file" && test -n "$(find "$file" -mmin -1560 -print)" || exit 1 ;;
 before-upgrade) snapshot "upgrade-$(openssl rand -hex 8).dump.gpg" ;;
 verify) verify "$(cat latest-encrypted)" ;;
 once|loop)
  while true; do
    slot="settlewright-$(date -u +%u).dump.gpg"
    snapshot "$slot"
    mark=$(mktemp .latest-XXXXXXXX)
    echo "$slot" > "$mark"
    mv "$mark" latest-encrypted
    if [ "${1:-loop}" = once ]; then break; fi
    sleep 86400
  done ;;
 *) echo 'Unknown backup operation' >&2; exit 1 ;;
esac
