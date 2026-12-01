#!/usr/bin/env bash
# Deletes the repository's merged branches listed in scripts/merged-branches.tsv (the owner's
# decision of 1 Dec 2026: "clean up safely merged branches only, preserving anything with
# outstanding work"; docs/OWNER_ACTIONS.md, item 8).
#
# Every listed branch was checked on 1 Dec 2026 to be safe: either its commit is inside `main`,
# or its pull request merged at exactly that commit (the branches from before `main`'s history
# was reset share no commits with it, so only their pull request can show they were merged).
# The 33 branches with no pull request, or whose pull request closed unmerged, are not listed and
# are never touched: research/draft-intelligence, clash-live, overhaul/plan, backup/r6-repair-wip,
# the two ios-sim/ branches and the rest. The coordinating session's branch is not listed either.
#
# Safety: a branch is deleted only while it still points at the commit recorded in the list, so a
# branch that has gained a commit since is skipped and reported. A deleted branch whose pull
# request merged can be restored from that pull request's page ("Restore branch"); every other
# listed commit is inside `main`.
#
# Run it from a clone with push access to the repository:
#   scripts/delete-merged-branches.sh            # dry run: lists what it would delete
#   scripts/delete-merged-branches.sh --delete   # deletes, 20 branches per push
set -euo pipefail

cd "$(git rev-parse --show-toplevel)"
LIST=scripts/merged-branches.tsv
mode=${1:-}

git fetch --quiet --prune origin
declare -A remote
while read -r sha ref; do remote["${ref#refs/heads/}"]=$sha; done < <(git ls-remote --heads origin)

todo=()
skipped=0
gone=0
while IFS=$'\t' read -r branch commit _why; do
  [[ -z "$branch" || "$branch" == \#* ]] && continue
  if [[ "$branch" == main ]]; then echo "refusing to touch main" >&2; exit 1; fi
  current=${remote[$branch]:-}
  if [[ -z "$current" ]]; then gone=$((gone + 1)); continue; fi
  if [[ "$current" != "$commit" ]]; then
    echo "skip $branch: it now points at ${current:0:12}, not the checked ${commit:0:12}"
    skipped=$((skipped + 1))
    continue
  fi
  todo+=("$branch")
done < "$LIST"

echo "${#todo[@]} to delete, $skipped skipped (changed since the check), $gone already gone"
if [[ "$mode" != "--delete" ]]; then
  printf '  %s\n' "${todo[@]}"
  echo "Dry run. Run again with --delete to delete them."
  exit 0
fi

for ((i = 0; i < ${#todo[@]}; i += 20)); do
  git push origin --delete "${todo[@]:i:20}"
done
echo "Done: ${#todo[@]} deleted."
