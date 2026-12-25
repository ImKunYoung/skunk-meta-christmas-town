#!/usr/bin/env bash
set -euo pipefail

# Idempotent admin script to configure GitHub branch ruleset and oci-production
# environment deployment branch lock for ImKunYoung/skunk-meta-christmas-town.
# Never prints tokens or secrets. Use --dry-run to preview planned API changes.

script_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=ops/lib/github-protection-common.sh
source "${script_dir}/lib/github-protection-common.sh"

repo=${REPO:-ImKunYoung/skunk-meta-christmas-town}
branch=${BRANCH:-main}
environment=${ENVIRONMENT:-oci-production}
required_check=${REQUIRED_CHECK:-ci-gate}
required_check_integration_id=${REQUIRED_CHECK_INTEGRATION_ID:-15368}
ruleset_name=${RULESET_NAME:-protect-main}
ruleset_id=${RULESET_ID:-}
required_approvals=0
strict_status_checks=true
admin_bypass_mode=""
env_no_admin_bypass=false
env_prevent_self_review=false
dry_run=false
skip_verify=false
declare -a env_reviewer_user_ids=()
declare -a env_reviewer_team_ids=()

usage() {
  cat <<'EOF'
Usage: ops/apply-github-protection.sh [options]

Idempotently configures the repository branch ruleset (requiring ci-gate) and
the oci-production environment deployment branch lock (allowing only main).

Options:
  -n, --dry-run                    Preview planned API mutations without writing
      --repo OWNER/REPO            Target repository (default: ImKunYoung/skunk-meta-christmas-town)
      --branch BRANCH              Protected/deployable branch (default: main)
      --environment ENV            GitHub Actions environment (default: oci-production)
      --required-check CHECK       Required status check context (default: ci-gate)
      --required-check-integration-id ID
                                   Required status check GitHub App integration ID (default: 15368)
      --ruleset-id ID              Explicit ruleset ID to update in place (auto-detected if omitted)
      --ruleset-name NAME          Ruleset name (default: protect-main)
      --required-approvals N       Opt-in approving review count on PRs (default: 0)
      --strict-status-checks       Require branch to be up to date before merging (default)
      --no-strict-status-checks    Opt-out: allow merging without branch being up to date
      --admin-bypass [MODE]        Opt-in: add Repository Admin bypass actor (always|pull_request; default: always)
      --env-reviewer-user-id ID    Opt-in: require GitHub user ID as environment reviewer (repeatable)
      --env-reviewer-team-id ID    Opt-in: require GitHub team ID as environment reviewer (repeatable)
      --no-env-admin-bypass        Opt-in: set can_admins_bypass=false on environment
      --prevent-self-review        Opt-in: set prevent_self_review=true on environment
      --skip-verify                Skip running ops/check-github-protection.sh after live apply
  -h, --help                       Show this help message
EOF
}

require_value() {
  local opt=$1
  local val=${2:-}
  if [[ -z $val ]]; then
    printf 'Option %s requires a value\n' "$opt" >&2
    exit 2
  fi
}

while (( $# > 0 )); do
  case "$1" in
    -n|--dry-run)
      dry_run=true
      shift
      ;;
    --repo)
      require_value "$1" "${2:-}"
      repo=$2
      shift 2
      ;;
    --branch)
      require_value "$1" "${2:-}"
      branch=$2
      shift 2
      ;;
    --environment)
      require_value "$1" "${2:-}"
      environment=$2
      shift 2
      ;;
    --required-check)
      require_value "$1" "${2:-}"
      required_check=$2
      shift 2
      ;;
    --required-check-integration-id)
      require_value "$1" "${2:-}"
      required_check_integration_id=$2
      shift 2
      ;;
    --ruleset-id)
      require_value "$1" "${2:-}"
      ruleset_id=$2
      shift 2
      ;;
    --ruleset-name)
      require_value "$1" "${2:-}"
      ruleset_name=$2
      shift 2
      ;;
    --required-approvals)
      require_value "$1" "${2:-}"
      required_approvals=$2
      shift 2
      ;;
    --strict-status-checks)
      strict_status_checks=true
      shift
      ;;
    --no-strict-status-checks)
      strict_status_checks=false
      shift
      ;;
    --admin-bypass)
      if (( $# >= 2 )) && [[ $2 != -* ]]; then
        admin_bypass_mode=$2
        shift 2
      else
        admin_bypass_mode="always"
        shift
      fi
      ;;
    --env-reviewer-user-id)
      require_value "$1" "${2:-}"
      env_reviewer_user_ids+=("$2")
      shift 2
      ;;
    --env-reviewer-team-id)
      require_value "$1" "${2:-}"
      env_reviewer_team_ids+=("$2")
      shift 2
      ;;
    --no-env-admin-bypass)
      env_no_admin_bypass=true
      shift
      ;;
    --prevent-self-review)
      env_prevent_self_review=true
      shift
      ;;
    --skip-verify)
      skip_verify=true
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      printf 'Unknown option: %s\n' "$1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

