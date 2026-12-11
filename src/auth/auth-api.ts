export class AuthApiError extends Error {
    status: number;

    constructor(message: string, status: number) {
        super(message);
        this.name = 'AuthApiError';
        this.status = status;
    }
}

let csrfToken = '';

export const clearCsrfToken = () => {
    csrfToken = '';
};

const readJson = async (response: Response): Promise<unknown> => {
    if (response.status === 204) return null;
    try {
        return await response.json();
    } catch {
        return {};
    }
};

export const loadCsrfToken = async () => {
    const response = await fetch('/api/auth/csrf', { credentials: 'same-origin', cache: 'no-store' });
    const body = await readJson(response);
    const payload = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    if (!response.ok || typeof payload.csrfToken !== 'string') {
        throw new AuthApiError(
            typeof payload.error === 'string' ? payload.error : 'Authentication service is unavailable.',
            response.status
        );
    }
    csrfToken = payload.csrfToken;
    return csrfToken;
};

export const authRequest = async <T = unknown>(
    path: string,
    options: {
        method?: string;
        body?: unknown;
        headers?: Record<string, string>;
    } = {}
): Promise<T> => {
    const method = options.method || 'GET';
    const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
    if (mutating && !csrfToken) await loadCsrfToken();
    const response = await fetch(path, {
        method,
        credentials: 'same-origin',
        cache: 'no-store',
        headers: {
            ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
            ...(mutating ? { 'X-CSRF-Token': csrfToken } : {}),
            ...options.headers,
        },
        ...(options.body === undefined ? {} : { body: JSON.stringify(options.body) }),
    });
    const body = await readJson(response);
    const payload = body && typeof body === 'object' ? body as Record<string, unknown> : {};
    if (!response.ok) {
        if (response.status === 403 && String(payload.error || '').includes('CSRF')) {
            csrfToken = '';
        }
        throw new AuthApiError(
            typeof payload.error === 'string' ? payload.error : 'The request could not be completed.',
            response.status
        );
    }
    return body as T;
};
