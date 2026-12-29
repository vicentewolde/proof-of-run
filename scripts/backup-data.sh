#!/usr/bin/env bash
# Nightly backup of the server's irreplaceable data into a PRIVATE git repo (default ~/agentes/proof-of-run-backup,
# remote github.com/vicentewolde/proof-of-run-backup). Commits and pushes only when something changed.
# Left out on purpose:
#   secrets (.env lives outside data/; .lab-secret, keys.json, any *key* file, devices-pending.json);
#   what Garmin gives back in full (activities, wellness, fit, others) and per-sync scratch (peek, sync, morning);
#   generated images (og/) and the ZK ceremony (the proving keys were copied once into zk/, which this sync never touches).
set -euo pipefail
SRC="${DATA_DIR:-$(cd "$(dirname "$0")/.." && pwd)/server/data}"
DST="${BACKUP_DIR:-$HOME/agentes/proof-of-run-backup}"
[ -d "$SRC" ] && [ -d "$DST/.git" ] || { echo "backup: missing $SRC or $DST/.git" >&2; exit 1; }

rsync -a --delete --prune-empty-dirs \
  --exclude='.git/' --exclude='README.md' --exclude='zk/' \
  --exclude='.*' --exclude='*key*' --exclude='*secret*' --exclude='devices-pending.json' --exclude='garmin.json' \
  --exclude='activities.json' --exclude='wellness.json' --exclude='fit.json' --exclude='others.json' \
  --exclude='peek.json' --exclude='sync.json' --exclude='morning.json' \
  --exclude='og/' --exclude='ceremony*/' \
  --include='*/' --include='*.json' --include='media/**' --exclude='*' \
  "$SRC/" "$DST/"

cd "$DST"
[ -f README.md ] || printf '# Proof of Run · data backup\n\nPrivate. Written nightly by scripts/backup-data.sh in the app repo. Restore: copy these files back into server/data/ and run a Garmin sync (runs and wellness come back from Garmin).\n' > README.md
git add -A
if git diff --cached --quiet; then echo "backup: no changes"; exit 0; fi
git -c user.name="Proof of Run backup" -c user.email="backup@proofofrun.local" commit -q -m "backup $(date -u +%Y-%m-%dT%H:%MZ)"
git push -q origin main
echo "backup: pushed $(git rev-parse --short HEAD)"