validate_github_protection_inputs "$repo" "$branch" "$environment" "$required_check" "$required_check_integration_id"
if [[ -z $ruleset_name ]]; then
  printf 'Invalid RULESET_NAME: must not be empty\n' >&2
  exit 2
fi
if [[ -n $ruleset_id && ! $ruleset_id =~ ^[1-9][0-9]*$ ]]; then
  printf 'Invalid RULESET_ID: %s\n' "$ruleset_id" >&2
  exit 2
fi
if [[ ! $required_approvals =~ ^[0-9]+$ ]]; then
  printf 'Invalid --required-approvals: %s (expected non-negative integer)\n' "$required_approvals" >&2
  exit 2
fi
if [[ -n $admin_bypass_mode && $admin_bypass_mode != "always" && $admin_bypass_mode != "pull_request" ]]; then
  printf 'Invalid --admin-bypass mode: %s (expected always or pull_request)\n' "$admin_bypass_mode" >&2
  exit 2
fi
for uid in "${env_reviewer_user_ids[@]}"; do
  if [[ ! $uid =~ ^[1-9][0-9]*$ ]]; then
    printf 'Invalid --env-reviewer-user-id: %s (expected positive integer)\n' "$uid" >&2
    exit 2
  fi
done
for tid in "${env_reviewer_team_ids[@]}"; do
  if [[ ! $tid =~ ^[1-9][0-9]*$ ]]; then
    printf 'Invalid --env-reviewer-team-id: %s (expected positive integer)\n' "$tid" >&2
    exit 2
  fi
done

require_github_protection_commands

gh_write_json() {
  local method=$1
  local endpoint=$2
  local payload=$3
  if [[ $dry_run == true ]]; then
    printf '[DRY-RUN] %s %s\n' "$method" "$endpoint"
    printf '%s\n' "$payload"
    return 0
  fi
  printf '[APPLY] %s %s\n' "$method" "$endpoint"
  gh api --method "$method" -H 'Accept: application/vnd.github+json' "$endpoint" --input - <<<"$payload" >/dev/null
}

gh_delete() {
  local endpoint=$1
  if [[ $dry_run == true ]]; then
    printf '[DRY-RUN] DELETE %s\n' "$endpoint"
    return 0
  fi
  printf '[APPLY] DELETE %s\n' "$endpoint"
  gh api --method DELETE -H 'Accept: application/vnd.github+json' "$endpoint" >/dev/null
}

build_ruleset_payload() {
  local bypass_json='[]'
  if [[ -n $admin_bypass_mode ]]; then
    bypass_json=$(jq -nc --arg mode "$admin_bypass_mode" '[{actor_id: 5, actor_type: "RepositoryRole", bypass_mode: $mode}]')
  fi

  jq -n \
    --arg name "$ruleset_name" \
    --arg ref "refs/heads/${branch}" \
    --arg check "$required_check" \
    --argjson integration_id "$required_check_integration_id" \
    --argjson approvals "$required_approvals" \
    --argjson strict "$strict_status_checks" \
    --argjson bypass "$bypass_json" \
    '{
      name: $name,
      target: "branch",
      enforcement: "active",
      bypass_actors: $bypass,
      conditions: {
        ref_name: {
          include: [$ref],
          exclude: []
        }
      },
      rules: [
        { type: "deletion" },
        { type: "non_fast_forward" },
        {
          type: "pull_request",
          parameters: {
            required_approving_review_count: $approvals,
            dismiss_stale_reviews_on_push: false,
            require_code_owner_review: false,
            require_last_push_approval: false,
            required_review_thread_resolution: false
          }
        },
        {
          type: "required_status_checks",
          parameters: {
            strict_required_status_checks_policy: $strict,
            do_not_enforce_on_create: false,
            required_status_checks: [
              { context: $check, integration_id: $integration_id }
            ]
          }
        }
      ]
    }'
}

