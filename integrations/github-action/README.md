# UseAgent GitHub Action

This composite action starts one UseAgent run, waits for it to settle, and posts the result on the issue or pull request that triggered the workflow. Pull request comments use GitHub's issue comment endpoint.

## Set up

1. Open UseAgent and select **API keys** in the Settings rail.
2. Enter a name in the **API key name** field and select **Create key**.
3. When **Copy your new key** appears, select **Copy** and store the key. It is not shown again.
4. In the GitHub repository, create an Actions secret named `USEAGENT_API_KEY` with that value.
5. Copy either `integrations/github-action/examples/issue-labeled.yml` or `integrations/github-action/examples/issue-comment.yml` into the repository's `.github/workflows/` folder.

The comment example accepts commands only from an `OWNER`, `MEMBER`, or `COLLABORATOR`. Keep this `author_association` guard so an untrusted commenter cannot spend the organization's UseAgent credits.

## Use

```yaml
- uses: useagenthq/useagent/integrations/github-action@main
  with:
    api-key: ${{ secrets.USEAGENT_API_KEY }}
    prompt: ${{ github.event.issue.title }}
```

The action supports `issues`, `issue_comment`, `pull_request`, and `pull_request_target` event payloads. It still starts the run for another event, but logs that there is no issue or pull request and skips the comment.

The action first runs the repository's package installer for `agent-client`, then installs the action folder from its lockfile. This is required because Bun copies `file:` packages without installing the copied package's own dependencies. A fresh checkout would otherwise be unable to load dependencies such as `@useagent/artifact-workspace`.

The examples use `@main` because no current release tag contains this action folder. When a release does contain it, pin that release tag or, for an immutable reference, a commit SHA instead of `main`.

## Inputs

| Input | Required | Default | Meaning |
|---|---:|---|---|
| `api-key` | Yes | | UseAgent workspace API key. |
| `prompt` | Yes | | Run prompt. One exact leading `/useagent` command word is removed. An empty result is rejected before a run starts. |
| `engine` | No | Workspace default | Agent engine. |
| `model` | No | Workspace default | Model. |
| `base-url` | No | Hosted UseAgent origin | Origin for a self-hosted UseAgent server, such as `https://useagent.example.com`. An empty value uses the default owned by `@useagent/agent-client`. |
| `github-token` | No | `${{ github.token }}` | Token used to create the issue or pull request comment. |

## Outputs

| Output | Meaning |
|---|---|
| `run-id` | UseAgent run ID. |
| `status` | `completed`, `failed`, or `timeout`. |
| `url` | Link to the UseAgent thread. |

## Result comment

The comment contains one status line, the run summary, and a `Thread:` link. It says plainly when no summary was returned. A very large summary is shortened with a note so the full comment stays below GitHub's 65,536-character limit.

The step fails after posting when the run fails or does not finish in time. A failed GitHub comment request also fails the step.

## Scope

This repository action can be referenced from a workflow by path. It is not a GitHub Marketplace listing, and it does not publish or manage a Marketplace release.
