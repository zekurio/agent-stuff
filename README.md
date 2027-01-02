# agent-stuff

My shared agent skills and [Pi](https://pi.dev) extensions.

## Skills


| Skill | What it does |
| --- | --- |
| [`babysit`](skills/babysit/SKILL.md) | Watches a PR through CI and review rounds, fixes findings, and merges it with `full-send`. |
| [`bro`](skills/bro/SKILL.md) | Restates the last response in plain language. |
| [`frontend-design`](skills/frontend-design/SKILL.md) | Guides distinctive visual design for frontend work. |
| [`git-forges`](skills/git-forges/SKILL.md) | Inspects Git forges with Git, raw file requests, and forge-native CLIs. |
| [`leaving-pr-comments`](skills/leaving-pr-comments/SKILL.md) | Formats agent-authored forge comments with model and user attribution and secret checks. |
| [`modernize`](skills/modernize/SKILL.md) | Rebases an aging PR or branch onto latest base and checks whether its design still fits. |
| [`unslop`](skills/unslop/SKILL.md) | Removes stock AI phrasing and rewrites prose in a human voice. |

### Updating vendored skills

`frontend-design`, `bro`, and `unslop` are copied from upstream repositories.
Their source paths and imported commits live in
[`upstreams/skills.json`](upstreams/skills.json).

```sh
npm run skills:check   # report available upstream changes
npm run skills:update  # import the latest versions
```

The updater copies each skill and its license from a shallow clone. It then
applies any local patch under [`upstreams/patches`](upstreams/patches).
This repository enables `unslop` by default and adds a guard for factual
writing, so those changes are kept as a small patch instead of editing the
vendored source silently.

## Pi extensions

| Extension | What it does |
| --- | --- |
| [`firecrawl`](extensions/firecrawl) | Adds `web_search` and `web_extract` tools backed by [Firecrawl](https://firecrawl.dev). |
| [`attachments`](extensions/attachments) | Shows pasted and dropped files as `[Image #N]` and `[Video #N]`. |
| [`openai-fast-models`](extensions/openai-fast-models) | Adds Fast variants to `/model` for OpenAI and Codex. |
| [`strata`](extensions/strata) | Discovers loaded models from a local Strata server at startup and on `/model` refresh. |
| [`subagents`](extensions/subagents) | Delegates read-only tasks with optional per-task models, thinking levels and instructions. |

### OpenAI Fast models

Use `/openai-models` to see the models and speeds that Pi and your local
Codex CLI have in common. This picker reads `$CODEX_HOME/models_cache.json`
(default `~/.codex/models_cache.json`) when the extension loads. If the file
is missing or more than 24 hours old, open Codex and run `/reload` in Pi.
The cache reflects the Codex account, which may differ from Pi's. It does
not verify access or change `/model` or your saved scope.

Search for `fast` in `/model` or start Pi with
`pi --model openai/gpt-6.3-astra-fast`. If you logged in with
`/login openai-codex`, use `openai-codex/gpt-6.3-astra-fast` instead.
Choose the base model to return to the provider default. These entries
replace the `/fast` command. The variants pick up `models.json` overrides
for limits, input types and thinking levels at startup and on selection.

Fast uses the same model and thinking levels but requests priority processing.
[Fast mode](https://developers.openai.com/api/docs/guides/fast-mode) can use more credits.
If OpenAI omits the tier, Pi estimates Fast pricing, twice the standard rate
for GPT-6.3 Astra. A reported downgrade uses standard pricing. On a
subscription, the dollar amount estimates API cost, not your bill.

The extension adds `-ultrafast` only when the Codex cache lists that speed
for GPT-6.2 Astra, GPT-6.2 Sol, GPT-6 Astra or GPT-6.1 Sol.
[Ultrafast](https://learn.chatgpt.com/docs/agent-configuration/speed) requires
separate access and can use substantially more credits. Estimates follow
[API pricing](https://developers.openai.com/api/docs/pricing?latest-pricing=ultrafast),
not subscription allowance multipliers.

### Web search

`web_search` returns titles, URLs, and snippets. It can filter by domain
and by recency. `web_extract` reads one page as markdown, 12,000 characters
per call by default. The model pages on with `offset`, or passes `query` to get
only the passages around a literal match. Pi keeps scraped pages for 10
minutes, so paging does not spend more credits.

The Firecrawl tools call Firecrawl's REST API with `fetch` and have no runtime
dependencies. Put the key alone on one line in `~/.pi/agent/firecrawl.key`
(mode `0600`) and run `/reload`. The file follows `PI_CODING_AGENT_DIR` if
set. The environment variable `FIRECRAWL_API_KEY` takes precedence. For a
self-hosted instance, set `FIRECRAWL_URL` and optionally `FIRECRAWL_API_KEY`.
Custom endpoints never receive the key from the file.

### Attachments

Paste a file path or drop files into the terminal. The editor shows labels
like `[Video #1] [Image #2]` in place of the paths. You can mix images and
videos in one drop. Plain absolute paths, quoted or escaped paths, and
`file://` URIs work. Pi's `Ctrl+V` shortcut also works for clipboard images.

When you send the prompt, Pi attaches the images inline. For a video, the
extension adds the **local file path** to the prompt so the agent can inspect
the file with local tools. The model sees the path, not the video or its
preview. Supported video extensions are MP4, MOV, M4V, WebM, MKV, AVI and OGV.

In terminals with Kitty or iTerm2 graphics, move the cursor onto a label
to preview it above the prompt. Video previews show the first frame and
require `ffmpeg` on PATH. Move away to hide the preview. In terminals with
file links, Cmd-click or Ctrl-click a label to open the original file.

Numbers keep counting up for the whole Pi process, so a prompt recalled from
history still refers to its own files. Backspace, Delete, and the arrow keys
treat a placeholder as one character, like Pi's `[paste #N]` markers. This
wraps a private editor method, so a Pi update can quietly turn it back into
character-by-character deletion. In bash mode (`!`) the real path is
inserted. The extension replaces Pi's editor, so it conflicts with other
extensions that also replace it.

### Local models

`strata` registers a `strata` provider pointing at `http://127.0.0.1:8080/v1`
by default, overridable with `STRATA_BASE_URL` or `STRATA_URL` (and
`STRATA_API_KEY` when the server requires a key). It probes `/v1/models` and
`/health` with a short timeout, maps context windows, output caps, vision
input, and per-family thinking levels, and refreshes the catalog when you open
`/model`. When Strata is stopped or unreachable, it registers an empty model
list without blocking Pi startup.

### Subagents

The extension registers `subagent` and `/agents` only when `subagents.json`
exists in Pi's agent directory. Home Manager can own the whole file:

```nix
home.file.".pi/agent/subagents.json".text = builtins.toJSON {
  maxConcurrency = 3;
  timeoutMs = 180000;
  maxTurns = 12;
  maxReportChars = 6000;
  defaults = {
    model = "inherit";
    thinking = "inherit";
  };
  tools = ["read" "grep" "find" "ls" "web_search" "web_extract"];
};
```

If upgrading from named roles, replace the `agents` block with `defaults`
and `tools` as shown above. Pi reads this file from `~/.pi/agent` or
`PI_CODING_AGENT_DIR`, never from the project. Run `/reload`, then `/agents`
to inspect the defaults, allowed tools and limits.

Ask Pi to "trace model registration and find its tests in parallel" or
"review these files with GPT 6.1 Terra". Each job gets a fresh in-memory
conversation. The parent supplies paths, diffs or other context in the task.
Only the reports come back. Expand the tool row to read them. Pi counts each
child's usage in `/session`.

Only `task` is required for a single job. The parent can add a display
`label`, extra `instructions`, a `model` and a `thinking` level. For parallel
work, pass up to eight jobs in `tasks` with options on each job. Overrides
last for one job. Otherwise Pi uses the configured defaults. Use `inherit`
to follow the parent session, or set a fixed model as `provider/model-id`.
A model override must use that same provider. Unknown models fail the job.

All jobs share the configured tool list. Calls cannot select tools. The local
tools can read files accessible to your user, including outside the checkout.
Web tools are available only when Firecrawl is active. Children have no shell,
write tools, MCP servers or further delegation. They use the current checkout
without creating worktrees or session files.

Concurrent calls share the same slots. Timeouts start when a job leaves the
queue. The parent can cancel queued and active work. Each report is limited
to `maxReportChars`, and the combined output to 50 KiB or 2,000 lines.

### Installation

Without Nix, install the package with Pi:

```sh
pi install git:github.com/zekurio/agent-stuff
```

This also loads the skills from the package. If you already link them into
`~/.agents/skills`, filter them out with `"skills": []` in the package entry of
`~/.pi/agent/settings.json`.

To work on the extensions:

```sh
npm install
npm run check   # type-check against Pi's types
npm test        # run offline extension tests
```

## Windows

Run in PowerShell:

```powershell
irm https://raw.githubusercontent.com/zekurio/agent-stuff/main/scripts/install-windows.ps1 | iex
```

This downloads the repository ZIP into `%LOCALAPPDATA%\agent-stuff` and links
its skills into `%USERPROFILE%\.agents\skills` using directory junctions.
No Git installation or administrator rights are needed. Rerun to download
updates and link new skills; files removed upstream are not automatically pruned.
Conflicting entries in your skills directory are preserved and stop the script.
For a custom skills directory, save the script and run it with `-Destination <path>`.

## Nix and Home Manager

The flake packages the skills and provides a Home Manager module.

Add the flake to your inputs and import the module:

```nix
{
  inputs = {
    nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";
    home-manager = {
      url = "github:nix-community/home-manager";
      inputs.nixpkgs.follows = "nixpkgs";
    };

    agent-stuff = {
      url = "github:zekurio/agent-stuff";
      inputs.nixpkgs.follows = "nixpkgs";
    };
  };

  outputs = inputs: {
    homeConfigurations.alice =
      inputs.home-manager.lib.homeManagerConfiguration {
        pkgs = inputs.nixpkgs.legacyPackages.x86_64-linux;
        modules = [
          inputs.agent-stuff.homeManagerModules.default
          ./home.nix
        ];
      };
  };
}
```

Enable it in your Home Manager configuration:

```nix
{
  programs.agent-stuff.enable = true;
}
```

The module links each skill at `~/.agents/skills` and `~/.gemini/config/skills`.
To also link the Pi extensions into `~/.pi/agent/extensions/<name>` (auto-discovered
by Pi with `/reload` support and no `settings.json` edits), enable:

```nix
{
  programs.agent-stuff.pi.enable = true;
}
```

The flake also exports `packages.<system>.default`,
`packages.<system>.agent-stuff`, and an overlay that adds `pkgs.agent-stuff`.

## License

[MIT](LICENSE)
