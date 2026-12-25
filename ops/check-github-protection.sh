#!/usr/bin/env bash
set -euo pipefail

# Read-only drift check for GitHub branch ruleset and oci-production environment lock.
# Never mutates repository settings and never prints or stores credentials.

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=ops/lib/github-protection-common.sh
source "${script_dir}/lib/github-protection-common.sh"

repo=${REPO:-ImKunYoung/skunk-meta-christmas-town}
branch=${BRANCH:-main}
environment=${ENVIRONMENT:-oci-production}
required_check=${REQUIRED_CHECK:-ci-gate}

validate_github_protection_inputs "$repo" "$branch" "$environment" "$required_check"
require_github_protection_commands

failures=0

pass() {
  printf '[OK] %s\n' "$1"
}

fail() {
  printf '[FAIL] %s\n' "$1" >&2
  failures=$((failures + 1))
}

check_rulesets() {
  local rulesets_json
  if ! rulesets_json=$(gh_get "repos/${repo}/rulesets?per_page=100"); then
    fail "Unable to query repository rulesets for ${repo}"
    return
  fi

  local -a active_ids=()
  local id
  while IFS= read -r id; do
    [[ -n $id ]] && active_ids+=("$id")
  done < <(jq -r '.[] | select(.target == "branch" and .enforcement == "active") | .id' <<<"$rulesets_json")

  if (( ${#active_ids[@]} == 0 )); then
    fail "No active branch rulesets found on ${repo} (expected active ruleset targeting ${branch})"
    return
  fi

  local target_ref="refs/heads/${branch}"
  local matching_rulesets=0
  local has_deletion=0
  local has_non_fast_forward=0
  local has_pull_request=0
  local has_required_check=0
  local detail_json

  for id in "${active_ids[@]}"; do
    if ! detail_json=$(gh_get "repos/${repo}/rulesets/${id}"); then
      fail "Unable to query details for ruleset ${id} on ${repo}"
      continue
    fi

    if ! ruleset_targets_branch "$detail_json" "$branch"; then
      continue
    fi

    matching_rulesets=$((matching_rulesets + 1))

    if [[ $(jq -r 'any(.rules[]?; .type == "deletion")' <<<"$detail_json") == "true" ]]; then
      has_deletion=1
    fi
    if [[ $(jq -r 'any(.rules[]?; .type == "non_fast_forward")' <<<"$detail_json") == "true" ]]; then
      has_non_fast_forward=1
    fi
    if [[ $(jq -r 'any(.rules[]?; .type == "pull_request")' <<<"$detail_json") == "true" ]]; then
      has_pull_request=1
    fi
    if [[ $(jq -r --arg check "$required_check" 'any(.rules[]?; .type == "required_status_checks" and any(.parameters.required_status_checks[]?; .context == $check))' <<<"$detail_json") == "true" ]]; then
      has_required_check=1
    fi
  done

  if (( matching_rulesets == 0 )); then
    fail "No active branch ruleset targets ${branch} (${target_ref})"
    return
  fi

  pass "Active branch ruleset(s) target ${branch} (${matching_rulesets} matching)"

  if (( has_deletion )); then
    pass "Branch deletion is blocked on ${branch}"
  else
    fail "Missing 'deletion' rule on active ruleset targeting ${branch}"
  fi

  if (( has_non_fast_forward )); then
    pass "Force pushes are blocked on ${branch}"
  else
    fail "Missing 'non_fast_forward' rule on active ruleset targeting ${branch}"
  fi

  if (( has_pull_request )); then
    pass "Pull requests are required before merging into ${branch}"
  else
    fail "Missing 'pull_request' rule on active ruleset targeting ${branch}"
  fi

  if (( has_required_check )); then
    pass "Required status check '${required_check}' is enforced on ${branch}"
  else
    fail "Missing required status check '${required_check}' on active ruleset targeting ${branch}"
  fi
}

check_environment() {
  local env_json
  if ! env_json=$(gh_get "repos/${repo}/environments/${environment}"); then
    fail "Unable to query environment '${environment}' on ${repo}"
    return
  fi

  local custom_enabled protected_enabled
  custom_enabled=$(env_custom_branch_policies_enabled "$env_json")
  protected_enabled=$(env_protected_branches_enabled "$env_json")

  if [[ $custom_enabled == "true" && $protected_enabled == "false" ]]; then
    pass "Environment '${environment}' enforces custom deployment branch policies"
  else
    fail "Environment '${environment}' must set custom_branch_policies=true and protected_branches=false (got custom_branch_policies=${custom_enabled}, protected_branches=${protected_enabled})"
  fi

  local policies_json
  if ! policies_json=$(gh_get "repos/${repo}/environments/${environment}/deployment-branch-policies?per_page=100"); then
    fail "Unable to query deployment branch policies for environment '${environment}'"
    return
  fi

  local has_target_branch total_policies unexpected_policies
  has_target_branch=$(branch_policies_has_target_branch "$policies_json" "$branch")
  total_policies=$(jq -r '(.branch_policies // []) | length' <<<"$policies_json")
  unexpected_policies=$(branch_policies_unexpected_summary "$policies_json" "$branch")

  if [[ $has_target_branch == "true" && $total_policies == "1" ]]; then
    pass "Environment '${environment}' deployment branch policy restricts deployments exclusively to '${branch}'"
  elif [[ $has_target_branch != "true" ]]; then
    fail "Environment '${environment}' is missing deployment branch policy for '${branch}'"
  else
    fail "Environment '${environment}' allows unexpected deployment branch policies beyond '${branch}': ${unexpected_policies}"
  fi
}

check_rulesets
check_environment

if (( failures > 0 )); then
  printf 'GitHub protection drift detected (%d check(s) failed). See ops/github-protection-runbook.md.\n' "$failures" >&2
  exit 1
fi

printf 'All GitHub protections verified for %s (%s / %s).\n' "$repo" "$branch" "$environment"
