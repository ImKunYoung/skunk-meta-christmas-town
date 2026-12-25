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
required_check_integration_id=${REQUIRED_CHECK_INTEGRATION_ID:-15368}
require_strict_status_checks=${REQUIRE_STRICT_STATUS_CHECKS:-true}
allow_admin_bypass_mode=${ALLOW_ADMIN_BYPASS_MODE:-}
require_env_no_admin_bypass=${REQUIRE_ENV_NO_ADMIN_BYPASS:-false}
require_env_prevent_self_review=${REQUIRE_ENV_PREVENT_SELF_REVIEW:-false}
require_env_reviewers=${REQUIRE_ENV_REVIEWERS:-false}

validate_github_protection_inputs "$repo" "$branch" "$environment" "$required_check" "$required_check_integration_id"
if [[ $require_strict_status_checks != "true" && $require_strict_status_checks != "false" ]]; then
  printf 'Invalid REQUIRE_STRICT_STATUS_CHECKS: %s (expected true or false)\n' "$require_strict_status_checks" >&2
  exit 2
fi
if [[ -n $allow_admin_bypass_mode && $allow_admin_bypass_mode != "always" && $allow_admin_bypass_mode != "pull_request" ]]; then
  printf 'Invalid ALLOW_ADMIN_BYPASS_MODE: %s (expected always or pull_request)\n' "$allow_admin_bypass_mode" >&2
  exit 2
fi
if [[ $require_env_no_admin_bypass != "true" && $require_env_no_admin_bypass != "false" ]]; then
  printf 'Invalid REQUIRE_ENV_NO_ADMIN_BYPASS: %s (expected true or false)\n' "$require_env_no_admin_bypass" >&2
  exit 2
fi
if [[ $require_env_prevent_self_review != "true" && $require_env_prevent_self_review != "false" ]]; then
  printf 'Invalid REQUIRE_ENV_PREVENT_SELF_REVIEW: %s (expected true or false)\n' "$require_env_prevent_self_review" >&2
  exit 2
fi
if [[ $require_env_reviewers != "true" && $require_env_reviewers != "false" ]]; then
  printf 'Invalid REQUIRE_ENV_REVIEWERS: %s (expected true or false)\n' "$require_env_reviewers" >&2
  exit 2
