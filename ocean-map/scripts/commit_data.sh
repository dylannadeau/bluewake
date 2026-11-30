#!/usr/bin/env bash
# Commit ocean-map/data and ocean-map/docs only if they changed, then push to
# main with rebase-and-retry. Writes changed=true|false and sha=<commit> to
# $GITHUB_OUTPUT. Usage: commit_data.sh "<label>"
set -euo pipefail
label="${1:-data}"
out="${GITHUB_OUTPUT:-/dev/null}"

git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"

git add ocean-map/data ocean-map/docs
if git diff --cached --quiet; then
  echo "No data changes; nothing to commit."
  echo "changed=false" >> "$out"
  exit 0
fi

git diff --cached --stat
git commit -q -m "ocean-map: update ${label} data" -m "Automated by ${GITHUB_WORKFLOW:-local} run ${GITHUB_RUN_ID:-n/a}."

for attempt in 1 2 3 4; do
  if git push origin HEAD:main; then
    echo "changed=true" >> "$out"
    echo "sha=$(git rev-parse HEAD)" >> "$out"
    exit 0
  fi
  echo "Push rejected (attempt ${attempt}); rebasing on origin/main and retrying."
  sleep $((attempt * 5))
  git pull --rebase origin main
done
echo "::error::Could not push data after 4 attempts."
exit 1
