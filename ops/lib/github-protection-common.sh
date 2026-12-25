# shellcheck shell=bash
# Shared read-only helpers for GitHub branch ruleset and environment protection scripts.
# Never mutates repository settings and never prints or stores credentials.

validate_github_protection_inputs() {
  local repo=${1:-}
  local branch=${2:-}
  local environment=${3:-}
  local required_check=${4:-}

  if [[ ! $repo =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
    printf 'Invalid REPO: %s\n' "$repo" >&2
    exit 2
  fi
  if [[ -z $branch || $branch =~ [[:space:]] ]]; then
    printf 'Invalid BRANCH: %s\n' "$branch" >&2
    exit 2
  fi
  if [[ -z $environment || $environment =~ [[:space:]] ]]; then
    printf 'Invalid ENVIRONMENT: %s\n' "$environment" >&2
    exit 2
  fi
  if [[ -z $required_check ]]; then
    printf 'Invalid REQUIRED_CHECK: must not be empty\n' >&2
    exit 2
  fi
}

require_github_protection_commands() {
  local cmd
  for cmd in gh jq; do
    if ! command -v "$cmd" >/dev/null 2>&1; then
      printf 'Missing required command: %s\n' "$cmd" >&2
      exit 2
    fi
  done
}

gh_get() {
  local endpoint=$1
  gh api --method GET -H 'Accept: application/vnd.github+json' "$endpoint"
}

ruleset_targets_branch() {
  local ruleset_json=$1
  local branch=$2
  local target_ref="refs/heads/${branch}"
  local matches

  matches=$(
    jq -r \
      --arg ref "$target_ref" \
      --arg branch "$branch" \
      '
      (.conditions.ref_name.include // []) as $inc |
      (.conditions.ref_name.exclude // []) as $exc |
      (
        ($inc | index($ref) != null) or
        ($inc | index("~ALL") != null) or
        ($branch == "main" and ($inc | index("~DEFAULT_BRANCH") != null))
      ) and (
        ($exc | index($ref) == null) and
        ($exc | index("~ALL") == null) and
        ($branch != "main" or ($exc | index("~DEFAULT_BRANCH") == null))
      )
      ' <<<"$ruleset_json"
  )
  [[ $matches == "true" ]]
}

env_custom_branch_policies_enabled() {
  local env_json=$1
  jq -r '.deployment_branch_policy.custom_branch_policies // false' <<<"$env_json"
}

env_protected_branches_enabled() {
  local env_json=$1
  jq -r '.deployment_branch_policy.protected_branches // false' <<<"$env_json"
}

branch_policies_has_target_branch() {
  local policies_json=$1
  local branch=$2
  jq -r --arg branch "$branch" \
    'any(.branch_policies[]?; .name == $branch and ((.type // "branch") == "branch"))' \
    <<<"$policies_json"
}

branch_policies_unexpected_json() {
  local policies_json=$1
  local branch=$2
  jq -c --arg branch "$branch" \
    '[.branch_policies[]? | select(.name != $branch or ((.type // "branch") != "branch"))]' \
    <<<"$policies_json"
}

branch_policies_unexpected_summary() {
  local policies_json=$1
  local branch=$2
  branch_policies_unexpected_json "$policies_json" "$branch" \
    | jq -r '[.[] | "\(.type // "branch"):\(.name)"] | join(", ")'
}

branch_policies_unexpected_ids() {
  local policies_json=$1
  local branch=$2
  branch_policies_unexpected_json "$policies_json" "$branch" \
    | jq -r '.[] | .id'
}
