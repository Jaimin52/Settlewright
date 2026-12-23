#!/bin/bash
set -euo pipefail
umask 077
cd /snapshots
export GNUPGHOME=/tmp/rf-restore
mkdir -m 700 "$GNUPGHOME"
target=${1:-}
[[ "$target" =~ ^rf_restore_[a-z0-9_]{1,40}$ ]] || { echo 'Use a fresh rf_restore_ database' >&2; exit 1; }
file=${2:-$(cat latest-encrypted)}
[[ "$file" =~ ^[a-z0-9.-]+\.dump\.gpg$ ]] || exit 1
test -s /keys/backup.key
# Hold one inode across both passes, even if the weekday archive rotates.
exec 8<"$file"
decrypt(){ gpg --batch --quiet --no-symkey-cache --pinentry-mode loopback --passphrase-file /keys/backup.key --decrypt /proc/$$/fd/8; }
decrypt | pg_restore --list >/dev/null
createdb -O rf_owner "$target"
decrypt | pg_restore --role=rf_owner --single-transaction --no-owner --no-privileges --exit-on-error -d "$target"
echo "Restored $target"
