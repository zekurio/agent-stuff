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
| [`image-placeholders`](extensions/image-placeholders) | Shows pasted and dropped images as `[Image #N]` and attaches them to the prompt. |
| [`openai-fast-models`](extensions/openai-fast-models) | Adds Fast variants to `/model` for OpenAI and Codex. |
| [`strata`](extensions/strata) | Discovers loaded models from a local Strata server at startup and on `/model` refresh. |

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

### Image placeholders

Stock Pi saves a `Ctrl+V` image to a temp file and types that path into the
prompt. The model then has to call `read` on the path to see the image.
`image-placeholders` puts `[Image #1]` in the editor instead and attaches the
image to the prompt when you send it, so the model sees it right away.
Dropping an image file into the terminal works the same way, whether the
terminal sends a plain path, a quoted or escaped path, or a `file://` URI.

In terminals with Kitty or iTerm2 graphics, a thumbnail appears above the
prompt when you paste an image. Move the cursor onto a label to preview that
image again. Move away to hide it. In terminals that support file links,
Cmd-click or Ctrl-click a label to open the original file.

Numbers keep counting up for the whole Pi process, so a prompt recalled from
history still attaches its own image. Backspace, Delete, and the arrow keys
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
npm test        # run offline OpenAI model tests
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
