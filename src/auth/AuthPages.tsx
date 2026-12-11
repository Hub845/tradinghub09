import { FormEvent, ReactNode, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { authRequest, AuthApiError, loadCsrfToken } from './auth-api';
import { usePrivateAuth } from './PrivateAuthProvider';
import type { AuthUser } from './PrivateAuthProvider';
import './auth.scss';

const AuthFrame = ({ eyebrow, title, description, children }: {
    eyebrow: string;
    title: string;
    description: string;
    children: ReactNode;
}) => (
    <main className='private-auth'>
        <section className='private-auth__panel'>
            <Link className='private-auth__brand' to='/login' aria-label='Deriv Analysis Tool home'>
                <span className='private-auth__mark'>D</span>
                <span>Deriv Intelligence</span>
            </Link>
            <p className='private-auth__eyebrow'>{eyebrow}</p>
            <h1>{title}</h1>
            <p className='private-auth__description'>{description}</p>
            {children}
        </section>
        <aside className='private-auth__aside'>
            <div className='private-auth__glow' />
            <span className='private-auth__aside-label'>PRIVATE MARKET ACCESS</span>
            <h2>Insight starts with a secure session.</h2>
            <p>Membership protects your analysis workspace, scanner tools, and account settings.</p>
        </aside>
    </main>
);

const FormMessage = ({ message, kind = 'error' }: { message: string; kind?: 'error' | 'success' }) =>
    message ? <p className={`auth-message auth-message--${kind}`} role='status'>{message}</p> : null;

const friendlyError = (error: unknown) =>
    error instanceof AuthApiError || error instanceof Error ? error.message : 'The request could not be completed.';

export const LoginPage = () => {
    const { signIn } = usePrivateAuth();
    const navigate = useNavigate();
    const location = useLocation();
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setBusy(true);
        setMessage('');
        try {
            const user = await signIn(email, password);
            const from = (location.state as { from?: { pathname?: string } } | null)?.from?.pathname;
            const target = user.role === 'PENDING'
                ? '/pending'
                : user.role === 'ADMIN' && !from
                    ? '/admin'
                    : from && from.startsWith('/') && !from.startsWith('//')
                        ? from
                        : '/';
            navigate(target, { replace: true });
        } catch (error) {
            setMessage(friendlyError(error));
        } finally {
            setBusy(false);
        }
    };

    return (
        <AuthFrame eyebrow='MEMBER SIGN IN' title='Welcome back' description='Sign in to continue to your private analysis workspace.'>
            <form className='auth-form' onSubmit={submit}>
                <label>Email address<input type='email' autoComplete='email' required value={email} onChange={event => setEmail(event.target.value)} /></label>
                <label>Password<input type='password' autoComplete='current-password' required value={password} onChange={event => setPassword(event.target.value)} /></label>
                <FormMessage message={message} />
                <button className='auth-button' type='submit' disabled={busy}>{busy ? 'Signing in…' : 'Sign in securely'}</button>
            </form>
            <div className='auth-links'>
                <Link to='/forgot-password'>Forgot password?</Link>
                <Link to='/register'>Create membership</Link>
                <Link to='/resend-verification'>Resend verification email</Link>
            </div>
        </AuthFrame>
    );
};

