# jjj

A workspace manager for [jj](https://martinvonz.github.io/jj/) that stores workspaces in a centralized location (`~/.jjj/workspaces/`) and registers them as git worktrees so IDE tooling (VS Code, JetBrains, etc.) works out of the box.

## Why?

jj's built-in `jj workspace add` places workspace directories relative to the repo. This works, but has some drawbacks:

- Workspace directories clutter your repo's parent folder
- Git-based IDE features (diffs, blame, go-to-definition) don't work because the workspace isn't registered as a git worktree
- No central place to see all your workspaces across repos

jjj solves all three: workspaces live under `~/.jjj/workspaces/`, each is registered as a proper git worktree, and `jjj list` gives you a single view across repos.

## Install

```bash
bun install -g .
```

### Shell integration

Add to your `~/.zshrc` or `~/.bashrc`:

```bash
eval "$(jjj init zsh)"   # or bash
```

This gives you two things:

1. `jjj create` and `jjj jump` automatically `cd` into the workspace (spawns a subshell)
2. `jj` commands automatically sync git HEAD in jjj workspaces, keeping IDE diffs up to date

## Usage

### Interactive TUI

Run `jjj` with no arguments to open the interactive workspace picker:

```
jjj
```

Navigate with `j`/`k`, press `Enter` to jump into a workspace, `c` to create, `d` to delete.

### CLI commands

```bash
# Create a workspace (from inside any jj repo)
jjj create feature-auth

# Create with a specific parent revision
jjj create bugfix -r main

# Create for a different repo
jjj create experiment --repo ~/projects/myapp

# List workspaces for the current repo
jjj list

# List as JSON (useful for scripts and LLM tools)
jjj list --json

# Jump to a workspace
jjj jump feature-auth

# Delete a workspace (forgets in jj + cleans up files)
jjj delete feature-auth
```

### How it works

When you `jjj create`:

1. Runs `jj workspace add` to create the workspace under `~/.jjj/workspaces/<repo>/<name>`
2. Registers it as a git worktree pointing at the jj revision's parent commit
3. Populates the git index so diffs show correctly in your editor
4. Tracks it in `~/.jjj/state.json`

When you run `jj` commands inside a workspace (with shell integration), jjj automatically syncs the git HEAD to match your current jj revision so IDE diffs stay accurate.

## Requirements

- [Bun](https://bun.sh) runtime
- [jj](https://martinvonz.github.io/jj/) (with a colocated or non-colocated git backend)
