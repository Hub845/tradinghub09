import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { authRequest, AuthApiError, clearCsrfToken, loadCsrfToken } from './auth-api';

export type MembershipRole = 'ADMIN' | 'MEMBER' | 'PENDING' | 'SUSPENDED' | 'REJECTED';
export type AuthStatus = 'loading' | 'authenticated' | 'unauthenticated' | 'unavailable';

export interface AuthUser {
    id: string;
    fullName: string;
    email: string;
    role: MembershipRole;
    emailVerified: boolean;
    createdAt: string;
    lastLoginAt: string | null;
}

interface AuthContextValue {
    status: AuthStatus;
    user: AuthUser | null;
    sessionExpiresAt: number | null;
    error: string | null;
    refresh: () => Promise<AuthUser | null>;
    signIn: (email: string, password: string) => Promise<AuthUser>;
    signOut: () => Promise<void>;
    updateUser: (user: AuthUser) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const PrivateAuthProvider = ({ children }: { children: React.ReactNode }) => {
    const [status, setStatus] = useState<AuthStatus>('loading');
    const [user, setUser] = useState<AuthUser | null>(null);
    const [sessionExpiresAt, setSessionExpiresAt] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        try {
            const result = await authRequest<{ user: AuthUser | null; expiresAt: string | null }>('/api/auth/me');
            if (!result.user) {
                setUser(null);
                setSessionExpiresAt(null);
                setStatus('unauthenticated');
                setError(null);
                return null;
            }
            setUser(result.user);
            setSessionExpiresAt(result.expiresAt ? Date.parse(result.expiresAt) : null);
            setStatus('authenticated');
            setError(null);
            return result.user;
        } catch (requestError) {
            if (requestError instanceof AuthApiError && requestError.status === 401) {
                setUser(null);
                setSessionExpiresAt(null);
                setStatus('unauthenticated');
                setError(null);
                return null;
            }
            setUser(null);
            setSessionExpiresAt(null);
            setStatus('unavailable');
            setError(requestError instanceof Error ? requestError.message : 'Authentication service is unavailable.');
            return null;
        }
    }, []);

    useEffect(() => {
        let current = true;
        const initialize = async () => {
            try {
                await loadCsrfToken();
                const result = await authRequest<{ user: AuthUser | null; expiresAt: string | null }>('/api/auth/me');
                if (!current) return;
                if (!result.user) {
                    setUser(null);
                    setSessionExpiresAt(null);
                    setStatus('unauthenticated');
                    setError(null);
                    return;
                }
                setUser(result.user);
                setSessionExpiresAt(result.expiresAt ? Date.parse(result.expiresAt) : null);
                setStatus('authenticated');
                setError(null);
            } catch (requestError) {
                if (!current) return;
                if (requestError instanceof AuthApiError && requestError.status === 401) {
                    setUser(null);
                    setSessionExpiresAt(null);
                    setStatus('unauthenticated');
                    setError(null);
                    return;
                }
                setUser(null);
                setSessionExpiresAt(null);
                setStatus('unavailable');
                setError(requestError instanceof Error ? requestError.message : 'Authentication service is unavailable.');
            }
        };
        void initialize();
        return () => {
            current = false;
        };
    }, []);

    const signIn = useCallback(async (email: string, password: string) => {
        const result = await authRequest<{ user: AuthUser; expiresAt: string }>('/api/auth/login', {
            method: 'POST',
            body: { email, password },
        });
        await loadCsrfToken();
        setUser(result.user);
        setSessionExpiresAt(Date.parse(result.expiresAt));
        setStatus('authenticated');
        setError(null);
        return result.user;
    }, []);

    const signOut = useCallback(async () => {
        try {
            await authRequest('/api/auth/logout', { method: 'POST' });
        } catch (requestError) {
            if (!(requestError instanceof AuthApiError) || requestError.status !== 401) throw requestError;
        }
        clearCsrfToken();
        setUser(null);
        setSessionExpiresAt(null);
        setStatus('unauthenticated');
    }, []);

    useEffect(() => {
        if (status !== 'authenticated' || !user || sessionExpiresAt === null) return;
        let lastActivityAt = Date.now();
        let active = true;
        const onActivity = () => {
            lastActivityAt = Date.now();
        };
        const expire = () => {
            if (!active) return;
            clearCsrfToken();
            setUser(null);
            setSessionExpiresAt(null);
            setStatus('unauthenticated');
        };
        const expirationTimer = window.setTimeout(expire, Math.max(0, sessionExpiresAt - Date.now()));
        const activityTimer = window.setInterval(() => {
            if (Date.now() - lastActivityAt >= 30 * 60 * 1000) {
                expire();
                return;
            }
            if (document.visibilityState === 'visible') void refresh();
        }, 60 * 1000);
        window.addEventListener('pointerdown', onActivity);
        window.addEventListener('keydown', onActivity);
        window.addEventListener('touchstart', onActivity);
        return () => {
            active = false;
            window.clearTimeout(expirationTimer);
            window.clearInterval(activityTimer);
            window.removeEventListener('pointerdown', onActivity);
            window.removeEventListener('keydown', onActivity);
            window.removeEventListener('touchstart', onActivity);
        };
    }, [status, user?.id, sessionExpiresAt, refresh]);

    const value = useMemo(
        () => ({ status, user, sessionExpiresAt, error, refresh, signIn, signOut, updateUser: setUser }),
        [status, user, sessionExpiresAt, error, refresh, signIn, signOut]
    );

    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export const usePrivateAuth = () => {
    const value = useContext(AuthContext);
    if (!value) throw new Error('usePrivateAuth must be used within PrivateAuthProvider.');
    return value;
};