ruleset_matches_desired() {
  local existing_json=$1
  local desired_json=$2
  local matches
  matches=$(
    jq -r \
      --argjson desired "$desired_json" \
      '
      def norm_bypass:
        [(. // [])[] | {actor_id, actor_type, bypass_mode}]
        | sort_by(.actor_type, .actor_id, .bypass_mode);

      (.name == $desired.name) and
      (.target == $desired.target) and
      (.enforcement == $desired.enforcement) and
      ((.conditions.ref_name.include // []) == $desired.conditions.ref_name.include) and
      ((.conditions.ref_name.exclude // []) == $desired.conditions.ref_name.exclude) and
      ((.bypass_actors | norm_bypass) == ($desired.bypass_actors | norm_bypass)) and
      ((.rules // []) | length == 4) and
      any(.rules[]?; .type == "deletion") and
      any(.rules[]?; .type == "non_fast_forward") and
      any(.rules[]?;
        .type == "pull_request" and
        (.parameters.required_approving_review_count == $desired.rules[2].parameters.required_approving_review_count) and
        (.parameters.dismiss_stale_reviews_on_push == false) and
        (.parameters.require_code_owner_review == false) and
        (.parameters.require_last_push_approval == false) and
        (.parameters.required_review_thread_resolution == false)
      ) and
      any(.rules[]?;
        .type == "required_status_checks" and
        (.parameters.strict_required_status_checks_policy == $desired.rules[3].parameters.strict_required_status_checks_policy) and
        (.parameters.do_not_enforce_on_create == false) and
        (
          [.parameters.required_status_checks[]? | {context, integration_id: (.integration_id // null)}] ==
          [{
            context: $desired.rules[3].parameters.required_status_checks[0].context,
            integration_id: $desired.rules[3].parameters.required_status_checks[0].integration_id
          }]
        )
      )
      ' <<<"$existing_json"
  )
  [[ $matches == "true" ]]
}

reconcile_ruleset() {
  local desired_payload
  desired_payload=$(build_ruleset_payload)

  local target_id=$ruleset_id
  local existing_detail=""

  if [[ -n $target_id ]]; then
    existing_detail=$(gh_get "repos/${repo}/rulesets/${target_id}")
  else
    local rulesets_json
    rulesets_json=$(gh_get "repos/${repo}/rulesets?per_page=100")

    target_id=$(
      jq -r --arg name "$ruleset_name" \
        '[.[] | select(.target == "branch" and .name == $name) | .id] | first // empty' \
        <<<"$rulesets_json"
    )

    if [[ -n $target_id ]]; then
      existing_detail=$(gh_get "repos/${repo}/rulesets/${target_id}")
    else
      local id detail
      while IFS= read -r id; do
        [[ -z $id ]] && continue
        detail=$(gh_get "repos/${repo}/rulesets/${id}")
        if ruleset_targets_branch "$detail" "$branch"; then
          target_id=$id
          existing_detail=$detail
          break
        fi
      done < <(jq -r '.[] | select(.target == "branch") | .id' <<<"$rulesets_json")
    fi
  fi

  if [[ -n $target_id ]]; then
    if ruleset_matches_desired "$existing_detail" "$desired_payload"; then
      printf '[OK] Ruleset %s (%s) already matches desired configuration; no update needed.\n' "$target_id" "$ruleset_name"
      return 0
    fi
    gh_write_json PUT "repos/${repo}/rulesets/${target_id}" "$desired_payload"
  else
    gh_write_json POST "repos/${repo}/rulesets" "$desired_payload"
  fi
}

build_environment_payload() {
  local existing_env_json=${1:-}
  local reviewers_json='[]'
  local uid tid

  if (( ${#env_reviewer_user_ids[@]} > 0 || ${#env_reviewer_team_ids[@]} > 0 )); then
    for uid in "${env_reviewer_user_ids[@]}"; do
      reviewers_json=$(jq -nc --argjson arr "$reviewers_json" --argjson id "$uid" '$arr + [{type: "User", id: $id}]')
    done
    for tid in "${env_reviewer_team_ids[@]}"; do
      reviewers_json=$(jq -nc --argjson arr "$reviewers_json" --argjson id "$tid" '$arr + [{type: "Team", id: $id}]')
    done
  else
    reviewers_json=$(env_required_reviewers_json "$existing_env_json")
  fi

  local desired_can_admins_bypass=""
  if [[ $env_no_admin_bypass == true ]]; then
    desired_can_admins_bypass="false"
  else
    desired_can_admins_bypass=$(env_can_admins_bypass "$existing_env_json")
  fi

  local desired_prevent_self_review=""
  if [[ $env_prevent_self_review == true ]]; then
    desired_prevent_self_review="true"
  else
    desired_prevent_self_review=$(env_prevent_self_review "$existing_env_json")
  fi

  jq -n \
    --argjson reviewers "$reviewers_json" \
    --arg can_admins_bypass "$desired_can_admins_bypass" \
    --arg prevent_self_review "$desired_prevent_self_review" \
    '
    {
      deployment_branch_policy: {
        protected_branches: false,
        custom_branch_policies: true
      }
    }
    + (if ($reviewers | length) > 0 then {reviewers: $reviewers} else {} end)
    + (if $can_admins_bypass == "true" then {can_admins_bypass: true} elif $can_admins_bypass == "false" then {can_admins_bypass: false} else {} end)
    + (if $prevent_self_review == "true" then {prevent_self_review: true} elif $prevent_self_review == "false" then {prevent_self_review: false} else {} end)
    '
}

env_custom_currently_enabled=false

reconcile_environment() {
  local env_json=""
  local custom_enabled="false"
  local protected_enabled="false"
  local has_env_overrides=false

  if (( ${#env_reviewer_user_ids[@]} > 0 || ${#env_reviewer_team_ids[@]} > 0 )) || [[ $env_no_admin_bypass == true || $env_prevent_self_review == true ]]; then
    has_env_overrides=true
  fi

  if env_json=$(gh_get "repos/${repo}/environments/${environment}" 2>/dev/null); then
    custom_enabled=$(env_custom_branch_policies_enabled "$env_json")
    protected_enabled=$(env_protected_branches_enabled "$env_json")
  fi

  if [[ $custom_enabled == "true" ]]; then
    env_custom_currently_enabled=true
  fi

  if [[ $custom_enabled == "true" && $protected_enabled == "false" && $has_env_overrides == false ]]; then
    printf '[OK] Environment '\''%s'\'' already enforces custom deployment branch policies; no update needed.\n' "$environment"
    return 0
  fi

  local env_payload
  env_payload=$(build_environment_payload "$env_json")
  gh_write_json PUT "repos/${repo}/environments/${environment}" "$env_payload"
}

reconcile_branch_policies() {
  local policies_json='{"branch_policies":[]}'

  if [[ $dry_run == true && $env_custom_currently_enabled != true ]]; then
    printf '[INFO] Environment '\''%s'\'' does not have custom_branch_policies enabled yet; planning branch policy creation for '\''%s'\''.\n' "$environment" "$branch"
  else
    policies_json=$(gh_get "repos/${repo}/environments/${environment}/deployment-branch-policies?per_page=100")
  fi

  local has_target_branch
  has_target_branch=$(branch_policies_has_target_branch "$policies_json" "$branch")

  local -a unexpected_ids=()
  local pid
  while IFS= read -r pid; do
    [[ -n $pid ]] && unexpected_ids+=("$pid")
  done < <(branch_policies_unexpected_ids "$policies_json" "$branch")

  if [[ $has_target_branch == "true" && ${#unexpected_ids[@]} -eq 0 ]]; then
    printf '[OK] Environment '\''%s'\'' deployment branch policies already restrict deployments exclusively to '\''%s'\''.\n' "$environment" "$branch"
    return 0
  fi

  if [[ $has_target_branch != "true" ]]; then
    local policy_payload
    policy_payload=$(jq -n --arg branch "$branch" '{name: $branch, type: "branch"}')
    gh_write_json POST "repos/${repo}/environments/${environment}/deployment-branch-policies" "$policy_payload"
  fi

  for pid in "${unexpected_ids[@]}"; do
    gh_delete "repos/${repo}/environments/${environment}/deployment-branch-policies/${pid}"
  done
}

reconcile_ruleset
reconcile_environment
reconcile_branch_policies

if [[ $dry_run == true ]]; then
  printf 'Dry run complete for %s (%s / %s); no changes were applied.\n' "$repo" "$branch" "$environment"
  exit 0
fi

if [[ $skip_verify == false ]]; then
  if [[ -x "${script_dir}/check-github-protection.sh" ]]; then
    verify_require_env_reviewers=false
    if (( ${#env_reviewer_user_ids[@]} > 0 || ${#env_reviewer_team_ids[@]} > 0 )); then
      verify_require_env_reviewers=true
    fi
    REPO="$repo" \
    BRANCH="$branch" \
    ENVIRONMENT="$environment" \
    REQUIRED_CHECK="$required_check" \
    REQUIRED_CHECK_INTEGRATION_ID="$required_check_integration_id" \
    REQUIRE_STRICT_STATUS_CHECKS="$strict_status_checks" \
    ALLOW_ADMIN_BYPASS_MODE="$admin_bypass_mode" \
    REQUIRE_ENV_NO_ADMIN_BYPASS="$env_no_admin_bypass" \
    REQUIRE_ENV_PREVENT_SELF_REVIEW="$env_prevent_self_review" \
    REQUIRE_ENV_REVIEWERS="$verify_require_env_reviewers" \
      "${script_dir}/check-github-protection.sh"
  fi
fi

printf 'GitHub protections applied for %s (%s / %s).\n' "$repo" "$branch" "$environment"
