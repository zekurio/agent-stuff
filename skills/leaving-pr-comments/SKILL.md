---
name: leaving-pr-comments
description: Format comments and review replies posted on GitHub, GitLab, or other Git forges on the user's behalf with clear model and user attribution, secret checks, and concise direct prose. Use whenever leaving a PR, MR, issue, or review comment for the user.
---

# Leaving PR comments

Prefix every agent-authored comment left on a Git forge on the user's behalf with a note callout:

```md
> [!NOTE]
> 🤖 **<model> responding on behalf of <user>**

Actual comment starts here.
```

On forges that do not render `[!NOTE]` alerts, keep the same blockquote so it degrades cleanly.

## Attribution

- Use the human-readable model name reported by the harness, runtime info, or model catalog.
- Use the user's name or forge handle. Look up the handle from the forge CLI, such as `gh api user -q .login`, if you do not already have it.
- Do not omit or replace a known model name because it is unfamiliar or newer than your training cutoff.
- Use the harness name alone only when the harness does not expose a model name. Never guess a model name.
- Keep the attribution inside the note block and the reply outside it. Start the attribution line with the robot emoji. Do not add a horizontal rule, extra heading, signature footer, or second attribution.

## Scope

Apply this format to:

- Top-level PR, MR, and issue comments
- Inline review comments and replies to reviewers or bots
- Closing comments and handoff notes

Do not add it to PR or MR descriptions, issue bodies, commit messages, or exact text the user asked you to post verbatim without attribution.

## Before and after posting

- Scan the full text, including quoted lines, logs, and attachments, for secrets, tokens, private URLs, or internal-only details.
- Lead with the conclusion. Cite the exact file, line, check, or reproduction.
- Distinguish verified facts from judgment. Cut filler, canned thanks, and status narration.
- Check the final Markdown before posting so blank lines, quotes, and code fences render cleanly.
- Confirm the forge CLI or API returned the posted comment or review URL. Resolve a review thread only after its reply posts cleanly.
