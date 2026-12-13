import { randomUUID } from 'node:crypto';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import helmet from 'helmet';
import { z } from 'zod';
import {
    generateOpaqueToken,
    hashOpaqueToken,
    hashPassword,
    normalizeEmail,
    safeStringEqual,
    validateEmail,
    validatePassword,
    verifyPassword,
} from './security.mjs';

const SESSION_TTL_MS = 8 * 60 * 60 * 1000;
const SESSION_IDLE_MS = 30 * 60 * 1000;
const VERIFICATION_TTL_MS = 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 30 * 60 * 1000;
const REGISTRATION_MODES = new Set(['OPEN', 'ADMIN_APPROVAL', 'INVITATION_ONLY']);
const dummyHashPromise = hashPassword(generateOpaqueToken(32));

const emailInput = z.string().trim().max(254).email().transform(normalizeEmail);
const nameInput = z.string().trim().min(1).max(100);

const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

const getCookie = (request, name) => {
    const cookieHeader = request.headers.cookie || '';
    const value = cookieHeader.split(';').map(part => part.trim()).find(part => part.startsWith(`${name}=`));
    if (!value) return '';
    try {
        return decodeURIComponent(value.slice(name.length + 1));
    } catch {
        return '';
    }
};

const cookieAttributes = secure => `Path=/; SameSite=Lax; Max-Age=28800${secure ? '; Secure' : ''}`;

const setCsrfCookie = (response, token, secure, csrfCookieName) => {
    appendSetCookie(
        response,
        `${csrfCookieName}=${encodeURIComponent(token)}; ${cookieAttributes(secure)}`
    );
};

const appendSetCookie = (response, cookie) => {
    const current = response.getHeader('Set-Cookie');
    response.setHeader('Set-Cookie', current ? [...[].concat(current), cookie] : cookie);
};

const setSessionCookie = (response, token, secure, sessionCookieName) => {
    appendSetCookie(
        response,
        `${sessionCookieName}=${encodeURIComponent(token)}; ${cookieAttributes(secure)}; HttpOnly`
    );
};

const clearCookie = (response, name, secure, httpOnly = false) => {
    appendSetCookie(
        response,
        `${name}=; Path=/; SameSite=Strict; Max-Age=0${secure ? '; Secure' : ''}${httpOnly ? '; HttpOnly' : ''}`
    );
};

const requestOriginIsValid = (request, appOrigin) => {
    const origin = request.get('origin');
    return typeof origin === 'string' && safeStringEqual(origin, appOrigin);
};

const serializeUser = user => ({
    id: user.id,
    fullName: user.full_name,
    email: user.email,
    role: user.role,
    emailVerified: Boolean(user.email_verified_at),
    createdAt: user.created_at,
    lastLoginAt: user.last_login_at,
});

const recordEvent = (database, request, eventType, actorUserId = null, targetUserId = null) =>
    database.query(
        `INSERT INTO auth_events (actor_user_id, target_user_id, event_type, ip_address, user_agent)
         VALUES ($1, $2, $3, $4, $5)`,
        [
            actorUserId,
            targetUserId,
            eventType,
            request.ip || null,
            String(request.get('user-agent') || '').slice(0, 300) || null,
        ]
    );

const withTransaction = async (database, callback) => {
    const client = await database.connect();
    try {
        await client.query('BEGIN');
        const result = await callback(client);
        await client.query('COMMIT');
        return result;
    } catch (error) {
        await client.query('ROLLBACK');
        throw error;
    } finally {
        client.release();
    }
};

