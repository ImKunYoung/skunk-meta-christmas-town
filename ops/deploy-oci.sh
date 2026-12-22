#!/usr/bin/env bash
set -euo pipefail

sha=${1:?commit SHA required}
expected_sha256=${2:?SHA-256 digest required}
[[ $sha =~ ^[0-9a-f]{40}$ ]] || exit 2
[[ $expected_sha256 =~ ^[0-9a-f]{64}$ ]] || exit 2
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
printf 'Deployed %s\n' "$sha"
