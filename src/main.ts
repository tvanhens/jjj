#!/usr/bin/env bun

import { createWorkspace, listWorkspaces, deleteWorkspace, getWorkspacePath, syncGitHead } from "./workspace.ts";
import { runTui } from "./tui.ts";

const HELP = `\
jjj - jj workspace manager

Manage jj workspaces in a centralized location (~/.jjj/workspaces/).
Provides both an interactive TUI and programmatic CLI access.

USAGE:
  jjj                          Interactive TUI mode
  jjj <command> [options]       Programmatic CLI mode

COMMANDS:
  create <name>                 Create a new workspace
    --repo <path>                 Repository path (default: current jj repo)
    --revision, -r <rev>          Parent revision(s) for the workspace

  list                          List all tracked workspaces
    --repo <path>                 Filter by repository path
    --json                        Output as JSON (for programmatic use)

  delete <name>                 Delete a workspace (forgets in jj + removes files)
    --repo <path>                 Repository path (if name is ambiguous)

  jump <name>                   Print workspace path (use with cd)
    --repo <path>                 Repository path (if name is ambiguous)

  sync                          Sync git HEAD to current jj revision
                                (runs automatically via shell integration)

  help, --help, -h              Show this help message

  init <shell>                  Output shell integration script
                                Supported: zsh, bash

SHELL INTEGRATION:
  Add to ~/.zshrc:    eval "$(jjj init zsh)"
  Add to ~/.bashrc:   eval "$(jjj init bash)"

EXAMPLES:
  jjj                           # Open interactive TUI
  jjj create feature-auth       # Create workspace in current repo
  jjj create bugfix --repo ~/projects/myapp -r main
  jjj list                      # List all workspaces
  jjj list --json               # JSON output for scripting/LLMs
  jjj delete feature-auth       # Delete a workspace
  jjj jump feature-auth         # Print path to workspace
  cd $(jjj jump feature-auth)   # Jump to workspace
`;

const SHELL_INIT = `\
jjj() {
  if [ $# -eq 0 ] || [ "$1" = "jump" ] || [ "$1" = "cd" ] || [ "$1" = "create" ]; then
    local out
    out=$(command jjj "$@")
    if [ $? -eq 0 ] && [ -d "$out" ]; then
      (cd "$out" && exec "$SHELL")
    fi
  else
    command jjj "$@"
  fi
}

# Auto-sync git HEAD after jj commands in jjj workspaces
jj() {
  command jj "$@"
  local ret=$?
  setopt local_options no_monitor
  command jjj sync 2>/dev/null & disown
  return $ret
}
`;

function parseArgs(args: string[]) {
  const command = args[0];
  const positional: string[] = [];
  const flags: Record<string, string | boolean> = {};

  for (let i = 1; i < args.length; i++) {
    const arg = args[i]!;
    if (arg === "--repo") {
      flags.repo = args[++i] || "";
    } else if (arg === "--revision" || arg === "-r") {
      flags.revision = args[++i] || "";
    } else if (arg === "--json") {
      flags.json = true;
    } else if (arg === "--help" || arg === "-h") {
      flags.help = true;
    } else if (arg.startsWith("-")) {
      console.error(`Unknown flag: ${arg}`);
      process.exit(1);
    } else {
      positional.push(arg);
    }
  }

  return { command, positional, flags };
}

async function main() {
  const args = process.argv.slice(2);

  // No args = TUI mode
  if (args.length === 0) {
    if (!process.stdin.isTTY) {
      console.error("Interactive mode requires a TTY. Use subcommands for programmatic access.");
      console.error("Run 'jjj help' for usage information.");
      process.exit(1);
    }
    await runTui();
    return;
  }

  const { command, positional, flags } = parseArgs(args);

  if (command === "help" || flags.help) {
    console.log(HELP);
    return;
  }

  if (command === "init") {
    const shell = positional[0];
    if (shell !== "zsh" && shell !== "bash") {
      console.error("Usage: jjj init <zsh|bash>");
      process.exit(1);
    }
    console.log(SHELL_INIT);
    return;
  }

  if (command === "sync") {
    await syncGitHead();
    return;
  }

  if (command === "create") {
    const name = positional[0];
    if (!name) {
      console.error("Error: workspace name is required");
      console.error("Usage: jjj create <name> [--repo <path>] [-r <revision>]");
      process.exit(1);
    }
    try {
      const ws = await createWorkspace(name, {
        repo: flags.repo as string | undefined,
        revision: flags.revision as string | undefined,
      });
      await syncGitHead(ws.path);
      if (flags.json) {
        console.log(JSON.stringify(ws, null, 2));
      } else {
        // Output just the path so the shell wrapper can cd into it
        console.log(ws.path);
      }
    } catch (e: any) {
      console.error(`Error: ${e.message}`);
      process.exit(1);
    }
    return;
  }

  if (command === "list" || command === "ls") {
    try {
      const workspaces = await listWorkspaces({
        repo: flags.repo as string | undefined,
      });
      if (flags.json) {
        console.log(JSON.stringify(workspaces, null, 2));
      } else if (workspaces.length === 0) {
        console.log("No workspaces found.");
      } else {
        for (const ws of workspaces) {
          const repoName = ws.repo.split("/").pop() || ws.repo;
          console.log(`${ws.name}  (${repoName})  ${ws.path}`);
        }
      }
    } catch (e: any) {
      console.error(`Error: ${e.message}`);
      process.exit(1);
    }
    return;
  }

  if (command === "delete" || command === "rm") {
    const name = positional[0];
    if (!name) {
      console.error("Error: workspace name is required");
      console.error("Usage: jjj delete <name> [--repo <path>]");
      process.exit(1);
    }
    try {
      await deleteWorkspace(name, {
        repo: flags.repo as string | undefined,
      });
      console.log(`Deleted workspace "${name}"`);
    } catch (e: any) {
      console.error(`Error: ${e.message}`);
      process.exit(1);
    }
    return;
  }

  if (command === "jump" || command === "cd") {
    const name = positional[0];
    if (!name) {
      console.error("Error: workspace name is required");
      console.error("Usage: jjj jump <name> [--repo <path>]");
      process.exit(1);
    }
    try {
      const path = await getWorkspacePath(name, {
        repo: flags.repo as string | undefined,
      });
      console.log(path);
    } catch (e: any) {
      console.error(`Error: ${e.message}`);
      process.exit(1);
    }
    return;
  }

  console.error(`Unknown command: ${command}`);
  console.error("Run 'jjj help' for usage information.");
  process.exit(1);
}

main();