const insertEmailToken = async (database, userId, purpose, ttlMs) => {
    const token = generateOpaqueToken();
    await database.query(
        `DELETE FROM auth_tokens WHERE user_id = $1 AND purpose = $2`,
        [userId, purpose]
    );
    await database.query(
        `INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [hashOpaqueToken(token), userId, purpose, new Date(Date.now() + ttlMs)]
    );
    return token;
};

const mailUrl = (appOrigin, path, token) =>
    `${appOrigin}${path}?token=${encodeURIComponent(token)}`;

const sessionFromRequest = async (database, request, sessionCookieName) => {
    const rawToken = getCookie(request, sessionCookieName);
    if (!rawToken) return null;
    const sessionHash = hashOpaqueToken(rawToken);
    const result = await database.query(
        `SELECT s.session_hash, s.csrf_hash, s.user_id, s.created_at, s.last_seen_at, s.expires_at,
                u.full_name, u.email, u.role, u.email_verified_at, u.created_at AS user_created_at,
                u.last_login_at
         FROM auth_sessions s JOIN auth_users u ON u.id = s.user_id
         WHERE s.session_hash = $1`,
        [sessionHash]
    );
    const session = result.rows[0];
    if (!session) return null;
    const now = Date.now();
    if (
        new Date(session.expires_at).getTime() <= now ||
        new Date(session.last_seen_at).getTime() <= now - SESSION_IDLE_MS ||
        !session.email_verified_at ||
        !['ADMIN', 'MEMBER', 'PENDING'].includes(session.role)
    ) {
        await database.query('DELETE FROM auth_sessions WHERE session_hash = $1', [sessionHash]);
        return null;
    }
    await database.query('UPDATE auth_sessions SET last_seen_at = NOW() WHERE session_hash = $1', [sessionHash]);
    request.authSession = {
        sessionHash,
        csrfHash: session.csrf_hash,
        userId: session.user_id,
        user: {
            id: session.user_id,
            full_name: session.full_name,
            email: session.email,
            role: session.role,
            email_verified_at: session.email_verified_at,
            created_at: session.user_created_at,
            last_login_at: session.last_login_at,
        },
        expiresAt: new Date(session.expires_at).toISOString(),
    };
    return request.authSession;
};

const issueSession = async (database, response, userId, secure, cookieNames) => {
    const rawSessionToken = generateOpaqueToken();
    const csrfToken = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await database.query(
        `INSERT INTO auth_sessions (session_hash, csrf_hash, user_id, expires_at)
         VALUES ($1, $2, $3, $4)`,
        [hashOpaqueToken(rawSessionToken), hashOpaqueToken(csrfToken), userId, expiresAt]
    );
    setSessionCookie(response, rawSessionToken, secure, cookieNames.session);
    setCsrfCookie(response, csrfToken, secure, cookieNames.csrf);
    return expiresAt;
};

const assertStrongPassword = password => {
    const message = validatePassword(password);
    if (message) {
        const error = new Error(message);
        error.status = 400;
        throw error;
    }
};

const assertMailerConfigured = mailer => {
    if (mailer.configured) return;
    const error = new Error('Email delivery is not configured. Contact the site administrator.');
    error.status = 503;
    throw error;
};

const requireSession = asyncRoute(async (request, response, next) => {
    if (!request.authSession) {
        response.status(401).json({ error: 'Authentication required.' });
        return;
    }
    next();
});

const requireMember = asyncRoute(async (request, response, next) => {
    if (!request.authSession) {
        response.status(401).json({ error: 'Authentication required.' });
        return;
    }
    if (!['ADMIN', 'MEMBER'].includes(request.authSession.user.role)) {
        response.status(403).json({ error: 'Membership approval is required.' });
        return;
    }
    next();
});

const requireAdmin = asyncRoute(async (request, response, next) => {
    if (!request.authSession) {
        response.status(401).json({ error: 'Authentication required.' });
        return;
    }
    if (request.authSession.user.role !== 'ADMIN') {
        response.status(403).json({ error: 'Administrator access is required.' });
        return;
    }
    next();
});

const issueLimit = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 80,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many authentication requests. Try again later.' },
});

export const createAuthApp = ({
    database,
    mailer,
    appOrigin = process.env.APP_ORIGIN || 'http://localhost:4003',
    secureCookies = process.env.NODE_ENV === 'production',
    setupToken = process.env.INITIAL_ADMIN_SETUP_TOKEN || '',
    rateLimitHandler = issueLimit,
}) => {
    if (!database || !mailer) throw new Error('A database and mail service are required.');
    const origin = new URL(appOrigin).origin;
    const cookieNames = secureCookies
        ? { session: '__Host-auth_session', csrf: '__Host-auth_csrf' }
        : { session: 'auth_session', csrf: 'auth_csrf' };
    const app = express();

    app.disable('x-powered-by');
    app.set('trust proxy', secureCookies ? 1 : false);
    app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
    app.use((request, response, next) => {
        if (secureCookies && !request.secure) {
            response.redirect(308, `${origin}${request.originalUrl}`);
            return;
        }
        next();
    });
    app.use(express.json({ limit: '16kb', strict: true }));
    app.use('/api/auth', rateLimitHandler);
    app.use('/api/setup', rateLimitHandler);

    app.use('/api', (request, response, next) => {
        response.setHeader('Cache-Control', 'no-store');
        if (['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
            next();
            return;
        }
        if (!requestOriginIsValid(request, origin)) {
            response.status(403).json({ error: 'Request origin was rejected.' });
            return;
        }
        const cookieToken = getCookie(request, cookieNames.csrf);
        const headerToken = request.get('x-csrf-token') || '';
        if (!cookieToken || !safeStringEqual(cookieToken, headerToken)) {
            response.status(403).json({ error: 'CSRF validation failed.' });
            return;
        }
        const rawSessionToken = getCookie(request, cookieNames.session);
        if (rawSessionToken) {
            const sessionHash = hashOpaqueToken(rawSessionToken);
            database.query(
                'SELECT csrf_hash FROM auth_sessions WHERE session_hash = $1',
                [sessionHash]
            ).then(result => {
                if (result.rows[0] && !safeStringEqual(result.rows[0].csrf_hash, hashOpaqueToken(headerToken))) {
                    response.status(403).json({ error: 'CSRF validation failed.' });
                    return;
                }
                next();
            }).catch(next);
            return;
        }
        next();
    });

    app.use('/api', asyncRoute(async (request, _response, next) => {
        await sessionFromRequest(database, request, cookieNames.session);
        next();
    }));

    app.get('/api/health', (_request, response) => response.json({ status: 'ok' }));

    app.get('/api/auth/csrf', asyncRoute(async (request, response) => {
        const token = generateOpaqueToken();
        if (request.authSession) {
            await database.query(
                'UPDATE auth_sessions SET csrf_hash = $1 WHERE session_hash = $2',
                [hashOpaqueToken(token), request.authSession.sessionHash]
            );
        }
        setCsrfCookie(response, token, secureCookies, cookieNames.csrf);
        response.json({ csrfToken: token });
    }));

    app.get('/api/auth/config', asyncRoute(async (_request, response) => {
        const result = await database.query(
            `SELECT setting_value FROM auth_settings WHERE setting_key = 'registration_mode'`
        );
        response.json({ registrationMode: result.rows[0]?.setting_value || 'ADMIN_APPROVAL' });
    }));

    app.post('/api/auth/register', asyncRoute(async (request, response) => {
        const schema = z.object({
            fullName: nameInput,
            email: emailInput,
            password: z.string().max(128),
            invitationCode: z.string().trim().max(200).optional(),
        }).strict();
        const parsed = schema.safeParse(request.body);
        if (!parsed.success || !validateEmail(parsed.data.email)) {
            response.status(400).json({ error: 'Enter a valid name, email address, and password.' });
            return;
        }
        assertStrongPassword(parsed.data.password);
        assertMailerConfigured(mailer);
        const settings = await database.query(
            `SELECT setting_value FROM auth_settings WHERE setting_key = 'registration_mode'`
        );
        const registrationMode = settings.rows[0]?.setting_value || 'ADMIN_APPROVAL';
        if (!REGISTRATION_MODES.has(registrationMode)) {
            response.status(503).json({ error: 'Registration is temporarily unavailable.' });
            return;
        }
        if (registrationMode === 'INVITATION_ONLY' && !parsed.data.invitationCode) {
            response.status(403).json({ error: 'A valid invitation code is required.' });
            return;
        }

        const userId = randomUUID();
        const passwordHash = await hashPassword(parsed.data.password);
        const emailToken = generateOpaqueToken();
        try {
            await withTransaction(database, async client => {
                if (registrationMode === 'INVITATION_ONLY') {
                    const invite = await client.query(
                        `UPDATE auth_invites SET used_count = used_count + 1
                         WHERE code_hash = $1 AND used_count < max_uses AND expires_at > NOW()
                         RETURNING code_hash`,
                        [hashOpaqueToken(parsed.data.invitationCode)]
                    );
                    if (!invite.rows.length) {
                        const error = new Error('A valid invitation code is required.');
                        error.status = 403;
                        throw error;
                    }
                }
                await client.query(
                    `INSERT INTO auth_users (id, full_name, email, password_hash, role)
                     VALUES ($1, $2, $3, $4, 'PENDING')`,
                    [userId, parsed.data.fullName, parsed.data.email, passwordHash]
                );
                await client.query(
                    `INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at)
                     VALUES ($1, $2, 'verify_email', $3)`,
                    [hashOpaqueToken(emailToken), userId, new Date(Date.now() + VERIFICATION_TTL_MS)]
                );
            });
        } catch (error) {
            if (error.code === '23505') {
                response.status(202).json({ message: 'If registration is available, a verification email will be sent.' });
                return;
            }
            throw error;
        }
        try {
            await mailer.sendVerification({
                email: parsed.data.email,
                fullName: parsed.data.fullName,
                url: mailUrl(origin, '/verify-email', emailToken),
            });
        } catch {
            await database.query('DELETE FROM auth_users WHERE id = $1', [userId]);
            const error = new Error('Verification email could not be sent. Please try again later.');
            error.status = 503;
            throw error;
        }
        await recordEvent(database, request, 'registration_requested', null, userId);
        response.status(202).json({ message: 'Check your email to verify your account.' });
    }));

    app.post('/api/auth/verify-email', asyncRoute(async (request, response) => {
        const token = z.string().min(32).max(200).safeParse(request.body?.token);
        if (!token.success) {
            response.status(400).json({ error: 'The verification link is invalid or expired.' });
            return;
        }
        const tokenHash = hashOpaqueToken(token.data);
        const result = await withTransaction(database, async client => {
            const tokenRow = await client.query(
                `DELETE FROM auth_tokens
                 WHERE token_hash = $1 AND purpose = 'verify_email' AND expires_at > NOW()
                 RETURNING user_id`,
                [tokenHash]
            );
            if (!tokenRow.rows.length) return null;
            const modeResult = await client.query(
                `SELECT setting_value FROM auth_settings WHERE setting_key = 'registration_mode'`
            );
            const mode = modeResult.rows[0]?.setting_value || 'ADMIN_APPROVAL';
            const role = ['OPEN', 'INVITATION_ONLY'].includes(mode) ? 'MEMBER' : 'PENDING';
            const updated = await client.query(
                `UPDATE auth_users SET email_verified_at = NOW(), role =
                    CASE WHEN role = 'ADMIN' THEN 'ADMIN' ELSE $2 END
                 WHERE id = $1 RETURNING id, role`,
                [tokenRow.rows[0].user_id, role]
            );
            return updated.rows[0] || null;
        });
        if (!result) {
            response.status(400).json({ error: 'The verification link is invalid or expired.' });
            return;
        }
        await recordEvent(database, request, 'email_verified', null, result.id);
        response.json({ message: 'Email verified.', role: result.role });
    }));

    app.post('/api/auth/resend-verification', asyncRoute(async (request, response) => {
        const parsed = z.object({ email: emailInput }).strict().safeParse(request.body);
        if (!parsed.success || !validateEmail(parsed.data.email)) {
            response.status(400).json({ error: 'Enter a valid email address.' });
            return;
        }
        assertMailerConfigured(mailer);
        const result = await database.query(
            `SELECT id, full_name FROM auth_users WHERE email = $1 AND email_verified_at IS NULL`,
            [parsed.data.email]
        );
        if (result.rows[0]) {
            const token = await insertEmailToken(database, result.rows[0].id, 'verify_email', VERIFICATION_TTL_MS);
            try {
                await mailer.sendVerification({
                    email: parsed.data.email,
                    fullName: result.rows[0].full_name,
                    url: mailUrl(origin, '/verify-email', token),
                });
            } catch {
                await database.query('DELETE FROM auth_tokens WHERE token_hash = $1', [hashOpaqueToken(token)]);
                const error = new Error('Verification email could not be sent. Please try again later.');
                error.status = 503;
                throw error;
            }
        }
        response.status(202).json({ message: 'If verification is needed, an email will be sent.' });
    }));

    app.post('/api/auth/login', asyncRoute(async (request, response) => {
        const parsed = z.object({
            email: emailInput,
            password: z.string().min(1).max(128),
        }).strict().safeParse(request.body);
        if (!parsed.success || !validateEmail(parsed.data.email)) {
            response.status(400).json({ error: 'Invalid email or password.' });
            return;
        }
        const emailHash = hashOpaqueToken(parsed.data.email);
        const since = new Date(Date.now() - 15 * 60 * 1000);
        const emailAttempts = await database.query(
            `SELECT COUNT(*)::INTEGER AS count FROM auth_attempts WHERE email_hash = $1 AND created_at > $2`,
            [emailHash, since]
        );
        const ipAttempts = await database.query(
            `SELECT COUNT(*)::INTEGER AS count FROM auth_attempts WHERE ip_address = $1 AND created_at > $2`,
            [request.ip || null, since]
        );
        if (Number(emailAttempts.rows[0]?.count || 0) >= 8 || Number(ipAttempts.rows[0]?.count || 0) >= 40) {
            await recordEvent(database, request, 'login_rate_limited');
            response.status(429).json({ error: 'Too many failed sign-in attempts. Try again later.' });
            return;
        }
        const userResult = await database.query(
            `SELECT id, full_name, email, password_hash, role, email_verified_at, created_at, last_login_at
             FROM auth_users WHERE email = $1`,
            [parsed.data.email]
        );
        const user = userResult.rows[0];
        const matches = await verifyPassword(user?.password_hash || await dummyHashPromise, parsed.data.password);
        if (!user || !matches || !user.email_verified_at || ['SUSPENDED', 'REJECTED'].includes(user.role)) {
            await database.query(
                'INSERT INTO auth_attempts (email_hash, ip_address) VALUES ($1, $2)',
                [emailHash, request.ip || null]
            );
            await recordEvent(
                database,
                request,
                !user || !matches ? 'login_failed' : !user.email_verified_at ? 'login_unverified' : 'login_blocked',
                null,
                user?.id || null
            );
            response.status(401).json({
                error: !user?.email_verified_at && user
                    ? 'Verify your email address before signing in.'
                    : 'Invalid email or password, or access is unavailable.',
            });
            return;
        }
        await database.query('DELETE FROM auth_attempts WHERE email_hash = $1', [emailHash]);
        await database.query('UPDATE auth_users SET last_login_at = NOW() WHERE id = $1', [user.id]);
        const expiresAt = await issueSession(database, response, user.id, secureCookies, cookieNames);
        await recordEvent(database, request, 'login_succeeded', user.id, user.id);
        response.json({ user: serializeUser(user), expiresAt });
    }));

    app.post('/api/auth/logout', requireSession, asyncRoute(async (request, response) => {
        await database.query('DELETE FROM auth_sessions WHERE session_hash = $1', [request.authSession.sessionHash]);
        clearCookie(response, cookieNames.session, secureCookies, true);
        clearCookie(response, cookieNames.csrf, secureCookies);
        await recordEvent(database, request, 'logout', request.authSession.userId, request.authSession.userId);
        response.status(204).end();
    }));

    app.post('/api/auth/forgot-password', asyncRoute(async (request, response) => {
        const parsed = z.object({ email: emailInput }).strict().safeParse(request.body);
        if (!parsed.success || !validateEmail(parsed.data.email)) {
            response.status(400).json({ error: 'Enter a valid email address.' });
            return;
        }
        assertMailerConfigured(mailer);
        const result = await database.query(
            `SELECT id, full_name FROM auth_users WHERE email = $1 AND email_verified_at IS NOT NULL`,
            [parsed.data.email]
        );
        if (result.rows[0]) {
            const token = await insertEmailToken(database, result.rows[0].id, 'reset_password', RESET_TTL_MS);
            try {
                await mailer.sendPasswordReset({
                    email: parsed.data.email,
                    fullName: result.rows[0].full_name,
                    url: mailUrl(origin, '/reset-password', token),
                });
            } catch {
                await database.query('DELETE FROM auth_tokens WHERE token_hash = $1', [hashOpaqueToken(token)]);
                const error = new Error('Password recovery is temporarily unavailable.');
                error.status = 503;
                throw error;
            }
        }
        response.status(202).json({ message: 'If the account exists, password reset instructions will be sent.' });
    }));

    app.post('/api/auth/reset-password', asyncRoute(async (request, response) => {
        const parsed = z.object({ token: z.string().min(32).max(200), password: z.string().max(128) })
            .strict()
            .safeParse(request.body);
        if (!parsed.success) {
            response.status(400).json({ error: 'The reset link is invalid or expired.' });
            return;
        }
        assertStrongPassword(parsed.data.password);
        const passwordHash = await hashPassword(parsed.data.password);
        const userId = await withTransaction(database, async client => {
            const token = await client.query(
                `DELETE FROM auth_tokens
                 WHERE token_hash = $1 AND purpose = 'reset_password' AND expires_at > NOW()
                 RETURNING user_id`,
                [hashOpaqueToken(parsed.data.token)]
            );
            if (!token.rows.length) return null;
            const id = token.rows[0].user_id;
            await client.query('UPDATE auth_users SET password_hash = $1 WHERE id = $2', [passwordHash, id]);
            await client.query('DELETE FROM auth_sessions WHERE user_id = $1', [id]);
            await client.query('DELETE FROM auth_tokens WHERE user_id = $1', [id]);
            return id;
        });
        if (!userId) {
            response.status(400).json({ error: 'The reset link is invalid or expired.' });
            return;
        }
        await recordEvent(database, request, 'password_reset', null, userId);
        response.json({ message: 'Password updated. Sign in with your new password.' });
    }));

    app.get('/api/auth/me', (request, response) => {
        if (!request.authSession) {
            response.json({ user: null, expiresAt: null });
            return;
        }
        response.json({
            user: serializeUser(request.authSession.user),
            expiresAt: request.authSession.expiresAt,
        });
    });

    app.patch('/api/auth/profile', requireSession, asyncRoute(async (request, response) => {
        const parsed = z.object({
            fullName: nameInput.optional(),
            currentPassword: z.string().max(128).optional(),
            newPassword: z.string().max(128).optional(),
        }).strict().safeParse(request.body);
        if (!parsed.success || (!parsed.data.fullName && !parsed.data.newPassword)) {
            response.status(400).json({ error: 'Provide a name or password change.' });
            return;
        }
        const userResult = await database.query(
            'SELECT id, password_hash FROM auth_users WHERE id = $1',
            [request.authSession.userId]
        );
        const user = userResult.rows[0];
        if (parsed.data.newPassword) {
            assertStrongPassword(parsed.data.newPassword);
            if (!parsed.data.currentPassword || !(await verifyPassword(user.password_hash, parsed.data.currentPassword))) {
                response.status(400).json({ error: 'Current password is incorrect.' });
                return;
            }
            const newHash = await hashPassword(parsed.data.newPassword);
            await database.query(
                'UPDATE auth_users SET full_name = COALESCE($1, full_name), password_hash = $2 WHERE id = $3',
                [parsed.data.fullName || null, newHash, user.id]
            );
            await database.query('DELETE FROM auth_sessions WHERE user_id = $1', [user.id]);
            const expiresAt = await issueSession(database, response, user.id, secureCookies, cookieNames);
            await recordEvent(database, request, 'password_changed', user.id, user.id);
            response.json({ message: 'Account updated.', expiresAt });
            return;
        }
        await database.query(
            'UPDATE auth_users SET full_name = $1 WHERE id = $2',
            [parsed.data.fullName, user.id]
        );
        await recordEvent(database, request, 'profile_updated', user.id, user.id);
        const refreshed = await database.query(
            `SELECT id, full_name, email, role, email_verified_at, created_at, last_login_at
             FROM auth_users WHERE id = $1`,
            [user.id]
        );
        response.json({ user: serializeUser(refreshed.rows[0]) });
    }));

    app.post('/api/auth/logout-all', requireSession, asyncRoute(async (request, response) => {
        await database.query('DELETE FROM auth_sessions WHERE user_id = $1', [request.authSession.userId]);
        clearCookie(response, cookieNames.session, secureCookies, true);
        clearCookie(response, cookieNames.csrf, secureCookies);
        await recordEvent(database, request, 'sessions_revoked', request.authSession.userId, request.authSession.userId);
        response.status(204).end();
    }));

    app.post('/api/setup/initial-admin', asyncRoute(async (request, response) => {
        if (setupToken.length < 32 || !safeStringEqual(request.get('x-setup-token') || '', setupToken)) {
            response.status(404).json({ error: 'Initial administrator setup is unavailable.' });
            return;
        }
        const parsed = z.object({
            fullName: nameInput,
            email: emailInput,
            password: z.string().max(128),
        }).strict().safeParse(request.body);
        if (!parsed.success || !validateEmail(parsed.data.email)) {
            response.status(400).json({ error: 'Enter a valid name, email address, and password.' });
            return;
        }
        assertStrongPassword(parsed.data.password);
        assertMailerConfigured(mailer);
        const passwordHash = await hashPassword(parsed.data.password);
        const token = generateOpaqueToken();
        const id = await withTransaction(database, async client => {
            await client.query(
                `SELECT setting_value FROM auth_settings WHERE setting_key = 'registration_mode' FOR UPDATE`
            );
            const adminCount = await client.query(`SELECT COUNT(*)::INTEGER AS count FROM auth_users WHERE role = 'ADMIN'`);
            if (Number(adminCount.rows[0].count) > 0) return null;
            const userId = randomUUID();
            await client.query(
                `INSERT INTO auth_users (id, full_name, email, password_hash, role)
                 VALUES ($1, $2, $3, $4, 'ADMIN')`,
                [userId, parsed.data.fullName, parsed.data.email, passwordHash]
            );
            await client.query(
                `INSERT INTO auth_tokens (token_hash, user_id, purpose, expires_at)
                 VALUES ($1, $2, 'verify_email', $3)`,
                [hashOpaqueToken(token), userId, new Date(Date.now() + VERIFICATION_TTL_MS)]
            );
            return userId;
        });
        if (!id) {
            response.status(410).json({ error: 'Initial administrator setup has already been completed.' });
            return;
        }
        try {
            await mailer.sendVerification({
                email: parsed.data.email,
                fullName: parsed.data.fullName,
                url: mailUrl(origin, '/verify-email', token),
            });
        } catch {
            const error = new Error('Administrator created, but verification email could not be sent. Use resend verification.');
            error.status = 503;
            throw error;
        }
        await recordEvent(database, request, 'initial_admin_created', null, id);
        response.status(201).json({ message: 'Administrator created. Verify the email address to continue.' });
    }));

    app.use('/api/admin', requireSession, requireMember, requireAdmin);

    app.get('/api/admin/users', asyncRoute(async (request, response) => {
        const search = String(request.query.search || '').trim().slice(0, 100);
        const limit = Math.min(Math.max(Number(request.query.limit) || 50, 1), 100);
        const offset = Math.max(Number(request.query.offset) || 0, 0);
        const result = await database.query(
            `SELECT id, full_name, email, role, email_verified_at, created_at, last_login_at
             FROM auth_users
             WHERE $1 = '' OR email ILIKE $2 OR full_name ILIKE $2
             ORDER BY created_at DESC LIMIT $3 OFFSET $4`,
            [search, `%${search}%`, limit, offset]
        );
        response.json({ users: result.rows.map(serializeUser) });
    }));

    app.patch('/api/admin/users/:id', asyncRoute(async (request, response) => {
        const parsed = z.object({
            action: z.enum(['approve', 'reject', 'suspend', 'activate', 'set_role']),
            role: z.enum(['ADMIN', 'MEMBER']).optional(),
        }).strict().safeParse(request.body);
        if (!parsed.success || (parsed.data.action === 'set_role' && !parsed.data.role)) {
            response.status(400).json({ error: 'Invalid account action.' });
            return;
        }
        const targetId = request.params.id;
        const result = await withTransaction(database, async client => {
            await client.query(
                `SELECT setting_value FROM auth_settings WHERE setting_key = 'registration_mode' FOR UPDATE`
            );
            const targetResult = await client.query(
                `SELECT id, role, email_verified_at FROM auth_users WHERE id = $1 FOR UPDATE`,
                [targetId]
            );
            const target = targetResult.rows[0];
            if (!target) return { status: 404 };
            const action = parsed.data.action;
            let role = target.role;
            if (action === 'approve' || action === 'activate') {
                if (!target.email_verified_at) return { status: 409, error: 'Verify the user email before approval.' };
                role = 'MEMBER';
            } else if (action === 'reject') {
                role = 'REJECTED';
            } else if (action === 'suspend') {
                role = 'SUSPENDED';
            } else if (action === 'set_role') {
                if (!target.email_verified_at) return { status: 409, error: 'Verify the user email before assigning a role.' };
                role = parsed.data.role;
            }
            if (target.role === 'ADMIN' && role !== 'ADMIN') {
                const admins = await client.query(`SELECT COUNT(*)::INTEGER AS count FROM auth_users WHERE role = 'ADMIN'`);
                if (Number(admins.rows[0].count) <= 1) {
                    return { status: 409, error: 'The last administrator cannot be removed or suspended.' };
                }
            }
            await client.query('UPDATE auth_users SET role = $1 WHERE id = $2', [role, targetId]);
            if (['SUSPENDED', 'REJECTED'].includes(role)) {
                await client.query('DELETE FROM auth_sessions WHERE user_id = $1', [targetId]);
            }
            return { status: 200, role };
        });
        if (result.status !== 200) {
            response.status(result.status).json({ error: result.error || 'Account not found.' });
            return;
        }
        await recordEvent(
            database,
            request,
            `user_${parsed.data.action}`,
            request.authSession.userId,
            targetId
        );
        response.json({ id: targetId, role: result.role });
    }));

    app.delete('/api/admin/users/:id', asyncRoute(async (request, response) => {
        const targetId = request.params.id;
        if (targetId === request.authSession.userId) {
            response.status(409).json({ error: 'You cannot delete your own administrator account.' });
            return;
        }
        const result = await withTransaction(database, async client => {
            await client.query(
                `SELECT setting_value FROM auth_settings WHERE setting_key = 'registration_mode' FOR UPDATE`
            );
            const targetResult = await client.query(
                `SELECT id, role FROM auth_users WHERE id = $1 FOR UPDATE`,
                [targetId]
            );
            const target = targetResult.rows[0];
            if (!target) return { status: 404 };
            if (target.role === 'ADMIN') {
                const admins = await client.query(`SELECT COUNT(*)::INTEGER AS count FROM auth_users WHERE role = 'ADMIN'`);
                if (Number(admins.rows[0].count) <= 1) {
                    return { status: 409, error: 'The last administrator cannot be deleted.' };
                }
            }
            await client.query('DELETE FROM auth_users WHERE id = $1', [targetId]);
            return { status: 204 };
        });
        if (result.status !== 204) {
            response.status(result.status).json({ error: result.error || 'Account not found.' });
            return;
        }
        await recordEvent(database, request, 'user_deleted', request.authSession.userId, targetId);
        response.status(204).end();
    }));

    app.get('/api/admin/settings', asyncRoute(async (_request, response) => {
        const result = await database.query(
            `SELECT setting_value FROM auth_settings WHERE setting_key = 'registration_mode'`
        );
        response.json({ registrationMode: result.rows[0]?.setting_value || 'ADMIN_APPROVAL' });
    }));

    app.put('/api/admin/settings', asyncRoute(async (request, response) => {
        const parsed = z.object({
            registrationMode: z.enum(['OPEN', 'ADMIN_APPROVAL', 'INVITATION_ONLY']),
        }).strict().safeParse(request.body);
        if (!parsed.success) {
            response.status(400).json({ error: 'Invalid registration mode.' });
            return;
        }
        await withTransaction(database, async client => {
            await client.query(
                `SELECT setting_value FROM auth_settings WHERE setting_key = 'registration_mode' FOR UPDATE`
            );
            await client.query(
                `INSERT INTO auth_settings (setting_key, setting_value) VALUES ('registration_mode', $1)
                 ON CONFLICT (setting_key) DO UPDATE SET setting_value = EXCLUDED.setting_value`,
                [parsed.data.registrationMode]
            );
        });
        await recordEvent(database, request, 'registration_mode_changed', request.authSession.userId);
        response.json({ registrationMode: parsed.data.registrationMode });
    }));

    app.post('/api/admin/invitations', asyncRoute(async (request, response) => {
        const parsed = z.object({
            maxUses: z.number().int().min(1).max(100),
            expiresInDays: z.number().int().min(1).max(365),
        }).strict().safeParse(request.body);
        if (!parsed.success) {
            response.status(400).json({ error: 'Invitation limits are invalid.' });
            return;
        }
        const code = generateOpaqueToken(24);
        await database.query(
            `INSERT INTO auth_invites (code_hash, created_by, max_uses, expires_at)
             VALUES ($1, $2, $3, $4)`,
            [
                hashOpaqueToken(code),
                request.authSession.userId,
                parsed.data.maxUses,
                new Date(Date.now() + parsed.data.expiresInDays * 24 * 60 * 60 * 1000),
            ]
        );
        await recordEvent(database, request, 'invitation_created', request.authSession.userId);
        response.status(201).json({ code });
    }));

    app.get('/api/admin/audit', asyncRoute(async (request, response) => {
        const limit = Math.min(Math.max(Number(request.query.limit) || 50, 1), 100);
        const result = await database.query(
            `SELECT id, actor_user_id, target_user_id, event_type, ip_address, user_agent, created_at
             FROM auth_events ORDER BY created_at DESC LIMIT $1`,
            [limit]
        );
        response.json({ events: result.rows });
    }));

    app.use('/api', (_request, response) => response.status(404).json({ error: 'Not found.' }));
    app.use((error, _request, response, _next) => {
        if (response.headersSent) return;
        const status = Number(error.status) >= 400 && Number(error.status) < 600 ? Number(error.status) : 500;
        response.status(status).json({
            error: status === 500 ? 'The request could not be completed.' : error.message,
        });
    });

    app.locals.auth = {
        database,
        sessionCookieName: cookieNames.session,
        secureCookies,
        sessionFromRequest: request => sessionFromRequest(database, request, cookieNames.session),
    };
    return app;
};

