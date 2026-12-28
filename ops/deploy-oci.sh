#!/usr/bin/env bash
set -euo pipefail

sha=${1:?commit SHA required}
[[ $sha =~ ^[0-9a-f]{40}$ ]] || exit 2

root="$HOME/coco"
archive="$HOME/.coco-$sha.tgz"
release=''
link=''
old=''
switched=0

cleanup() {
  local status=$?
  trap - EXIT
  if (( status != 0 )); then
    if (( switched )); then
      echo 'Deployment failed; capturing coco.service diagnostics before rollback:' >&2
      systemctl --user status coco.service --no-pager >&2 || true
      journalctl --user -u coco.service -n 50 --no-pager >&2 || true
      if [[ -n $old ]]; then
        if activate "$old" && systemctl --user restart coco.service; then
          if wait_for_ready; then
            echo "Rollback verified: restored $old and confirmed http://127.0.0.1:4173/ is ready" >&2
          else
            echo 'Rollback health check failed: http://127.0.0.1:4173/ did not become ready' >&2
          fi
        else
          echo 'Rollback failed' >&2
        fi
      else
        rm -f -- "$root/current"
        systemctl --user stop coco.service || echo 'Failed to stop initial release' >&2
      fi
    fi
    if [[ -n $release && $(readlink "$root/current" || true) != "$release" ]]; then
      rm -rf -- "$release"
    fi
  fi
  rm -f -- "$archive"
  if [[ -n $link ]]; then
    rm -f -- "$link"
  fi
  exit "$status"
}
trap cleanup EXIT

expected_sha256=${2:?SHA-256 digest required}
release_order=${3:-${RELEASE_ORDER:-}}
[[ $expected_sha256 =~ ^[0-9a-f]{64}$ ]] || exit 2
if [[ -n $release_order && ! $release_order =~ ^[1-9][0-9]*$ ]]; then
  echo "Invalid release order: $release_order" >&2
  exit 2
fi
allow_rollback=${ALLOW_ROLLBACK:-0}
if [[ $allow_rollback != 0 && $allow_rollback != 1 ]]; then
  echo "Invalid ALLOW_ROLLBACK: $allow_rollback (expected 0 or 1)" >&2
  exit 2
fi
keep_releases=${KEEP_RELEASES:-3}
if [[ ! $keep_releases =~ ^[1-9][0-9]*$ ]]; then
  echo "Invalid KEEP_RELEASES: $keep_releases" >&2
  exit 2
fi
health_retry_count=${HEALTH_RETRY_COUNT:-30}
if [[ ! $health_retry_count =~ ^[1-9][0-9]*$ ]]; then
  echo "Invalid HEALTH_RETRY_COUNT: $health_retry_count" >&2
  exit 2
fi
health_retry_delay=${HEALTH_RETRY_DELAY:-1}
if [[ ! $health_retry_delay =~ ^[1-9][0-9]*$ ]]; then
  echo "Invalid HEALTH_RETRY_DELAY: $health_retry_delay" >&2
  exit 2
fi
health_max_time=${HEALTH_MAX_TIME:-3}
if [[ ! $health_max_time =~ ^[1-9][0-9]*$ ]]; then
  echo "Invalid HEALTH_MAX_TIME: $health_max_time" >&2
  exit 2
fi
order_file="$root/current-release-order"
old_order=''
if [[ -f $order_file ]]; then
  old_order=$(<"$order_file")
  old_order=${old_order//$'\r'/}
  old_order=${old_order//$'\n'/}
fi
if [[ -n $release_order && -n $old_order ]]; then
  if [[ ! $old_order =~ ^[1-9][0-9]*$ ]]; then
    echo "Warning: ignoring invalid persisted release order '$old_order' in $order_file" >&2
    old_order=''
  elif (( release_order < old_order )); then
    if [[ $allow_rollback == 1 ]]; then
      echo "ALLOW_ROLLBACK=1 set: permitting release order $release_order (< active $old_order)" >&2
    else
      echo "Refusing stale release $sha: order $release_order is lower than active release order $old_order (set ALLOW_ROLLBACK=1 to override)" >&2
      exit 3
    fi
  fi
fi
mkdir -p "$root/releases"
release=$(mktemp -d "$root/releases/$sha.XXXXXX")
link="$root/.current-${release##*/}"
old=$(readlink "$root/current" || true)

activate() {
  ln -s -- "$1" "$link" && mv -Tf -- "$link" "$root/current"
}

wait_for_ready() {
  curl --fail --silent --show-error \
    --retry "$health_retry_count" \
    --retry-delay "$health_retry_delay" \
    --retry-connrefused \
    --max-time "$health_max_time" \
    -o /dev/null \
    http://127.0.0.1:4173/
}

write_release_order() {
  local tmp_order
  tmp_order=$(mktemp "$root/.current-release-order.XXXXXX")
  if ! printf '%s\n' "$1" > "$tmp_order" || ! mv -f -- "$tmp_order" "$order_file"; then
    rm -f -- "$tmp_order"
    return 1
  fi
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

printf '%s  %s\n' "$expected_sha256" "$archive" | sha256sum -c -
tar -xzf "$archive" -C "$release"
(cd "$release" && npm ci --omit=dev --no-audit --no-fund)
activate "$release"
switched=1
systemctl --user restart coco.service
wait_for_ready
if [[ -n $release_order ]]; then
  write_release_order "$release_order"
fi
prune_old_releases
printf 'Deployed %s\n' "$sha"
