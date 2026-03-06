import { listWorkspaces, createWorkspace, deleteWorkspace } from "./workspace.ts";
import type { WorkspaceEntry } from "./config.ts";

interface DisplayEntry {
  name: string;
  repo: string;
  repoName: string;
  path: string;
  isDefault: boolean;
}

function buildDisplayList(workspaces: WorkspaceEntry[]): DisplayEntry[] {
  const byRepo = new Map<string, WorkspaceEntry[]>();
  for (const ws of workspaces) {
    const list = byRepo.get(ws.repo) || [];
    list.push(ws);
    byRepo.set(ws.repo, list);
  }

  const entries: DisplayEntry[] = [];
  for (const [repo, wsList] of byRepo) {
    const repoName = repo.split("/").pop() || repo;
    entries.push({
      name: "default",
      repo,
      repoName,
      path: repo,
      isDefault: true,
    });
    for (const ws of wsList) {
      entries.push({
        name: ws.name,
        repo: ws.repo,
        repoName,
        path: ws.path,
        isDefault: false,
      });
    }
  }
  return entries;
}

const ESC = "\x1b";
const CSI = `${ESC}[`;
const CLEAR_SCREEN = `${CSI}2J${CSI}H`;
const HIDE_CURSOR = `${CSI}?25l`;
const SHOW_CURSOR = `${CSI}?25h`;
const BOLD = `${CSI}1m`;
const DIM = `${CSI}2m`;
const CYAN = `${CSI}36m`;
const GREEN = `${CSI}32m`;
const RED = `${CSI}31m`;
const YELLOW = `${CSI}33m`;
const RESET = `${CSI}0m`;
const REVERSE = `${CSI}7m`;

function write(s: string) {
  process.stderr.write(s);
}

async function readKey(): Promise<string> {
  return new Promise((resolve) => {
    process.stdin.setRawMode(true);
    process.stdin.resume();
    process.stdin.once("data", (data) => {
      process.stdin.setRawMode(false);
      process.stdin.pause();
      resolve(data.toString());
    });
  });
}

async function readLine(prompt: string): Promise<string> {
  write(prompt);
  return new Promise((resolve) => {
    process.stdin.setRawMode(false);
    process.stdin.resume();
    process.stdin.once("data", (data) => {
      process.stdin.pause();
      resolve(data.toString().trim());
    });
  });
}

function render(entries: DisplayEntry[], selected: number, status?: string) {
  write(CLEAR_SCREEN);
  write(`${BOLD}${CYAN}  jjj${RESET} ${DIM}— jj workspace manager${RESET}\n\n`);

  if (entries.length === 0) {
    write(`  ${DIM}No workspaces yet. Press ${RESET}c${DIM} to create one.${RESET}\n`);
  } else {
    let lastRepo = "";
    for (let i = 0; i < entries.length; i++) {
      const entry = entries[i]!;
      if (entry.repo !== lastRepo) {
        if (lastRepo) write(`\n`);
        write(`  ${BOLD}${entry.repoName}${RESET}\n`);
        lastRepo = entry.repo;
      }
      const label = entry.isDefault ? `${DIM}default${RESET}` : entry.name;
      if (i === selected) {
        write(`  ${REVERSE}${GREEN} > ${RESET} ${BOLD}${label}${RESET}\n`);
        write(`    ${DIM}${entry.path}${RESET}\n`);
      } else {
        write(`    ${label}\n`);
      }
    }
  }

  write(`\n`);
  if (status) {
    write(`  ${status}\n\n`);
  }
  const sel = entries[selected];
  const canDelete = sel && !sel.isDefault;
  const deleteHint = canDelete ? "d delete" : `${DIM}d delete${RESET}`;
  write(`${DIM}  j/k navigate • enter jump • c create • ${deleteHint}${DIM} • q quit${RESET}\n`);
}

export async function runTui() {
  write(HIDE_CURSOR);

  try {
    let workspaces = await listWorkspaces();
    let entries = buildDisplayList(workspaces);
    let selected = 0;
    let status: string | undefined;

    async function refresh() {
      workspaces = await listWorkspaces();
      entries = buildDisplayList(workspaces);
    }

    render(entries, selected, status);

    while (true) {
      const key = await readKey();
      status = undefined;

      if (key === `${ESC}[A` || key === "k") {
        if (entries.length > 0) {
          selected = (selected - 1 + entries.length) % entries.length;
        }
      } else if (key === `${ESC}[B` || key === "j") {
        if (entries.length > 0) {
          selected = (selected + 1) % entries.length;
        }
      } else if (key === "\r" || key === "\n") {
        if (entries.length > 0) {
          const entry = entries[selected]!;
          write(SHOW_CURSOR);
          write(CLEAR_SCREEN);
          console.log(entry.path);
          process.exit(0);
        }
      } else if (key === "c") {
        write(CLEAR_SCREEN);
        write(`${BOLD}${CYAN}  Create workspace${RESET}\n\n`);
        write(SHOW_CURSOR);
        const name = await readLine(`  ${BOLD}Name:${RESET} `);
        if (name) {
          try {
            const ws = await createWorkspace(name);
            // Immediately jump to the new workspace
            write(CLEAR_SCREEN);
            console.log(ws.path);
            process.exit(0);
          } catch (e: any) {
            status = `${RED}Error: ${e.message}${RESET}`;
          }
        }
        write(HIDE_CURSOR);
      } else if (key === "d") {
        if (entries.length > 0) {
          const entry = entries[selected]!;
          if (entry.isDefault) {
            status = `${YELLOW}Cannot delete the default workspace${RESET}`;
          } else {
            write(CLEAR_SCREEN);
            write(`  ${YELLOW}Delete "${entry.name}"? (y/n)${RESET} `);
            const confirm = await readKey();
            if (confirm === "y" || confirm === "Y") {
              try {
                await deleteWorkspace(entry.name, { repo: entry.repo });
                status = `${GREEN}Deleted "${entry.name}"${RESET}`;
                await refresh();
                if (selected >= entries.length) selected = Math.max(0, entries.length - 1);
              } catch (e: any) {
                status = `${RED}Error: ${e.message}${RESET}`;
              }
            }
          }
        }
      } else if (key === "q" || key === "\x03") {
        break;
      }

      render(entries, selected, status);
    }
  } finally {
    write(SHOW_CURSOR);
    write(CLEAR_SCREEN);
  }
}
