#!/bin/sh
set -eu
umask 077
cd /var/lib/postgresql/data
export PGUSER=rf_app PGHOST=db PGDATABASE=${PGDATABASE:-settlewright}

snapshot(){
  # Rotate by UTC weekday. Preserve the previous archive until verification succeeds.
  slot="settlewright-$(date -u +%u).dump"
  pg_dump --format=custom --no-owner --no-privileges --file=snapshot.partial
  pg_restore --list snapshot.partial >/dev/null
  mv -f snapshot.partial "$slot"
  echo "$slot" >latest.partial
  mv -f latest.partial latest
  echo "Verified $slot at $(date -u)"
}

if [ "${1:-}" = before-upgrade ]; then
  archive=$(mktemp upgrade-XXXXXXXX.dump)
  pg_dump --format=custom --no-owner --no-privileges --file="$archive"
  pg_restore --list "$archive" >/dev/null
  echo "Verified $archive in snapshots. Keep this separate copy until upgrade checks pass."
elif [ "${1:-}" = check ]; then
  test -f latest
  test "$(find latest -mmin -1560 -print)" = latest
  pg_restore --list "$(cat latest)" >/dev/null
elif [ "${1:-}" = once ]; then
  snapshot
else
  while true; do
    snapshot
    sleep 86400
  done
fi
