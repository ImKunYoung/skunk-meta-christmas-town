#!/usr/bin/env bash
set -euo pipefail

sha=${1:?commit SHA required}
expected_sha256=${2:?SHA-256 digest required}
[[ $sha =~ ^[0-9a-f]{40}$ ]] || exit 2
[[ $expected_sha256 =~ ^[0-9a-f]{64}$ ]] || exit 2
keep_releases=${KEEP_RELEASES:-3}
if [[ ! $keep_releases =~ ^[1-9][0-9]*$ ]]; then
  echo "Invalid KEEP_RELEASES: $keep_releases" >&2
  exit 2
fi
root="$HOME/coco"
archive="$HOME/.coco-$sha.tgz"
mkdir -p "$root/releases"
release=$(mktemp -d "$root/releases/$sha.XXXXXX")
link="$root/.current-${release##*/}"
old=$(readlink "$root/current" || true)
switched=0

activate() {
  ln -s -- "$1" "$link" && mv -Tf -- "$link" "$root/current"
}

prune_old_releases() {
  local active kept=0 dir name resolved
  active=$(readlink -f -- "$root/current" || true)
  if [[ -z $active ]]; then
    echo "Warning: unable to resolve $root/current; skipping release pruning" >&2
    return 0
  fi

  while IFS=$'\t' read -r -d '' _ dir; do
    name=${dir##*/}
    [[ $name =~ ^[0-9a-f]{40}\..{6}$ ]] || continue
    resolved=$(readlink -f -- "$dir" || true)
    if [[ $resolved == "$active" ]]; then
      continue
    fi
    if (( kept < keep_releases )); then
      kept=$((kept + 1))
      continue
    fi
    if ! rm -rf -- "$dir"; then
      echo "Warning: failed to remove old release $dir" >&2
    fi
  done < <(find "$root/releases" -mindepth 1 -maxdepth 1 -type d -printf '%T@\t%p\0' | LC_ALL=C sort -z -rn)
}

cleanup() {
  local status=$?
  trap - EXIT
  if (( status != 0 )); then
    if (( switched )); then
      if [[ -n $old ]]; then
        activate "$old" && systemctl --user restart coco.service || echo 'Rollback failed' >&2
      else
        rm -f -- "$root/current"
        systemctl --user stop coco.service || echo 'Failed to stop initial release' >&2
      fi
    fi
    if [[ $(readlink "$root/current" || true) != "$release" ]]; then
      rm -rf -- "$release"
    fi
  fi
  rm -f -- "$archive" "$link"
  exit "$status"
}
trap cleanup EXIT

printf '%s  %s\n' "$expected_sha256" "$archive" | sha256sum -c -
tar -xzf "$archive" -C "$release"
(cd "$release" && npm ci --omit=dev --no-audit --no-fund)
activate "$release"
switched=1
systemctl --user restart coco.service
curl --fail --silent --show-error --retry 10 --retry-delay 1 --retry-connrefused --max-time 3 -o /dev/null http://127.0.0.1:4173/
prune_old_releases
printf 'Deployed %s\n' "$sha"
