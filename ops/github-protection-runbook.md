# GitHub Protection Runbook (`main` Ruleset & `oci-production` Branch Lock)

This runbook configures and audits live GitHub protections for `ImKunYoung/skunk-meta-christmas-town` so that:

1. `main` cannot receive direct pushes, force pushes, branch deletions, or merges without an up-to-date branch (`strict_required_status_checks_policy: true`) and a passing `ci-gate` status check from `.github/workflows/coco.yml`.
2. The `oci-production` GitHub Actions environment only releases `OCI_HOST`, `OCI_USER`, `OCI_SSH_KEY`, and `OCI_KNOWN_HOSTS` to deployments running on `main`.

## Prerequisites

- [GitHub CLI (`gh`)](https://cli.github.com/) authenticated as a repository administrator (`gh auth status`).
- `jq` installed locally (used by `ops/apply-github-protection.sh` and `ops/check-github-protection.sh`).

## Quick Start (Recommended): Apply, lock, and verify end to end

Use `ops/apply-github-protection.sh` to preview and idempotently apply both the `protect-main` branch ruleset (requiring only `ci-gate` with `strict_required_status_checks_policy: true`) and the `oci-production` deployment branch lock (`main` only), then configure the read-only GitHub App credentials (`PROTECTION_AUDIT_APP_ID` and `PROTECTION_AUDIT_APP_PRIVATE_KEY`) and verify the drift-check workflow:

1. Preview planned API mutations without modifying GitHub settings:

```sh
./ops/apply-github-protection.sh --dry-run
```

2. Apply the protections and immediately run `./ops/check-github-protection.sh` to verify live compliance:

```sh
./ops/apply-github-protection.sh
```

3. Register a dedicated **read-only GitHub App** installed only on `ImKunYoung/skunk-meta-christmas-town` with **Administration: `Read-only`** and **Metadata: `Read-only`** repository permissions (no write permissions), generate a private key (`.pem`), and store the App ID and private key:

```sh
gh variable set PROTECTION_AUDIT_APP_ID --repo ImKunYoung/skunk-meta-christmas-town
gh secret set PROTECTION_AUDIT_APP_PRIVATE_KEY --repo ImKunYoung/skunk-meta-christmas-town < path/to/private-key.pem
```

(`PROTECTION_AUDIT_APP_ID` may alternatively be stored as a repository Actions secret via `gh secret set PROTECTION_AUDIT_APP_ID --repo ImKunYoung/skunk-meta-christmas-town`.)

4. Trigger a manual `workflow_dispatch` run of `.github/workflows/protection-drift-check.yml` and confirm it mints a short-lived installation token, exits `0`, and prints all `[OK]` checks in `$GITHUB_STEP_SUMMARY`:

```sh
gh workflow run protection-drift-check.yml --repo ImKunYoung/skunk-meta-christmas-town
gh run list --workflow protection-drift-check.yml --repo ImKunYoung/skunk-meta-christmas-town --limit 5
```

The apply script automatically locates the existing `protect-main` ruleset (for example, ID `30276954`) and updates it in place via `PUT` (or creates it via `POST` if missing) with `strict_required_status_checks_policy: true` and `ci-gate` as the sole required status check, enables `custom_branch_policies: true` on `oci-production`, creates the `main` deployment branch policy if absent, and removes any unexpected deployment branch policies. Re-running it when already compliant is a safe no-op.

### Optional flags

Strict up-to-date status checks (`strict_required_status_checks_policy: true`) are enabled by default. Admin bypass and required reviewers remain opt-in so a solo maintainer is not locked out of merging after `ci-gate` passes:

- `--ruleset-id 30276954`: Target a specific ruleset ID explicitly instead of auto-detecting `protect-main`.
- `--required-approvals 1`: Require at least `N` approving pull request reviews (default: `0`).
- `--strict-status-checks` / `--no-strict-status-checks`: Require PR branches to be up to date with `main` before merging (enabled by default; pass `--no-strict-status-checks` to opt out).
- `--admin-bypass [always|pull_request]`: Opt in to a Repository Admin (`actor_id: 5`) bypass actor on the ruleset.
- `--env-reviewer-user-id <USER_ID>` / `--env-reviewer-team-id <TEAM_ID>`: Require manual approval before `deploy-oci` runs (repeatable; look up user IDs with `gh api /users/<github-username> --jq '.id'`).
- `--no-env-admin-bypass` / `--prevent-self-review`: Enforce `can_admins_bypass: false` or `prevent_self_review: true` on `oci-production`.

Run `./ops/apply-github-protection.sh --help` for the complete list of options.

## Manual API Reference

If you prefer to inspect or run the underlying GitHub REST API calls manually, use the steps below.

## 1. Create or update the `main` branch ruleset

First, check whether an active ruleset already exists for `main` so you update it in place rather than creating a duplicate overlapping ruleset:

```sh
gh api \
  -H "Accept: application/vnd.github+json" \
  /repos/ImKunYoung/skunk-meta-christmas-town/rulesets \
  --jq '.[] | {id, name, target, enforcement}'
```

### Update an existing ruleset in place (`PUT`)

If a ruleset already exists (for example, `protect-main` with ID `30276954`), update it in place using `PUT` so `required_status_checks` enforces `ci-gate` while keeping `deletion`, `non_fast_forward`, and `pull_request` active:

```sh
RULESET_ID=30276954 # replace with the ID returned above

gh api \
  --method PUT \
  -H "Accept: application/vnd.github+json" \
  "/repos/ImKunYoung/skunk-meta-christmas-town/rulesets/${RULESET_ID}" \
  --input - <<'EOF'
{
  "name": "protect-main",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": {
    "ref_name": {
      "include": ["refs/heads/main"],
      "exclude": []
    }
  },
  "rules": [
    {
      "type": "deletion"
    },
    {
      "type": "non_fast_forward"
    },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": true,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          {
            "context": "ci-gate",
            "integration_id": 15368
          }
        ]
      }
    }
  ]
}
EOF
```

### Create a new ruleset (`POST`)

If no `main` ruleset exists yet, create an active repository ruleset targeting `refs/heads/main` that blocks branch deletions and force pushes, requires pull requests, and requires the `ci-gate` status check on an up-to-date branch before merging:

```sh
gh api \
  --method POST \
  -H "Accept: application/vnd.github+json" \
  /repos/ImKunYoung/skunk-meta-christmas-town/rulesets \
  --input - <<'EOF'
{
  "name": "protect-main",
  "target": "branch",
  "enforcement": "active",
  "bypass_actors": [],
  "conditions": {
    "ref_name": {
      "include": ["refs/heads/main"],
      "exclude": []
    }
  },
  "rules": [
    {
      "type": "deletion"
    },
    {
      "type": "non_fast_forward"
    },
    {
      "type": "pull_request",
      "parameters": {
        "required_approving_review_count": 0,
        "dismiss_stale_reviews_on_push": false,
        "require_code_owner_review": false,
        "require_last_push_approval": false,
        "required_review_thread_resolution": false
      }
    },
    {
      "type": "required_status_checks",
      "parameters": {
        "strict_required_status_checks_policy": true,
        "do_not_enforce_on_create": false,
        "required_status_checks": [
          {
            "context": "ci-gate",
            "integration_id": 15368
          }
        ]
      }
    }
  ]
}
EOF
```

> **Important:** The `context` value must match the `ci-gate` job name in `.github/workflows/coco.yml` exactly, otherwise pull requests will stall waiting for a nonexistent status check.

### Optional ruleset hardening and admin bypass

- **Require peer review:** Change `"required_approving_review_count": 0` to `1` (or higher) if multiple maintainers review pull requests. Leaving it at `0` still enforces pull requests and the `ci-gate` check while allowing a solo maintainer to merge after CI passes.
- **Require up-to-date branch before merge (enabled by default):** `"strict_required_status_checks_policy": true` requires branches to be rebased/merged with `main` before merging so `ci-gate` validates the latest base commit. Only set it to `false` (or pass `--no-strict-status-checks`) if you intentionally want to allow non-strict merges.
- **Optional admin bypass:** `bypass_actors` defaults to `[]` so nobody can accidentally bypass `ci-gate` or push directly to `main`. If you intentionally want repository administrators to have an emergency bypass, add:
  ```json
  {
    "actor_id": 5,
    "actor_type": "RepositoryRole",
    "bypass_mode": "always"
  }
  ```
  (`actor_id: 5` is the built-in Repository Admin role; use `"bypass_mode": "pull_request"` to restrict bypasses to pull requests only.)

## 2. Enable custom deployment branch policies on `oci-production`

Update the `oci-production` environment so it uses custom deployment branch policies instead of allowing any branch:

```sh
gh api \
  --method PUT \
  -H "Accept: application/vnd.github+json" \
  /repos/ImKunYoung/skunk-meta-christmas-town/environments/oci-production \
  --input - <<'EOF'
{
  "deployment_branch_policy": {
    "protected_branches": false,
    "custom_branch_policies": true
  }
}
EOF
```

### Optional environment reviewers and admin bypass

To require manual approval before `deploy-oci` runs or to prevent repository admins from bypassing environment protection rules, include `reviewers`, `prevent_self_review`, and `can_admins_bypass` in the `PUT` payload above:

```sh
# Look up a GitHub user ID:
gh api /users/<github-username> --jq '.id'

gh api \
  --method PUT \
  -H "Accept: application/vnd.github+json" \
  /repos/ImKunYoung/skunk-meta-christmas-town/environments/oci-production \
  --input - <<'EOF'
{
  "can_admins_bypass": false,
  "prevent_self_review": false,
  "reviewers": [
    {
      "type": "User",
      "id": 12345678
    }
  ],
  "deployment_branch_policy": {
    "protected_branches": false,
    "custom_branch_policies": true
  }
}
EOF
```

Replace `12345678` with the numeric user ID (or use `"type": "Team"` with a team ID). Note that adding required reviewers pauses automatic deployments on `main` until a reviewer approves each deployment in GitHub Actions.

## 3. Restrict `oci-production` deployments to `main`

Add a deployment branch policy allowing only the `main` branch to deploy to `oci-production`:

```sh
gh api \
  --method POST \
  -H "Accept: application/vnd.github+json" \
  /repos/ImKunYoung/skunk-meta-christmas-town/environments/oci-production/deployment-branch-policies \
  --input - <<'EOF'
{
  "name": "main",
  "type": "branch"
}
EOF
```

Confirm that `main` is the only deployment branch policy on `oci-production`:

```sh
gh api \
  -H "Accept: application/vnd.github+json" \
  /repos/ImKunYoung/skunk-meta-christmas-town/environments/oci-production/deployment-branch-policies
```

If any unexpected branch policy exists, delete it by ID (`DELETE /repos/ImKunYoung/skunk-meta-christmas-town/environments/oci-production/deployment-branch-policies/<POLICY_ID>`).

## 4. Verify live settings and audit for drift

Run the read-only drift-check script:

```sh
./ops/check-github-protection.sh
```

The script exits `0` when all protections are active and non-zero with a per-check diagnostic message if any rule or branch policy is missing or weakened.

You can also inspect the raw API responses directly:

```sh
gh api -H "Accept: application/vnd.github+json" /repos/ImKunYoung/skunk-meta-christmas-town/rulesets
gh api -H "Accept: application/vnd.github+json" /repos/ImKunYoung/skunk-meta-christmas-town/environments/oci-production
gh api -H "Accept: application/vnd.github+json" /repos/ImKunYoung/skunk-meta-christmas-town/environments/oci-production/deployment-branch-policies
```

## 5. Configure the scheduled drift-check workflow (GitHub App)

The `.github/workflows/protection-drift-check.yml` workflow runs `./ops/check-github-protection.sh` daily, on `workflow_dispatch`, and on pushes to `main` touching `.github/workflows/**` or `ops/**`. It verifies that `main` enforces `ci-gate` as the sole required status check with `strict_required_status_checks_policy: true` (failing if legacy checks or non-strict settings remain) and that `oci-production` restricts deployments exclusively to `main`. Because the default `GITHUB_TOKEN` cannot read repository rulesets or environment branch policies, the workflow exchanges dedicated **read-only GitHub App** credentials for a short-lived installation token (automatically revoked when the job finishes), eliminating personal access token expiration and maintainer offboarding risk:

1. Register a dedicated **GitHub App** (GitHub Settings → Developer settings → GitHub Apps → New GitHub App):
   - Disable **Webhook** (uncheck **Active**).
   - Under **Repository permissions**, grant **only**:
     - **Administration**: `Read-only`
     - **Metadata**: `Read-only`
   - Do **not** grant any write permissions. The drift-check workflow is strictly read-only and never modifies repository settings (`ops/apply-github-protection.sh` remains a manual admin operation).
   - Under **Where can this GitHub App be installed?**, select **Only on this account**.
2. Install the GitHub App on **Only select repositories** → `ImKunYoung/skunk-meta-christmas-town`.
3. Note the numeric **App ID** on the App's General page, and click **Generate a private key** to download a `.pem` file.
4. Store the App ID in `PROTECTION_AUDIT_APP_ID` (repository Actions variable, or repository Actions secret) and the private key in the `PROTECTION_AUDIT_APP_PRIVATE_KEY` repository Actions secret:

```sh
gh variable set PROTECTION_AUDIT_APP_ID --repo ImKunYoung/skunk-meta-christmas-town
gh secret set PROTECTION_AUDIT_APP_PRIVATE_KEY --repo ImKunYoung/skunk-meta-christmas-town < path/to/private-key.pem
```

Delete the local `.pem` file once it has been uploaded to GitHub Actions secrets.

5. Verify the workflow immediately after applying live protections by triggering a manual `workflow_dispatch` run:

```sh
gh workflow run protection-drift-check.yml --repo ImKunYoung/skunk-meta-christmas-town
```

6. Confirm the `workflow_dispatch` run exits `0` and inspect the **GitHub Protection Drift Check** step summary on the Actions run page to verify every branch ruleset (including strict status checks and no legacy checks) and `oci-production` deployment branch policy check passed:

```sh
gh run list --workflow protection-drift-check.yml --repo ImKunYoung/skunk-meta-christmas-town --limit 5
```

If `PROTECTION_AUDIT_APP_ID` or `PROTECTION_AUDIT_APP_PRIVATE_KEY` is missing, if installation token minting fails, or if live protections drift, the workflow fails strictly with a non-zero exit code and writes a diagnostic summary with remediation commands to the workflow step summary (`$GITHUB_STEP_SUMMARY`).

### Rotating the GitHub App private key (`PROTECTION_AUDIT_APP_PRIVATE_KEY`)

GitHub App installation tokens are short-lived and minted per run, so there is no recurring personal token expiration. Rotate the App private key periodically according to your security policy (or immediately if key exposure is suspected or a drift-check run reports an authentication error):

1. Open the GitHub App settings (GitHub Settings → Developer settings → GitHub Apps → your drift-check App) and click **Generate a private key** to download a new `.pem` file. GitHub Apps support multiple active private keys simultaneously, allowing zero-downtime rotation.
2. Replace the `PROTECTION_AUDIT_APP_PRIVATE_KEY` repository Actions secret with the new `.pem` file:

```sh
gh secret set PROTECTION_AUDIT_APP_PRIVATE_KEY --repo ImKunYoung/skunk-meta-christmas-town < path/to/new-private-key.pem
```

3. Trigger a `workflow_dispatch` run and confirm it exits `0` with a passing step summary:

```sh
gh workflow run protection-drift-check.yml --repo ImKunYoung/skunk-meta-christmas-town
```

4. Delete (revoke) the superseded private key in the GitHub App settings page and remove the local `.pem` file.
