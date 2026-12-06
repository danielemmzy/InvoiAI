#!/usr/bin/env bash
# Ticket 5 — real ClamAV daemon verification (local, disposable, synthetic data).
#
# Extracts the Ubuntu clamd + libclamav packages into a private prefix, loads a
# synthetic signature database (EICAR plus a Ticket 5 marker), starts clamd on a
# private Unix socket in the foreground, runs the real-daemon scanner tests, and
# tears everything down. No root, no daemon install, no hosted service, no real
# invoice data, and nothing is written outside the scratch directory.
#
# Usage (from the repository root):
#   docs/database/ticket-05/verify_clamd_daemon.sh
#
# Environment overrides:
#   T5_WORK      scratch directory              (default: mktemp -d)
#   T5_PYTHON    python interpreter            (default: .venv/bin/python)
#   T5_CLAMD_DEB package version suffix         (default: 1.5.4+dfsg-0ubuntu0.24.04.1)

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)"
cd "$ROOT"

WORK="${T5_WORK:-$(mktemp -d -t t5-clamd-XXXXXX)}"
PYTHON="${T5_PYTHON:-$ROOT/.venv/bin/python}"
VERSION="${T5_CLAMD_DEB:-1.5.4+dfsg-0ubuntu0.24.04.1}"
STAMP="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

printf 'Ticket 5 clamd verification\n'
printf '  when      : %s\n' "$STAMP"
printf '  scratch   : %s\n' "$WORK"
printf '  version   : %s\n' "$VERSION"

mkdir -p "$WORK/deb" "$WORK/prefix" "$WORK/run/db" "$WORK/run/certs"
cd "$WORK/deb"
# apt-get download resolves the binary package names; the exact file names vary
# by suite (all vs amd64), so extract whatever was fetched.
for pkg in clamav-daemon clamav-base libclamav12; do
  apt-get download "$pkg"
done
for deb in ./*.deb; do dpkg-deb -x "$deb" "$WORK/prefix"; done
ls -1 ./*.deb | sed 's/^/  package   : /'

CLAMD="$WORK/prefix/usr/sbin/clamd"
LIBDIR="$WORK/prefix/usr/lib/x86_64-linux-gnu"
test -x "$CLAMD"

# Synthetic signature database: EICAR (any offset) plus a marker the built-in
# policy scanner does not know, so a verdict can only come from the daemon.
"$PYTHON" - "$WORK/run/db/ticket5.ndb" <<'PY'
import sys
eicar = b"X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*"
marker = b"TICKET5-SYNTHETIC-MALWARE-MARKER"
with open(sys.argv[1], "w", encoding="utf-8") as handle:
    handle.write(f"Eicar-Test-Signature:0:*:{eicar.hex()}\n")
    handle.write(f"Ticket5-Synthetic-Marker:0:*:{marker.hex()}\n")
PY

cat > "$WORK/run/clamd.conf" <<EOF
LocalSocket $WORK/run/clamd.sock
Foreground yes
DatabaseDirectory $WORK/run/db
CVDCertsDirectory $WORK/run/certs
LogFile $WORK/run/clamd.log
LogFileMaxSize 0
PidFile $WORK/run/clamd.pid
MaxThreads 4
ReadTimeout 30
StreamMaxLength 50M
ScanArchive no
EOF

cleanup() {
  if [ -f "$WORK/run/clamd.pid" ]; then
    kill "$(cat "$WORK/run/clamd.pid")" 2>/dev/null || true
    sleep 1
  fi
}
trap cleanup EXIT

LD_LIBRARY_PATH="$LIBDIR" "$CLAMD" --config-file="$WORK/run/clamd.conf" \
  > "$WORK/run/stdout.log" 2>&1 &

for _ in $(seq 1 40); do
  [ -S "$WORK/run/clamd.sock" ] && break
  sleep 0.25
done
test -S "$WORK/run/clamd.sock" || { echo "clamd did not start"; tail -20 "$WORK/run/clamd.log"; exit 1; }

printf '  socket    : %s\n' "$WORK/run/clamd.sock"
printf '  signatures: '; grep -c ':' "$WORK/run/db/ticket5.ndb"

set -a
# shellcheck disable=SC1091
. "$ROOT/backend/.env.test"
set +a
cd "$ROOT/backend"
INVOIA_TEST_CLAMD_SOCKET="$WORK/run/clamd.sock" \
  "$ROOT/.venv/bin/pytest" -q tests/test_ticket5_clamd_daemon.py --tb=short
INVOIA_TEST_CLAMD_SOCKET="$WORK/run/clamd.sock" \
  "$ROOT/.venv/bin/pytest" -q tests/test_attachment_scanner_clamd.py tests/test_storage_intake_security.py --tb=short

printf '\nRecorded facts\n'
printf '  clamd version line : %s\n' "$(grep -m1 'clamd daemon' "$WORK/run/clamd.log" || true)"
printf '  daemon log tail    :\n'
tail -5 "$WORK/run/clamd.log" | sed 's/^/    /'
printf '  scratch directory  : %s (removed by the caller when finished)\n' "$WORK"
