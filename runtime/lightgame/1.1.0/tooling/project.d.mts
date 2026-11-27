export interface ProjectManifest { version: string; root: string; projectRoot: string; cli: string }
export function projectPath(root: string, path: string): string;
export function readProjectManifest(root: string): Promise<ProjectManifest>;
export function verifyRuntime(root: string): Promise<{ manifest: ProjectManifest; release: { version: string; files: Record<string, string> } }>;
