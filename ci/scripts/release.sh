#!/usr/bin/env bash
# Release what is under `## [Unreleased]`: a commit on main, the tag vX.Y.Z and a
# GitHub Release, then build its installers.
#
# The version in Cargo.toml is the last release. The bump is the highest release
# label over the PRs merged since the commit that set it. Run from the repo root on
# an up-to-date main, with GH_TOKEN and GITHUB_REPOSITORY.
set -euo pipefail

notes=$(mktemp)
trap 'rm -f "$notes"' EXIT

# Exit 1: nothing there, so already released. Anything else is a real error.
status=0
bash ci/scripts/changelog.sh unreleased > "$notes" || status=$?
if [ "$status" -eq 1 ]; then
  echo "::notice::Nothing under ## [Unreleased]; nothing to release."
  exit 0
elif [ "$status" -ne 0 ]; then
  exit "$status"
fi

current=$(grep -m1 '^version' Cargo.toml | sed -E 's/.*"([^"]+)".*/\1/')
since=$(git log --first-parent -1 --format=%H -G'^version = ' -- Cargo.toml)
labels=""
for sha in $(git rev-list --first-parent "$since..HEAD"); do
  labels+=,$(gh api "repos/$GITHUB_REPOSITORY/commits/$sha/pulls" --jq '[.[0].labels[]?.name] | join(",")')
done
tag=$(bash ci/scripts/next-version.sh "v$current" "$labels")
echo "v$current → $tag"

bash ci/scripts/changelog.sh release "${tag#v}" "$(date -u +%F)"
bash ci/scripts/sync-version.sh --set "${tag#v}"
cargo update --workspace
bash ci/scripts/sync-version.sh --check
git commit -qam "Release $tag [skip ci]"
git tag -a "$tag" -m "Satisfactory Designer $tag"

status=0
out=$(git push --atomic origin HEAD:main "$tag" 2>&1) || status=$?
printf '%s\n' "$out"
if [ "$status" -ne 0 ]; then
  if grep -qE '\[rejected\] +HEAD -> main \((non-fast-forward|fetch first)\)' <<< "$out"; then
    echo "::notice::main moved; the newer run will release"
    exit 0
  fi
  exit "$status"
fi

gh release create "$tag" --title "Satisfactory Designer $tag" --notes-file "$notes" --verify-tag
gh workflow run build.yml --ref "$tag"
