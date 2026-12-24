const POST_LOGIN_KEY = 'mockninja-post-login';

export function isSafeInternalPath(path: string): boolean {
  return path.startsWith('/') && !path.startsWith('//');
}

export function rememberPostLoginPath(path: string) {
  if (!isSafeInternalPath(path) || path === '/' || path.startsWith('/login')) return;
  try {
    sessionStorage.setItem(POST_LOGIN_KEY, path);
  } catch {
    // Private mode can block sessionStorage; login still works without a return path.
  }
}

export function takePostLoginPath(): string {
  try {
    const stored = sessionStorage.getItem(POST_LOGIN_KEY) || '';
    sessionStorage.removeItem(POST_LOGIN_KEY);
    return isSafeInternalPath(stored) ? stored : '';
  } catch {
    return '';
  }
}
