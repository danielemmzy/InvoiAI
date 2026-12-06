#!/usr/bin/env bash
# Start a disposable PostgreSQL cluster for the fresh-install rehearsal in CI.
#
#   eval "$(bash backend/tests/support/ci_disposable_cluster.sh)"
#
# Prints the three variables `fresh_install_check.sh` needs (`INVOIA_REHEARSAL_SOCK`,
# `INVOIA_REHEARSAL_PORT`, `INVOIA_REHEARSAL_PSQL`) and leaves the cluster running until the job
# ends. It is a *throws-away* cluster: a private Unix socket under a temporary directory, trust
# authentication, no TCP listener — nothing in this script can reach a hosted database, and the same
# properties the local rehearsal relies on apply here.
#
# Requires `initdb`/`pg_ctl`/`psql` on PATH (the CI job installs `postgresql-17`).
set -euo pipefail

BIN_DIR="${INVOIA_CI_PG_BIN:-$(dirname "$(command -v initdb)")}"
PORT="${INVOIA_CI_PG_PORT:-55432}"
ROOT="${INVOIA_CI_PG_ROOT:-/tmp/invoiai-ci-pg}"

for name in initdb pg_ctl psql; do
  [ -x "$BIN_DIR/$name" ] || { echo "missing $BIN_DIR/$name (install postgresql-17)" >&2; exit 1; }
done

rm -rf "$ROOT"
mkdir -p "$ROOT/socket"
# initdb finds its own share directory in a normal installation; a relocated tree can name it.
SHARE_ARGS=()
if [ -n "${INVOIA_CI_PG_SHARE:-}" ]; then SHARE_ARGS=(-L "$INVOIA_CI_PG_SHARE"); fi

"$BIN_DIR/initdb" -D "$ROOT/data" "${SHARE_ARGS[@]}" -A trust --no-locale --encoding=UTF8 -U postgres >/dev/null
"$BIN_DIR/pg_ctl" -D "$ROOT/data" -l "$ROOT/postgres.log" -w \
  -o "-F -k $ROOT/socket -h '' -p $PORT" start >/dev/null

cat <<EOF
export INVOIA_REHEARSAL_SOCK=$ROOT/socket
export INVOIA_REHEARSAL_PORT=$PORT
export INVOIA_REHEARSAL_PSQL=$BIN_DIR/psql
export INVOIA_REHEARSAL_PG_RESTORE=$BIN_DIR/pg_restore
EOF