export const RegistrationPage = () => {
    const [registrationMode, setRegistrationMode] = useState('ADMIN_APPROVAL');
    const [fullName, setFullName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [invitationCode, setInvitationCode] = useState('');
    const [message, setMessage] = useState('');
    const [success, setSuccess] = useState(false);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        authRequest<{ registrationMode: string }>('/api/auth/config')
            .then(result => setRegistrationMode(result.registrationMode))
            .catch(error => setMessage(friendlyError(error)));
    }, []);

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setBusy(true);
        setMessage('');
        try {
            const result = await authRequest<{ message: string }>('/api/auth/register', {
                method: 'POST',
                body: {
                    fullName,
                    email,
                    password,
                    ...(registrationMode === 'INVITATION_ONLY' ? { invitationCode } : {}),
                },
            });
            setMessage(result.message);
            setSuccess(true);
        } catch (error) {
            setMessage(friendlyError(error));
            setSuccess(false);
        } finally {
            setBusy(false);
        }
    };

    return (
        <AuthFrame eyebrow='MEMBERSHIP' title='Create your account' description='Verify your email before requesting access to the analysis platform.'>
            {success ? (
                <div className='auth-result'>
                    <FormMessage message={message} kind='success' />
                    <p>Check your inbox and follow the verification link. Access follows the administrator's current registration policy.</p>
                    <Link className='auth-button auth-button--link' to='/login'>Return to sign in</Link>
                </div>
            ) : (
                <form className='auth-form' onSubmit={submit}>
                    <label>Full name<input autoComplete='name' maxLength={100} required value={fullName} onChange={event => setFullName(event.target.value)} /></label>
                    <label>Email address<input type='email' autoComplete='email' required value={email} onChange={event => setEmail(event.target.value)} /></label>
                    <label>Password<input type='password' autoComplete='new-password' minLength={12} maxLength={128} required value={password} onChange={event => setPassword(event.target.value)} /></label>
                    <p className='auth-help'>12–128 characters, including uppercase and lowercase letters, a number, and a symbol.</p>
                    {registrationMode === 'INVITATION_ONLY' && (
                        <label>Invitation code<input autoComplete='off' required value={invitationCode} onChange={event => setInvitationCode(event.target.value)} /></label>
                    )}
                    <FormMessage message={message} />
                    <button className='auth-button' type='submit' disabled={busy}>{busy ? 'Submitting…' : 'Create account'}</button>
                </form>
            )}
            <div className='auth-links'><Link to='/login'>Already a member? Sign in</Link></div>
        </AuthFrame>
    );
};

export const ResendVerificationPage = () => {
    const [email, setEmail] = useState('');
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setBusy(true);
        try {
            const result = await authRequest<{ message: string }>('/api/auth/resend-verification', {
                method: 'POST',
                body: { email },
            });
            setMessage(result.message);
        } catch (error) {
            setMessage(friendlyError(error));
        } finally {
            setBusy(false);
        }
    };

    return (
        <AuthFrame eyebrow='EMAIL VERIFICATION' title='Request a new link' description='If the address still needs verification, we will send a fresh one-time link.'>
            <form className='auth-form' onSubmit={submit}>
                <label>Email address<input type='email' autoComplete='email' required value={email} onChange={event => setEmail(event.target.value)} /></label>
                <FormMessage message={message} kind={message.startsWith('If verification') ? 'success' : 'error'} />
                <button className='auth-button' type='submit' disabled={busy}>{busy ? 'Sending…' : 'Send verification link'}</button>
            </form>
            <div className='auth-links'><Link to='/login'>Return to sign in</Link></div>
        </AuthFrame>
    );
};

export const EmailVerificationPage = () => {
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);

    const verify = async () => {
        const token = searchParams.get('token') || '';
        if (!token) {
            setMessage('This verification link is incomplete or expired.');
            return;
        }
        setBusy(true);
        try {
            const result = await authRequest<{ role: string; message: string }>('/api/auth/verify-email', {
                method: 'POST',
                body: { token },
            });
            window.history.replaceState({}, '', window.location.pathname);
            setMessage(result.role === 'PENDING' ? 'Email verified. Your request is awaiting administrator approval.' : result.message);
        } catch (error) {
            setMessage(friendlyError(error));
        } finally {
            setBusy(false);
        }
    };

    return (
        <AuthFrame eyebrow='EMAIL VERIFICATION' title='Verify your address' description='Email verification is required before membership can be activated.'>
            <FormMessage message={message} kind={message.startsWith('Email verified') ? 'success' : 'error'} />
            {!message.startsWith('Email verified') && (
                <button className='auth-button' type='button' onClick={() => void verify()} disabled={busy}>
                    {busy ? 'Verifying…' : 'Verify email address'}
                </button>
            )}
            {message.startsWith('Email verified') && <button className='auth-button' type='button' onClick={() => navigate('/login')}>Continue to sign in</button>}
            <div className='auth-links'><Link to='/login'>Return to sign in</Link></div>
        </AuthFrame>
    );
};

