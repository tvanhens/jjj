import { homedir } from "node:os";
import { join } from "node:path";

export const JJJ_HOME = join(homedir(), ".jjj");
export const WORKSPACES_DIR = join(JJJ_HOME, "workspaces");
export const STATE_FILE = join(JJJ_HOME, "state.json");

export interface WorkspaceEntry {
  name: string;
  repo: string;
  repoSlug: string;
  path: string;
  createdAt: string;
}

export interface State {
  workspaces: WorkspaceEntry[];
}

export async function ensureDirs() {
  const { mkdirSync, existsSync } = await import("node:fs");
  if (!existsSync(JJJ_HOME)) mkdirSync(JJJ_HOME, { recursive: true });
  if (!existsSync(WORKSPACES_DIR)) mkdirSync(WORKSPACES_DIR, { recursive: true });
}

export async function loadState(): Promise<State> {
  await ensureDirs();
  const file = Bun.file(STATE_FILE);
  if (await file.exists()) {
    return file.json();
  }
  return { workspaces: [] };
}

export async function saveState(state: State) {
  await ensureDirs();
  await Bun.write(STATE_FILE, JSON.stringify(state, null, 2) + "\n");
}
