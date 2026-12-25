# shellcheck shell=bash
# Shared helpers for Coco CI release checksum verification and OCI SSH setup.

verify_release_checksum() {
  local checksum_path=${1:-coco-release.tgz.sha256}
  local expected_artifact=${2:-coco-release.tgz}
  local expected_sha256 checksum_file

  sha256sum -c --strict "$checksum_path" >/dev/null || return 1
  [[ $(wc -l < "$checksum_path") -eq 1 ]] || return 1
  read -r expected_sha256 checksum_file < "$checksum_path" || return 1
  [[ $expected_sha256 =~ ^[0-9a-f]{64}$ && $checksum_file == "$expected_artifact" ]] || return 1
  printf '%s\n' "$expected_sha256"
}

setup_oci_ssh() {
  if [[ ! ${OCI_HOST:-} =~ ^[A-Za-z0-9][A-Za-z0-9.-]*$ ]]; then
    printf 'Invalid OCI_HOST\n' >&2
    return 1
  fi
  if [[ ! ${OCI_USER:-} =~ ^[a-z_][a-z_0-9-]*$ ]]; then
    printf 'Invalid OCI_USER\n' >&2
    return 1
  fi
  : "${OCI_SSH_KEY:?missing deployment key}" "${OCI_KNOWN_HOSTS:?missing pinned host key}"

  umask 077
  ssh_dir=$(mktemp -d)
  trap 'rm -rf -- "$ssh_dir"' EXIT
  printf '%s\n' "$OCI_SSH_KEY" > "$ssh_dir/key"
  printf '%s\n' "$OCI_KNOWN_HOSTS" > "$ssh_dir/known_hosts"
  # shellcheck disable=SC2034
  target="$OCI_USER@$OCI_HOST"
  # shellcheck disable=SC2034
  ssh_opts=(
    -i "$ssh_dir/key"
    -o IdentitiesOnly=yes
    -o BatchMode=yes
    -o StrictHostKeyChecking=yes
    -o "UserKnownHostsFile=$ssh_dir/known_hosts"
    -o GlobalKnownHostsFile=/dev/null
    -o ConnectTimeout=15
  )
}