export const ForgotPasswordPage = () => {
    const [email, setEmail] = useState('');
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setBusy(true);
        try {
            const result = await authRequest<{ message: string }>('/api/auth/forgot-password', {
                method: 'POST',
                body: { email },
            });
            setMessage(result.message);
        } catch (error) {
            setMessage(friendlyError(error));
        } finally {
            setBusy(false);
        }
    };

    return (
        <AuthFrame eyebrow='ACCOUNT RECOVERY' title='Reset your password' description='We will email a one-time reset link if the verified account exists.'>
            <form className='auth-form' onSubmit={submit}>
                <label>Email address<input type='email' autoComplete='email' required value={email} onChange={event => setEmail(event.target.value)} /></label>
                <FormMessage message={message} kind={message.startsWith('If the account') ? 'success' : 'error'} />
                <button className='auth-button' type='submit' disabled={busy}>{busy ? 'Sending…' : 'Send reset link'}</button>
            </form>
            <div className='auth-links'><Link to='/login'>Return to sign in</Link></div>
        </AuthFrame>
    );
};

export const ResetPasswordPage = () => {
    const [searchParams] = useSearchParams();
    const navigate = useNavigate();
    const [password, setPassword] = useState('');
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);
    const [success, setSuccess] = useState(false);

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setBusy(true);
        try {
            const result = await authRequest<{ message: string }>('/api/auth/reset-password', {
                method: 'POST',
                body: { token: searchParams.get('token') || '', password },
            });
            window.history.replaceState({}, '', window.location.pathname);
            setMessage(result.message);
            setSuccess(true);
        } catch (error) {
            setMessage(friendlyError(error));
            setSuccess(false);
        } finally {
            setBusy(false);
        }
    };

    return (
        <AuthFrame eyebrow='ACCOUNT RECOVERY' title='Choose a new password' description='Reset links are one-time use and expire after 30 minutes.'>
            <form className='auth-form' onSubmit={submit}>
                <label>New password<input type='password' autoComplete='new-password' minLength={12} maxLength={128} required value={password} onChange={event => setPassword(event.target.value)} /></label>
                <p className='auth-help'>Use uppercase and lowercase letters, a number, and a symbol.</p>
                <FormMessage message={message} kind={success ? 'success' : 'error'} />
                <button className='auth-button' type='submit' disabled={busy || success}>{busy ? 'Updating…' : 'Update password'}</button>
                {success && <button className='auth-button auth-button--secondary' type='button' onClick={() => navigate('/login')}>Continue to sign in</button>}
            </form>
        </AuthFrame>
    );
};

export const PendingApprovalPage = () => {
    const { user, signOut } = usePrivateAuth();
    const [message, setMessage] = useState('');
    return (
        <AuthFrame eyebrow='MEMBERSHIP REVIEW' title='Request received' description='Your email is verified. Platform access will be enabled after an administrator approves your membership.'>
            <p className='auth-account'>{user?.email}</p>
            <FormMessage message={message} />
            <button className='auth-button auth-button--secondary' type='button' onClick={() => void signOut().catch(error => setMessage(friendlyError(error)))}>Sign out</button>
        </AuthFrame>
    );
};

export const AccessDeniedPage = () => (
    <AuthFrame eyebrow='ACCESS CONTROL' title='Access unavailable' description='This account is suspended, rejected, or does not have permission to open this page.'>
        <div className='auth-links'><Link to='/login'>Return to sign in</Link></div>
    </AuthFrame>
);

export const AuthUnavailablePage = ({ message }: { message?: string }) => (
    <AuthFrame eyebrow='SECURE CONNECTION' title='Sign-in service unavailable' description={message || 'The membership service could not be reached. Access to the private workspace is disabled until it is available.'}>
        <button className='auth-button' type='button' onClick={() => window.location.reload()}>Retry connection</button>
    </AuthFrame>
);