fi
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
  local has_strict_status_checks=0
  local -a unexpected_status_checks=()
  local -a unexpected_bypasses=()
  local detail_json unexpected_bypass unexpected_checks

  for id in "${active_ids[@]}"; do
    if ! detail_json=$(gh_get "repos/${repo}/rulesets/${id}"); then
      fail "Unable to query details for ruleset ${id} on ${repo}"
      continue
    fi

    if ! ruleset_targets_branch "$detail_json" "$branch"; then
      continue
    fi

    matching_rulesets=$((matching_rulesets + 1))

    unexpected_bypass=$(ruleset_unexpected_bypass_actors_summary "$detail_json" "$allow_admin_bypass_mode")
    if [[ -n $unexpected_bypass ]]; then
      unexpected_bypasses+=("ruleset ${id} (${unexpected_bypass})")
    fi

    unexpected_checks=$(ruleset_unexpected_status_checks_summary "$detail_json" "$required_check" "$required_check_integration_id")
    if [[ -n $unexpected_checks ]]; then
      unexpected_status_checks+=("ruleset ${id} (${unexpected_checks})")
    fi

    if [[ $(jq -r 'any(.rules[]?; .type == "deletion")' <<<"$detail_json") == "true" ]]; then
      has_deletion=1
    fi
    if [[ $(jq -r 'any(.rules[]?; .type == "non_fast_forward")' <<<"$detail_json") == "true" ]]; then
      has_non_fast_forward=1
    fi
    if [[ $(jq -r 'any(.rules[]?; .type == "pull_request")' <<<"$detail_json") == "true" ]]; then
      has_pull_request=1
    fi
    if [[ $(jq -r --arg check "$required_check" --argjson integration_id "$required_check_integration_id" \
      'any(.rules[]?; .type == "required_status_checks" and any(.parameters.required_status_checks[]?; .context == $check and .integration_id == $integration_id))' \
      <<<"$detail_json") == "true" ]]; then
      has_required_check=1
    fi
    if [[ $(jq -r --arg check "$required_check" --argjson integration_id "$required_check_integration_id" \
      'any(.rules[]?; .type == "required_status_checks" and .parameters.strict_required_status_checks_policy == true and any(.parameters.required_status_checks[]?; .context == $check and .integration_id == $integration_id))' \
      <<<"$detail_json") == "true" ]]; then
      has_strict_status_checks=1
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
    pass "Required status check '${required_check}' is enforced on ${branch} (integration_id=${required_check_integration_id})"
  else
    fail "Missing required status check '${required_check}' on active ruleset targeting ${branch} (expected integration_id=${required_check_integration_id})"
  fi

  if (( ${#unexpected_status_checks[@]} == 0 )); then
    pass "Active ruleset(s) targeting ${branch} require only '${required_check}' with no legacy or extra status checks"
  else
    local unexpected_status_checks_summary
    unexpected_status_checks_summary=$(IFS='; '; printf '%s' "${unexpected_status_checks[*]}")
    fail "Unexpected required status checks on active ruleset(s) targeting ${branch}: ${unexpected_status_checks_summary}"
  fi

  if [[ $require_strict_status_checks == "true" ]]; then
    if (( has_strict_status_checks )); then
      pass "Strict required status checks policy (up-to-date branch required) is enabled on ${branch}"
    else
      fail "Strict required status checks policy (strict_required_status_checks_policy=true) is not enabled for '${required_check}' on active ruleset targeting ${branch}"
    fi
  fi

  if (( ${#unexpected_bypasses[@]} == 0 )); then
    if [[ -n $allow_admin_bypass_mode ]]; then
      pass "Active ruleset(s) targeting ${branch} have no unexpected bypass actors (allowed: RepositoryRole:5:${allow_admin_bypass_mode})"
    else
      pass "Active ruleset(s) targeting ${branch} have no bypass actors"
    fi
  else
    local unexpected_bypass_summary
    unexpected_bypass_summary=$(IFS='; '; printf '%s' "${unexpected_bypasses[*]}")
    fail "Unexpected bypass actors on active ruleset(s) targeting ${branch}: ${unexpected_bypass_summary}"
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

  if [[ $require_env_no_admin_bypass == "true" ]]; then
    local can_admins_bypass
    can_admins_bypass=$(env_can_admins_bypass "$env_json")
    if [[ $can_admins_bypass == "false" ]]; then
      pass "Environment '${environment}' disables admin bypass (can_admins_bypass=false)"
    else
      fail "Environment '${environment}' must set can_admins_bypass=false (got can_admins_bypass=${can_admins_bypass:-true})"
    fi
  fi

  if [[ $require_env_prevent_self_review == "true" ]]; then
    local prevent_self_review
    prevent_self_review=$(env_prevent_self_review "$env_json")
    if [[ $prevent_self_review == "true" ]]; then
      pass "Environment '${environment}' prevents self-review (prevent_self_review=true)"
    else
      fail "Environment '${environment}' must set prevent_self_review=true (got prevent_self_review=${prevent_self_review:-false})"
    fi
  fi

  if [[ $require_env_reviewers == "true" ]]; then
    local reviewers_json reviewer_count
    reviewers_json=$(env_required_reviewers_json "$env_json")
    reviewer_count=$(jq -r 'length' <<<"$reviewers_json")
    if (( reviewer_count > 0 )); then
      pass "Environment '${environment}' requires deployment reviewers (${reviewer_count} configured)"
    else
      fail "Environment '${environment}' must configure at least one required reviewer"
    fi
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
