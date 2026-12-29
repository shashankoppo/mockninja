const WORKFLOW_KEY = 'mockninja-admin-active-workflow';
const STEP_KEY = 'mockninja-admin-active-workflow-step';
const GUIDE_KEY = 'mockninja-admin-guide-open';

export function readActiveWorkflow(): string | null {
  try { return sessionStorage.getItem(WORKFLOW_KEY); } catch { return null; }
}

export function readActiveWorkflowStep(): number | null {
  try {
    const value = sessionStorage.getItem(STEP_KEY);
    return value == null ? null : Number(value);
  } catch { return null; }
}

export function setActiveWorkflow(id: string | null, step?: number) {
  try {
    if (id) sessionStorage.setItem(WORKFLOW_KEY, id);
    else sessionStorage.removeItem(WORKFLOW_KEY);
    if (id && step !== undefined) sessionStorage.setItem(STEP_KEY, String(step));
    else sessionStorage.removeItem(STEP_KEY);
  } catch { /* storage can be blocked */ }
}

export function readGuideOpen(): boolean {
  try { return localStorage.getItem(GUIDE_KEY) === '1'; } catch { return false; }
}

export function writeGuideOpen(open: boolean) {
  try { localStorage.setItem(GUIDE_KEY, open ? '1' : '0'); } catch { /* storage can be blocked */ }
}