export const SetupPage = () => {
    const [setupToken, setSetupToken] = useState('');
    const [fullName, setFullName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [message, setMessage] = useState('');
    const [complete, setComplete] = useState(false);

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        try {
            const result = await authRequest<{ message: string }>('/api/setup/initial-admin', {
                method: 'POST',
                body: { fullName, email, password },
                headers: { 'X-Setup-Token': setupToken },
            });
            setMessage(result.message);
            setComplete(true);
            setSetupToken('');
            setPassword('');
        } catch (error) {
            setMessage(friendlyError(error));
        }
    };

    return (
        <AuthFrame eyebrow='ONE-TIME SETUP' title='Create the first administrator' description='This setup endpoint is available only before the first administrator exists and requires the out-of-band setup secret.'>
            {complete ? <FormMessage message={message} kind='success' /> : (
                <form className='auth-form' onSubmit={submit}>
                    <label>Setup secret<input type='password' autoComplete='off' required value={setupToken} onChange={event => setSetupToken(event.target.value)} /></label>
                    <label>Full name<input autoComplete='name' required value={fullName} onChange={event => setFullName(event.target.value)} /></label>
                    <label>Email address<input type='email' autoComplete='email' required value={email} onChange={event => setEmail(event.target.value)} /></label>
                    <label>Password<input type='password' autoComplete='new-password' minLength={12} required value={password} onChange={event => setPassword(event.target.value)} /></label>
                    <FormMessage message={message} />
                    <button className='auth-button' type='submit'>Create administrator</button>
                </form>
            )}
        </AuthFrame>
    );
};

export const AccountSettingsPage = () => {
    const { user, updateUser, refresh } = usePrivateAuth();
    const [fullName, setFullName] = useState(user?.fullName || '');
    const [currentPassword, setCurrentPassword] = useState('');
    const [newPassword, setNewPassword] = useState('');
    const [message, setMessage] = useState('');
    const [success, setSuccess] = useState(false);

    useEffect(() => setFullName(user?.fullName || ''), [user?.fullName]);

    const submit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setSuccess(false);
        try {
            const result = await authRequest<{ user?: AuthUser; message?: string; expiresAt?: string }>('/api/auth/profile', {
                method: 'PATCH',
                body: {
                    fullName,
                    ...(newPassword ? { currentPassword, newPassword } : {}),
                },
            });
            if (result.user) updateUser(result.user);
            if (result.expiresAt) {
                await loadCsrfToken();
                await refresh();
            }
            setMessage(result.message || 'Account updated.');
            setSuccess(true);
            setCurrentPassword('');
            setNewPassword('');
        } catch (error) {
            setMessage(friendlyError(error));
        }
    };

    const revokeAll = async () => {
        try {
            await authRequest('/api/auth/logout-all', { method: 'POST' });
            window.location.replace('/login');
        } catch (error) {
            setMessage(friendlyError(error));
        }
    };

    return (
        <AuthFrame eyebrow='ACCOUNT SETTINGS' title='Your profile' description='Manage your membership profile and secure active sessions.'>
            <form className='auth-form' onSubmit={submit}>
                <label>Email address<input type='email' value={user?.email || ''} readOnly /></label>
                <label>Full name<input autoComplete='name' required value={fullName} onChange={event => setFullName(event.target.value)} /></label>
                <label>Current password<input type='password' autoComplete='current-password' value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} /></label>
                <label>New password<input type='password' autoComplete='new-password' minLength={12} value={newPassword} onChange={event => setNewPassword(event.target.value)} /></label>
                <FormMessage message={message} kind={success ? 'success' : 'error'} />
                <button className='auth-button' type='submit'>Save account settings</button>
                <button className='auth-button auth-button--secondary' type='button' onClick={() => void revokeAll()}>Sign out all sessions</button>
            </form>
            <p className='auth-account'>Member since {user?.createdAt ? new Date(user.createdAt).toLocaleDateString() : '—'}</p>
        </AuthFrame>
    );
};
