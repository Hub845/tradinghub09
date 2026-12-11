import { FormEvent, useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router';
import { authRequest, AuthApiError } from './auth-api';
import { usePrivateAuth } from './PrivateAuthProvider';
import type { AuthUser } from './PrivateAuthProvider';
import './admin.scss';

interface AuditEvent {
    id: number;
    actor_user_id: string | null;
    target_user_id: string | null;
    event_type: string;
    ip_address: string | null;
    created_at: string;
}

const errorText = (error: unknown) =>
    error instanceof AuthApiError || error instanceof Error ? error.message : 'The request could not be completed.';

export const AdminDashboard = () => {
    const { user, signOut } = usePrivateAuth();
    const [users, setUsers] = useState<AuthUser[]>([]);
    const [audit, setAudit] = useState<AuditEvent[]>([]);
    const [search, setSearch] = useState('');
    const [registrationMode, setRegistrationMode] = useState('ADMIN_APPROVAL');
    const [inviteMaxUses, setInviteMaxUses] = useState(1);
    const [inviteExpiry, setInviteExpiry] = useState(7);
    const [inviteCode, setInviteCode] = useState('');
    const [message, setMessage] = useState('');
    const [busy, setBusy] = useState(false);

    const loadDashboard = useCallback(async () => {
        setBusy(true);
        try {
            const [userResult, settings, events] = await Promise.all([
                authRequest<{ users: AuthUser[] }>(`/api/admin/users?search=${encodeURIComponent(search)}`),
                authRequest<{ registrationMode: string }>('/api/admin/settings'),
                authRequest<{ events: AuditEvent[] }>('/api/admin/audit'),
            ]);
            setUsers(userResult.users);
            setRegistrationMode(settings.registrationMode);
            setAudit(events.events);
            setMessage('');
        } catch (error) {
            setMessage(errorText(error));
        } finally {
            setBusy(false);
        }
    }, [search]);

    useEffect(() => {
        void loadDashboard();
    }, [loadDashboard]);

    const updateUser = async (target: AuthUser, action: string, role?: 'ADMIN' | 'MEMBER') => {
        setMessage('');
        try {
            await authRequest(`/api/admin/users/${encodeURIComponent(target.id)}`, {
                method: 'PATCH',
                body: { action, ...(role ? { role } : {}) },
            });
            await loadDashboard();
        } catch (error) {
            setMessage(errorText(error));
        }
    };

    const deleteUser = async (target: AuthUser) => {
        if (!window.confirm(`Permanently delete ${target.email}? This cannot be undone.`)) return;
        try {
            await authRequest(`/api/admin/users/${encodeURIComponent(target.id)}`, { method: 'DELETE' });
            await loadDashboard();
        } catch (error) {
            setMessage(errorText(error));
        }
    };

    const updateRegistrationMode = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        try {
            await authRequest('/api/admin/settings', {
                method: 'PUT',
                body: { registrationMode },
            });
            setMessage('Registration policy updated.');
            await loadDashboard();
        } catch (error) {
            setMessage(errorText(error));
        }
    };

    const createInvitation = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        try {
            const result = await authRequest<{ code: string }>('/api/admin/invitations', {
                method: 'POST',
                body: { maxUses: inviteMaxUses, expiresInDays: inviteExpiry },
            });
            setInviteCode(result.code);
            setMessage('Invitation created. Copy the code now; it cannot be retrieved later.');
        } catch (error) {
            setMessage(errorText(error));
        }
    };

    const copyInvitation = async () => {
        try {
            await navigator.clipboard.writeText(inviteCode);
            setMessage('Invitation code copied.');
        } catch {
            setMessage('Clipboard access is unavailable. Select and copy the code manually.');
        }
    };

    const handleSignOut = async () => {
        try {
            await signOut();
        } catch (error) {
            setMessage(errorText(error));
        }
    };

    const statusAction = (target: AuthUser) => {
        if (target.role === 'PENDING') {
            return <>
                <button type='button' onClick={() => void updateUser(target, 'approve')} disabled={!target.emailVerified}>Approve</button>
                <button type='button' className='admin-button--danger' onClick={() => void updateUser(target, 'reject')}>Reject</button>
            </>;
        }
        if (target.role === 'SUSPENDED' || target.role === 'REJECTED') {
            return <button type='button' onClick={() => void updateUser(target, 'activate')} disabled={!target.emailVerified}>Activate</button>;
        }
        return <button type='button' className='admin-button--danger' onClick={() => void updateUser(target, 'suspend')}>Suspend</button>;
    };

    return (
        <main className='admin-dashboard'>
            <header className='admin-header'>
                <div>
                    <p className='admin-eyebrow'>PRIVATE CONTROL PLANE</p>
                    <h1>Administrator dashboard</h1>
                    <p>Signed in as {user?.email}</p>
                </div>
                <div className='admin-header__actions'>
                    <Link to='/'>Analysis workspace</Link>
                    <Link to='/account'>Account settings</Link>
                    <button type='button' onClick={() => void handleSignOut()}>Sign out</button>
                </div>
            </header>

            {message && <p className='admin-message' role='status'>{message}</p>}

            <section className='admin-card'>
                <div className='admin-section-heading'>
                    <div><p className='admin-eyebrow'>MEMBERSHIP</p><h2>Registered users</h2></div>
                    <button type='button' onClick={() => void loadDashboard()} disabled={busy}>{busy ? 'Refreshing…' : 'Refresh'}</button>
                </div>
                <label className='admin-search'>Search by name or email<input value={search} onChange={event => setSearch(event.target.value)} /></label>
                <div className='admin-table-wrap'>
                    <table>
                        <thead><tr><th>User</th><th>Role / status</th><th>Email verified</th><th>Registered</th><th>Last login</th><th>Actions</th></tr></thead>
                        <tbody>
                            {users.map(target => (
                                <tr key={target.id}>
                                    <td><strong>{target.fullName}</strong><small>{target.email}</small></td>
                                    <td><span className={`admin-role admin-role--${target.role.toLowerCase()}`}>{target.role}</span></td>
                                    <td>{target.emailVerified ? 'Verified' : 'Pending'}</td>
                                    <td>{new Date(target.createdAt).toLocaleString()}</td>
                                    <td>{target.lastLoginAt ? new Date(target.lastLoginAt).toLocaleString() : 'Never'}</td>
                                    <td className='admin-actions'>
                                        {statusAction(target)}
                                        {target.role !== 'PENDING' && target.role !== 'SUSPENDED' && target.role !== 'REJECTED' && (
                                            <select
                                                aria-label={`Role for ${target.email}`}
                                                value={target.role}
                                                onChange={event => void updateUser(target, 'set_role', event.target.value as 'ADMIN' | 'MEMBER')}
                                            >
                                                <option value='MEMBER'>Member</option>
                                                <option value='ADMIN'>Admin</option>
                                            </select>
                                        )}
                                        <button type='button' className='admin-button--danger' onClick={() => void deleteUser(target)}>Delete</button>
                                    </td>
                                </tr>
                            ))}
                            {!users.length && <tr><td colSpan={6}>{busy ? 'Loading users…' : 'No users found.'}</td></tr>}
                        </tbody>
                    </table>
                </div>
            </section>

            <div className='admin-grid'>
                <section className='admin-card'>
                    <p className='admin-eyebrow'>REGISTRATION</p>
                    <h2>Control new access</h2>
                    <form className='admin-form' onSubmit={updateRegistrationMode}>
                        <label>Registration policy
                            <select value={registrationMode} onChange={event => setRegistrationMode(event.target.value)}>
                                <option value='ADMIN_APPROVAL'>Admin approval (default)</option>
                                <option value='OPEN'>Open registration with email verification</option>
                                <option value='INVITATION_ONLY'>Invitation only</option>
                            </select>
                        </label>
                        <button type='submit'>Save policy</button>
                    </form>
                </section>
                <section className='admin-card'>
                    <p className='admin-eyebrow'>INVITATIONS</p>
                    <h2>Issue a one-time code</h2>
                    <form className='admin-form' onSubmit={createInvitation}>
                        <label>Maximum uses<input type='number' min={1} max={100} value={inviteMaxUses} onChange={event => setInviteMaxUses(Number(event.target.value))} /></label>
                        <label>Expires in days<input type='number' min={1} max={365} value={inviteExpiry} onChange={event => setInviteExpiry(Number(event.target.value))} /></label>
                        <button type='submit'>Create invitation</button>
                    </form>
                    {inviteCode && <div className='admin-invite'><code>{inviteCode}</code><button type='button' onClick={() => void copyInvitation()}>Copy code</button></div>}
                </section>
            </div>

            <section className='admin-card'>
                <p className='admin-eyebrow'>SECURITY AUDIT</p>
                <h2>Recent authentication and access events</h2>
                <div className='admin-table-wrap'>
                    <table>
                        <thead><tr><th>Event</th><th>Actor ID</th><th>Target ID</th><th>IP address</th><th>Time</th></tr></thead>
                        <tbody>
                            {audit.map(event => (
                                <tr key={event.id}>
                                    <td>{event.event_type}</td>
                                    <td><code>{event.actor_user_id || '—'}</code></td>
                                    <td><code>{event.target_user_id || '—'}</code></td>
                                    <td>{event.ip_address || '—'}</td>
                                    <td>{new Date(event.created_at).toLocaleString()}</td>
                                </tr>
                            ))}
                            {!audit.length && <tr><td colSpan={5}>No security events yet.</td></tr>}
                        </tbody>
                    </table>
                </div>
            </section>
        </main>
    );
};
