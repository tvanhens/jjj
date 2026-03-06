import { join, resolve, relative } from "node:path";
import { existsSync, mkdirSync, rmSync, writeFileSync, readFileSync, statSync } from "node:fs";
import {
  WORKSPACES_DIR,
  loadState,
  saveState,
  type WorkspaceEntry,
  type State,
} from "./config.ts";

/**
 * Find the git directory for a jj repo. Supports colocated repos (.git at
 * repo root) and non-colocated repos (git backend inside .jj/repo/store/git).
 */
function findGitDir(repo: string): string | null {
  const colocated = join(repo, ".git");
  if (existsSync(colocated)) {
    // Could be a directory (normal) or a file (if the main repo is itself a worktree)
    const stat = statSync(colocated);
    if (stat.isDirectory()) return colocated;
    // If it's a file, read the gitdir path from it
    const content = readFileSync(colocated, "utf-8").trim();
    const match = content.match(/^gitdir:\s*(.+)$/);
    if (match) return resolve(repo, match[1]!);
  }
  const internal = join(repo, ".jj", "repo", "store", "git");
  if (existsSync(internal)) return internal;
  return null;
}

function repoSlug(repoPath: string): string {
  return repoPath.replace(/\//g, "--").replace(/^--/, "");
}

async function findRepoRoot(from: string): Promise<string> {
  const dir = resolve(from);
  if (!existsSync(dir)) {
    throw new Error(`Directory does not exist: ${dir}`);
  }
  const result = await Bun.$`jj root --quiet`.cwd(dir).quiet().nothrow();
  if (result.exitCode !== 0) {
    throw new Error(`Not inside a jj repository: ${dir}`);
  }
  return result.text().trim();
}

async function detectCurrentWorkspace(): Promise<{
  workspace: WorkspaceEntry;
  revision: string;
} | null> {
  const cwd = process.cwd();
  const state = await loadState();

  const ws = state.workspaces.find(
    (w) => cwd === w.path || cwd.startsWith(w.path + "/")
  );
  if (!ws) return null;

  const result = await Bun.$`jj log -r @ --no-graph -T change_id`
    .cwd(cwd)
    .quiet()
    .nothrow();
  if (result.exitCode !== 0) return null;

  return { workspace: ws, revision: result.text().trim() };
}

export async function createWorkspace(
  name: string,
  opts: { repo?: string; revision?: string } = {}
): Promise<WorkspaceEntry> {
  let repo: string;
  let revision = opts.revision;

  if (opts.repo) {
    repo = await findRepoRoot(opts.repo);
  } else {
    const current = await detectCurrentWorkspace();
    if (current) {
      repo = current.workspace.repo;
      if (!revision) {
        revision = current.revision;
      }
    } else {
      repo = await findRepoRoot(process.cwd());
    }
  }

  const slug = repoSlug(repo);
  const wsDir = join(WORKSPACES_DIR, slug, name);

  const state = await loadState();
  const existing = state.workspaces.find(
    (w) => w.name === name && w.repo === repo
  );
  if (existing) {
    throw new Error(`Workspace "${name}" already exists for repo ${repo}`);
  }

  mkdirSync(join(WORKSPACES_DIR, slug), { recursive: true });

  const revArgs = revision ? ["-r", revision] : [];
  const result = await Bun.$`jj workspace add --name ${name} ${revArgs} ${wsDir}`.cwd(repo).quiet().nothrow();
  if (result.exitCode !== 0) {
    throw new Error(
      `Failed to create workspace: ${result.stderr.toString().trim()}`
    );
  }

  // Register as a git worktree so git tooling (VSCode, etc.) works
  const gitDir = findGitDir(repo);
  if (gitDir) {
    const worktreeDir = join(gitDir, "worktrees", name);
    mkdirSync(worktreeDir, { recursive: true });

    // Get the git commit ID for @- (parent of working copy) so diffs
    // in git-based tools show the current revision's changes
    const headResult = await Bun.$`jj log -r @- --no-graph -T commit_id`
      .cwd(wsDir)
      .quiet()
      .nothrow();
    const commitId = headResult.exitCode === 0 ? headResult.text().trim() : "";

    if (commitId) {
      writeFileSync(join(worktreeDir, "HEAD"), commitId + "\n");
    } else {
      // Fallback for root commits: use the main repo's HEAD
      const mainHead = readFileSync(join(gitDir, "HEAD"), "utf-8").trim();
      writeFileSync(join(worktreeDir, "HEAD"), mainHead + "\n");
    }

    // commondir points back to the main git dir
    const commondirPath = relative(worktreeDir, gitDir);
    writeFileSync(join(worktreeDir, "commondir"), commondirPath + "\n");

    // gitdir points to the workspace's .git file (for gc purposes)
    writeFileSync(join(worktreeDir, "gitdir"), join(wsDir, ".git") + "\n");

    // The workspace gets a .git file pointing to the worktree dir
    writeFileSync(join(wsDir, ".git"), `gitdir: ${worktreeDir}\n`);

    // Populate the git index so diffs are computed correctly
    if (commitId) {
      await Bun.$`git read-tree HEAD`.cwd(wsDir).quiet().nothrow();
    }
  }

  const entry: WorkspaceEntry = {
    name,
    repo,
    repoSlug: slug,
    path: wsDir,
    createdAt: new Date().toISOString(),
  };

  state.workspaces.push(entry);
  await saveState(state);

  return entry;
}

export async function syncGitHead(wsPath?: string): Promise<void> {
  const cwd = wsPath || process.cwd();
  const state = await loadState();

  const ws = state.workspaces.find(
    (w) => cwd === w.path || cwd.startsWith(w.path + "/")
  );
  if (!ws) return;

  const gitDir = findGitDir(ws.repo);
  if (!gitDir) return;

  const worktreeDir = join(gitDir, "worktrees", ws.name);
  if (!existsSync(worktreeDir)) return;

  // Get the git commit ID for @- (parent of working copy) so that
  // git-based tools show the current revision's changes as diffs
  const result = await Bun.$`jj log -r @- --no-graph -T commit_id`
    .cwd(cwd)
    .quiet()
    .nothrow();
  if (result.exitCode !== 0) return;

  const commitId = result.text().trim();
  if (commitId) {
    writeFileSync(join(worktreeDir, "HEAD"), commitId + "\n");
    // Update the index to match HEAD so diffs are accurate
    await Bun.$`git read-tree HEAD`.cwd(cwd).quiet().nothrow();
  }
}

export async function listWorkspaces(opts: {
  repo?: string;
  all?: boolean;
} = {}): Promise<WorkspaceEntry[]> {
  const state = await loadState();
  if (opts.all) {
    return state.workspaces;
  }
  if (opts.repo) {
    const repo = resolve(opts.repo);
    return state.workspaces.filter((w) => w.repo === repo);
  }
  // Auto-detect current repo and filter to it
  // First check if we're inside a known workspace directory
  const cwd = process.cwd();
  const currentWs = state.workspaces.find(
    (w) => cwd === w.path || cwd.startsWith(w.path + "/")
  );
  if (currentWs) {
    return state.workspaces.filter((w) => w.repo === currentWs.repo);
  }
  try {
    const repo = await findRepoRoot(cwd);
    return state.workspaces.filter((w) => w.repo === repo);
  } catch {
    // Not in a jj repo — return nothing
    return [];
  }
}

export async function deleteWorkspace(name: string, opts: { repo?: string } = {}): Promise<void> {
  const state = await loadState();
  const repo = opts.repo ? resolve(opts.repo) : undefined;

  const matches = state.workspaces.filter(
    (w) => w.name === name && (!repo || w.repo === repo)
  );

  if (matches.length === 0) {
    throw new Error(`Workspace "${name}" not found`);
  }
  if (matches.length > 1) {
    throw new Error(
      `Multiple workspaces named "${name}" found. Specify --repo to disambiguate:\n` +
        matches.map((w) => `  ${w.repo}`).join("\n")
    );
  }

  const ws = matches[0]!;

  // Forget the workspace in jj
  const forgetResult = await Bun.$`jj workspace forget ${ws.name}`
    .cwd(ws.repo)
    .quiet()
    .nothrow();
  if (forgetResult.exitCode !== 0) {
    const stderr = forgetResult.stderr.toString().trim();
    // Ignore "not found" errors (already forgotten)
    if (!stderr.includes("not found")) {
      throw new Error(`Failed to forget workspace in jj: ${stderr}`);
    }
  }

  // Clean up the git worktree registration
  const gitDir = findGitDir(ws.repo);
  if (gitDir) {
    const worktreeDir = join(gitDir, "worktrees", ws.name);
    if (existsSync(worktreeDir)) {
      rmSync(worktreeDir, { recursive: true, force: true });
    }
  }

  // Remove the workspace directory
  if (existsSync(ws.path)) rmSync(ws.path, { recursive: true, force: true });

  // Update state
  state.workspaces = state.workspaces.filter(
    (w) => !(w.name === ws.name && w.repo === ws.repo)
  );
  await saveState(state);
}

export async function getWorkspacePath(name: string, opts: { repo?: string } = {}): Promise<string> {
  if (name === "default") {
    const repo = opts.repo
      ? await findRepoRoot(opts.repo)
      : await findRepoRoot(process.cwd());
    return repo;
  }

  const state = await loadState();
  const repo = opts.repo ? resolve(opts.repo) : undefined;

  const matches = state.workspaces.filter(
    (w) => w.name === name && (!repo || w.repo === repo)
  );

  if (matches.length === 0) {
    throw new Error(`Workspace "${name}" not found`);
  }
  if (matches.length > 1) {
    throw new Error(
      `Multiple workspaces named "${name}" found. Specify --repo to disambiguate:\n` +
        matches.map((w) => `  ${w.repo}`).join("\n")
    );
  }

  return matches[0]!.path;
}
