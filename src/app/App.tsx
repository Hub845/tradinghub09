import { lazy, Suspense, useEffect, useRef } from 'react';
import React from 'react';
import {
    createBrowserRouter,
    createRoutesFromElements,
    Navigate,
    Outlet,
    Route,
    RouterProvider,
    useLocation,
} from 'react-router';
import { cleanupUrl, handleOAuthCallback } from '@/external/deriv-core';
import ChunkLoader from '@/components/loader/chunk-loader';
import LocalStorageSyncWrapper from '@/components/localStorage-sync-wrapper';
import RoutePromptDialog from '@/components/route-prompt-dialog';
import { useAccountSwitching } from '@/hooks/useAccountSwitching';
import { useLanguageFromURL } from '@/hooks/useLanguageFromURL';
import { StoreProvider } from '@/hooks/useStore';
import { isPreviewMode, PREVIEW_BASE_PATH } from '@/utils/is-preview-mode';
import { localize, TranslationProvider } from '@deriv-com/translations';
import { AdminDashboard } from '@/auth/AdminDashboard';
import {
    AccessDeniedPage,
    AccountSettingsPage,
    AuthUnavailablePage,
    EmailVerificationPage,
    ForgotPasswordPage,
    LoginPage,
    PendingApprovalPage,
    RegistrationPage,
    ResendVerificationPage,
    ResetPasswordPage,
    SetupPage,
} from '@/auth/AuthPages';
import { PrivateAuthProvider, usePrivateAuth } from '@/auth/PrivateAuthProvider';
import CoreStoreProvider from './CoreStoreProvider';
import i18nInstance from './i18n';
import './app-root.scss';

const Layout = lazy(() => import('../components/layout'));
const AppRoot = lazy(() => import('./app-root'));
const MarketIntelligence = lazy(() => import('../pages/market-intelligence'));

const LanguageHandler = ({ children }: { children: React.ReactNode }) => {
    useLanguageFromURL();
    return <>{children}</>;
};

const AuthLoading = () => (
    <main className='private-auth'>
        <section className='private-auth__panel'><p className='private-auth__eyebrow'>SECURE SESSION</p><h1>Checking membership…</h1></section>
    </main>
);

const PublicAuthRoutes = () => {
    const { status, user, error } = usePrivateAuth();
    if (status === 'loading') return <AuthLoading />;
    if (status === 'unavailable') return <AuthUnavailablePage message={error || undefined} />;
    if (user) {
        if (user.role === 'PENDING') return <Navigate to='/pending' replace />;
        if (user.role === 'ADMIN') return <Navigate to='/admin' replace />;
        if (user.role === 'MEMBER') return <Navigate to='/' replace />;
        return <Navigate to='/access-denied' replace />;
    }
    return <Outlet />;
};

const PrivateAuthRoutes = () => {
    const { status, user, error } = usePrivateAuth();
    const location = useLocation();
    if (status === 'loading') return <AuthLoading />;
    if (status === 'unavailable') return <AuthUnavailablePage message={error || undefined} />;
    if (!user) return <Navigate to='/login' replace state={{ from: location }} />;
    if (user.role === 'SUSPENDED' || user.role === 'REJECTED') {
        return <Navigate to='/access-denied' replace />;
    }
    if (user.role === 'PENDING' && !['/pending', '/account'].includes(location.pathname)) {
        return <Navigate to='/pending' replace />;
    }
    if (user.role === 'MEMBER' && location.pathname === '/pending') {
        return <Navigate to='/' replace />;
    }
    if (user.role === 'ADMIN' && location.pathname === '/pending') {
        return <Navigate to='/admin' replace />;
    }
    return <Outlet />;
};

const AdminOnly = () => {
    const { user } = usePrivateAuth();
    return user?.role === 'ADMIN' ? <AdminDashboard /> : <Navigate to='/access-denied' replace />;
};

const ProtectedAppShell = () => {
    const { user } = usePrivateAuth();
    const oauthHandled = useRef(false);
    useAccountSwitching();

    useEffect(() => {
        if (!user || !['ADMIN', 'MEMBER'].includes(user.role) || oauthHandled.current) return;
        const urlParams = new URLSearchParams(window.location.search);
        if (!urlParams.has('code')) return;
        oauthHandled.current = true;

        const handleCallback = async () => {
            try {
                const authInfo = await handleOAuthCallback(window.location.href, {
                    clientId: process.env.NEXT_PUBLIC_DERIV_APP_ID || '',
                    redirectUri: window.location.origin,
                    scopes: 'trade',
                });
                const { DerivWSAccountsService } = await import('@/services/derivws-accounts.service');
                const accounts = await DerivWSAccountsService.fetchAccountsList(authInfo.access_token);
                if (accounts && accounts.length > 0) {
                    DerivWSAccountsService.storeAccounts(accounts);
                    const firstAccount = accounts[0];
                    localStorage.setItem('active_loginid', firstAccount.account_id);
                    const isDemo = firstAccount.account_id.startsWith('VRT') || firstAccount.account_id.startsWith('VRTC');
                    localStorage.setItem('account_type', isDemo ? 'demo' : 'real');
                    const { api_base } = await import('@/external/bot-skeleton');
                    await api_base.init(true);
                }
            } catch (error) {
                console.error('Deriv OAuth callback failed.');
            } finally {
                cleanupUrl(window.location.origin);
            }
        };
        void handleCallback();
    }, [user?.id, user?.role]);

    return (
        <Suspense fallback={<ChunkLoader message={localize('Please wait while we connect to the server...')} />}>
            <TranslationProvider defaultLang='EN' i18nInstance={i18nInstance}>
                <LanguageHandler>
                    <StoreProvider>
                        <LocalStorageSyncWrapper>
                            <RoutePromptDialog />
                            <CoreStoreProvider>
                                <Layout />
                            </CoreStoreProvider>
                        </LocalStorageSyncWrapper>
                    </StoreProvider>
                </LanguageHandler>
            </TranslationProvider>
        </Suspense>
    );
};

const routerBasename = isPreviewMode() ? PREVIEW_BASE_PATH : undefined;

const router = createBrowserRouter(
    createRoutesFromElements(
        <>
            <Route element={<PublicAuthRoutes />}>
                <Route path='/login' element={<LoginPage />} />
                <Route path='/register' element={<RegistrationPage />} />
                <Route path='/resend-verification' element={<ResendVerificationPage />} />
                <Route path='/verify-email' element={<EmailVerificationPage />} />
                <Route path='/forgot-password' element={<ForgotPasswordPage />} />
                <Route path='/reset-password' element={<ResetPasswordPage />} />
                <Route path='/access-denied' element={<AccessDeniedPage />} />
                <Route path='/setup' element={<SetupPage />} />
            </Route>
            <Route element={<PrivateAuthRoutes />}>
                <Route path='/admin' element={<AdminOnly />} />
                <Route path='/account' element={<AccountSettingsPage />} />
                <Route path='/pending' element={<PendingApprovalPage />} />
                <Route path='/' element={<ProtectedAppShell />}>
                    <Route index element={<AppRoot />} />
                    <Route path='analysis' element={<MarketIntelligence />} />
                    <Route path='preview' element={<AppRoot />} />
                </Route>
                <Route path='*' element={<Navigate to='/' replace />} />
            </Route>
        </>
    ),
    { basename: routerBasename }
);

function App() {
    return (
        <PrivateAuthProvider>
            <RouterProvider router={router} />
        </PrivateAuthProvider>
    );
}

export default App;
