import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import request from 'supertest';
import { newDb } from 'pg-mem';
import { createAuthApp } from '../app.mjs';
import { createPrivateWebApp } from '../private-web-app.mjs';
import { hashOpaqueToken } from '../security.mjs';

const appOrigin = 'http://localhost:4003';
const setupToken = 'a-test-only-setup-token-that-is-long-enough';
const directory = path.dirname(fileURLToPath(import.meta.url));
const schema = await readFile(path.join(directory, '..', 'schema.sql'), 'utf8');

const fixture = async () => {
    const memoryDb = newDb();
    const { Pool } = memoryDb.adapters.createPg();
    const database = new Pool();
    await database.query(schema);
    const sentMail = [];
    const mailer = {
        configured: true,
        sendVerification: async data => sentMail.push({ purpose: 'verify', ...data }),
        sendPasswordReset: async data => sentMail.push({ purpose: 'reset', ...data }),
    };
    const app = createAuthApp({
        database,
        mailer,
        appOrigin,
        secureCookies: false,
        setupToken,
        rateLimitHandler: (_request, _response, next) => next(),
    });
    return { app, database, sentMail, agent: request.agent(app) };
};

const csrfToken = async agent => {
    const response = await agent.get('/api/auth/csrf').expect(200);
    return response.body.csrfToken;
};

const mutate = (method, agent, url, body, extraHeaders = {}) => {
    const build = csrf =>
        agent[method](url)
            .set('Origin', appOrigin)
            .set('X-CSRF-Token', csrf)
            .set(extraHeaders)
            .send(body);
    return {
        expect: async status => build(await csrfToken(agent)).expect(status),
        then: (resolve, reject) => csrfToken(agent).then(token => build(token)).then(resolve, reject),
    };
};

const post = (agent, url, body, extraHeaders = {}) => mutate('post', agent, url, body, extraHeaders);
const patch = (agent, url, body) => mutate('patch', agent, url, body);
const put = (agent, url, body) => mutate('put', agent, url, body);

const createAdmin = async (state, agent = state.agent) => {
    const csrf = await csrfToken(agent);
    await agent
        .post('/api/setup/initial-admin')
        .set('Origin', appOrigin)
        .set('X-CSRF-Token', csrf)
        .set('X-Setup-Token', setupToken)
        .send({
            fullName: 'Initial Admin',
            email: 'admin@example.test',
            password: 'Strong!AdminPassword9',
        })
        .expect(201);
    const verificationToken = new URL(state.sentMail.at(-1).url).searchParams.get('token');
    await post(agent, '/api/auth/verify-email', { token: verificationToken }).expect(200);
    await post(agent, '/api/auth/login', {
        email: 'admin@example.test',
        password: 'Strong!AdminPassword9',
    }).expect(200);
};

const registerMember = async (state, { email = 'member@example.test', password = 'Strong!MemberPassword9' } = {}) => {
    await post(state.agent, '/api/auth/register', {
        fullName: 'Sample Member',
        email,
        password,
    }).expect(202);
    const verificationToken = new URL(state.sentMail.at(-1).url).searchParams.get('token');
    await post(state.agent, '/api/auth/verify-email', { token: verificationToken }).expect(200);
};

test('requires CSRF protection and rejects unauthenticated administrator access', async () => {
    const state = await fixture();
    try {
        await state.agent.get('/api/admin/users').expect(401);
        await state.agent.post('/api/auth/register')
            .set('Origin', appOrigin)
            .send({ fullName: 'Test', email: 'test@example.test', password: 'Strong!Password9' })
            .expect(403);
    } finally {
        await state.database.end();
    }
});

test('registration verifies email, waits for approval, and protects approval endpoints', async () => {
    const state = await fixture();
    try {
        await createAdmin(state);
        const adminAgent = state.agent;
        const memberAgent = request.agent(state.app);
        await post(memberAgent, '/api/auth/register', {
            fullName: 'Sample Member',
            email: 'member@example.test',
            password: 'Strong!MemberPassword9',
        }).expect(202);
        const mailCount = state.sentMail.length;
        await post(memberAgent, '/api/auth/register', {
            fullName: 'Duplicate Member',
            email: 'member@example.test',
            password: 'Another!MemberPassword9',
        }).expect(202);
        assert.equal(state.sentMail.length, mailCount);
        const registered = await state.database.query(
            'SELECT COUNT(*)::INTEGER AS count FROM auth_users WHERE email = $1',
            ['member@example.test']
        );
        assert.equal(Number(registered.rows[0].count), 1);

        const unverifiedLogin = await post(memberAgent, '/api/auth/login', {
            email: 'member@example.test',
            password: 'Strong!MemberPassword9',
        });
        assert.equal(unverifiedLogin.status, 401);
        assert.match(unverifiedLogin.body.error, /verify your email/i);

        const verificationToken = new URL(state.sentMail.at(-1).url).searchParams.get('token');
        await post(memberAgent, '/api/auth/verify-email', { token: verificationToken }).expect(200);
        const login = await post(memberAgent, '/api/auth/login', {
            email: 'member@example.test',
            password: 'Strong!MemberPassword9',
        }).expect(200);
        assert.equal(login.body.user.role, 'PENDING');
        assert.equal((await memberAgent.get('/api/admin/users')).status, 403);

        const users = await adminAgent.get('/api/admin/users').expect(200);
        const member = users.body.users.find(user => user.email === 'member@example.test');
        assert.ok(member);
        await patch(adminAgent, `/api/admin/users/${member.id}`, { action: 'approve' }).expect(200);
    } finally {
        await state.database.end();
    }
});

test('administrator can approve verified members; members cannot access admin APIs or change their role', async () => {
    const state = await fixture();
    try {
        await createAdmin(state);
        await registerMember(state);
        const adminUsers = await state.agent.get('/api/admin/users').expect(200);
        const member = adminUsers.body.users.find(user => user.email === 'member@example.test');
        assert.ok(member);
        await patch(state.agent, `/api/admin/users/${member.id}`, { action: 'approve' }).expect(200);

        const memberAgent = request.agent(state.app);
        await post(memberAgent, '/api/auth/login', {
            email: 'member@example.test',
            password: 'Strong!MemberPassword9',
        }).expect(200);
        await memberAgent.get('/api/admin/users').expect(403);

        const csrf = await csrfToken(memberAgent);
        await memberAgent.patch('/api/auth/profile')
            .set('Origin', appOrigin)
            .set('X-CSRF-Token', csrf)
            .send({ role: 'ADMIN' })
            .expect(400);

        const profile = await memberAgent.get('/api/auth/me').expect(200);
        assert.equal(profile.body.user.role, 'MEMBER');
    } finally {
        await state.database.end();
    }
});

test('sessions expire, become unusable, and are removed from the server store', async () => {
    const state = await fixture();
    try {
        await createAdmin(state);
        const login = await post(state.agent, '/api/auth/login', {
            email: 'admin@example.test',
            password: 'Strong!AdminPassword9',
        }).expect(200);
        const cookieHeader = login.headers['set-cookie'].find(value => value.startsWith('auth_session='));
        assert.ok(cookieHeader);
        const cookieValue = decodeURIComponent(cookieHeader.split(';')[0].slice('auth_session='.length));
        const sessionHash = hashOpaqueToken(cookieValue);
        await state.database.query(
            'UPDATE auth_sessions SET expires_at = $1 WHERE session_hash = $2',
            [new Date(Date.now() - 1000), sessionHash]
        );
        await state.agent.get('/api/admin/users').expect(401);
        const remaining = await state.database.query(
            'SELECT session_hash FROM auth_sessions WHERE session_hash = $1',
            [sessionHash]
        );
        assert.equal(remaining.rows.length, 0);
    } finally {
        await state.database.end();
    }
});

test('password recovery uses a one-time email token, hashes passwords, and revokes sessions', async () => {
    const state = await fixture();
    try {
        await createAdmin(state);
        await post(state.agent, '/api/auth/login', {
            email: 'admin@example.test',
            password: 'Strong!AdminPassword9',
        }).expect(200);
        await post(state.agent, '/api/auth/forgot-password', { email: 'admin@example.test' }).expect(202);
        const resetToken = new URL(state.sentMail.at(-1).url).searchParams.get('token');

        const before = await state.database.query(
            'SELECT password_hash FROM auth_users WHERE email = $1',
            ['admin@example.test']
        );
        assert.match(before.rows[0].password_hash, /^\$argon2id\$/);
        assert.notEqual(before.rows[0].password_hash, 'Strong!AdminPassword9');
        assert.notEqual(hashOpaqueToken(resetToken), resetToken);

        await post(state.agent, '/api/auth/reset-password', {
            token: resetToken,
            password: 'New!SecurePassword10',
        }).expect(200);
        await post(state.agent, '/api/auth/reset-password', {
            token: resetToken,
            password: 'Another!SecurePassword11',
        }).expect(400);
        await state.agent.get('/api/admin/users').expect(401);

        const login = request.agent(state.app);
        await post(login, '/api/auth/login', {
            email: 'admin@example.test',
            password: 'New!SecurePassword10',
        }).expect(200);
    } finally {
        await state.database.end();
    }
});

test('registration modes enforce open verification and single-use invitations', async () => {
    const state = await fixture();
    try {
        await createAdmin(state);
        await put(state.agent, '/api/admin/settings', { registrationMode: 'OPEN' }).expect(200);
        await post(state.agent, '/api/auth/register', {
            fullName: 'Open Member',
            email: 'open@example.test',
            password: 'Strong!OpenPassword9',
        }).expect(202);
        let token = new URL(state.sentMail.at(-1).url).searchParams.get('token');
        const verifiedOpen = await post(state.agent, '/api/auth/verify-email', { token }).expect(200);
        assert.equal(verifiedOpen.body.role, 'MEMBER');

        await put(state.agent, '/api/admin/settings', { registrationMode: 'INVITATION_ONLY' }).expect(200);
        await post(state.agent, '/api/auth/register', {
            fullName: 'No Invite',
            email: 'no-invite@example.test',
            password: 'Strong!InvitePassword9',
        }).expect(403);
        const invitation = await post(state.agent, '/api/admin/invitations', {
            maxUses: 1,
            expiresInDays: 7,
        }).expect(201);
        await post(state.agent, '/api/auth/register', {
            fullName: 'Invited Member',
            email: 'invited@example.test',
            password: 'Strong!InvitePassword9',
            invitationCode: invitation.body.code,
        }).expect(202);
        token = new URL(state.sentMail.at(-1).url).searchParams.get('token');
        const verifiedInvite = await post(state.agent, '/api/auth/verify-email', { token }).expect(200);
        assert.equal(verifiedInvite.body.role, 'MEMBER');
        await post(state.agent, '/api/auth/register', {
            fullName: 'Reused Invite',
            email: 'reused@example.test',
            password: 'Strong!InvitePassword9',
            invitationCode: invitation.body.code,
        }).expect(403);
    } finally {
        await state.database.end();
    }
});

test('failed sign-ins are monitored and locked after repeated attempts', async () => {
    const state = await fixture();
    try {
        await createAdmin(state);
        for (let attempt = 0; attempt < 8; attempt += 1) {
            await post(state.agent, '/api/auth/login', {
                email: 'admin@example.test',
                password: 'Incorrect!Password9',
            }).expect(401);
        }
        await post(state.agent, '/api/auth/login', {
            email: 'admin@example.test',
            password: 'Incorrect!Password9',
        }).expect(429);
        const attempts = await state.database.query(
            'SELECT email_hash, COUNT(*)::INTEGER AS count FROM auth_attempts GROUP BY email_hash'
        );
        assert.equal(Number(attempts.rows[0].count), 8);
        assert.notEqual(attempts.rows[0].email_hash, 'admin@example.test');
    } finally {
        await state.database.end();
    }
});

test('suspension revokes member sessions and the last administrator cannot be removed', async () => {
    const state = await fixture();
    try {
        await createAdmin(state);
        const admin = (await state.database.query(
            'SELECT id FROM auth_users WHERE email = $1',
            ['admin@example.test']
        )).rows[0];
        await patch(state.agent, `/api/admin/users/${admin.id}`, { action: 'suspend' }).expect(409);
        await patch(state.agent, `/api/admin/users/${admin.id}`, { action: 'set_role', role: 'MEMBER' }).expect(409);
        await state.agent.delete(`/api/admin/users/${admin.id}`)
            .set('Origin', appOrigin)
            .set('X-CSRF-Token', await csrfToken(state.agent))
            .expect(409);

        await registerMember(state);
        const member = (await state.database.query(
            'SELECT id FROM auth_users WHERE email = $1',
            ['member@example.test']
        )).rows[0];
        await patch(state.agent, `/api/admin/users/${member.id}`, { action: 'approve' }).expect(200);
        const memberAgent = request.agent(state.app);
        await post(memberAgent, '/api/auth/login', {
            email: 'member@example.test',
            password: 'Strong!MemberPassword9',
        }).expect(200);
        await patch(state.agent, `/api/admin/users/${member.id}`, { action: 'suspend' }).expect(200);
        const revokedSession = await memberAgent.get('/api/auth/me').expect(200);
        assert.equal(revokedSession.body.user, null);
        await post(request.agent(state.app), '/api/auth/login', {
            email: 'member@example.test',
            password: 'Strong!MemberPassword9',
        }).expect(401);
    } finally {
        await state.database.end();
    }
});

test('initial admin setup is secret-gated and one-time', async () => {
    const state = await fixture();
    try {
        const csrf = await csrfToken(state.agent);
        await state.agent.post('/api/setup/initial-admin')
            .set('Origin', appOrigin)
            .set('X-CSRF-Token', csrf)
            .set('X-Setup-Token', 'wrong-secret')
            .send({ fullName: 'Attacker', email: 'attacker@example.test', password: 'Strong!Password9' })
            .expect(404);
        await createAdmin(state);
        const secondToken = await csrfToken(state.agent);
        await state.agent.post('/api/setup/initial-admin')
            .set('Origin', appOrigin)
            .set('X-CSRF-Token', secondToken)
            .set('X-Setup-Token', setupToken)
            .send({ fullName: 'Second Admin', email: 'second@example.test', password: 'Strong!Password9' })
            .expect(410);
    } finally {
        await state.database.end();
    }
});

test('private web routes block anonymous and pending users and enforce administrator pages', async () => {
    const memoryDb = newDb();
    const { Pool } = memoryDb.adapters.createPg();
    const database = new Pool();
    const distDirectory = await mkdtemp(path.join(tmpdir(), 'private-web-app-'));
    const sentMail = [];
    const mailer = {
        configured: true,
        sendVerification: async data => sentMail.push({ purpose: 'verify', ...data }),
        sendPasswordReset: async data => sentMail.push({ purpose: 'reset', ...data }),
    };
    try {
        await database.query(schema);
        await writeFile(path.join(distDirectory, 'index.html'), '<!doctype html><title>private-shell</title>');
        const app = createPrivateWebApp({
            database,
            mailer,
            appOrigin,
            secureCookies: false,
            setupToken,
            rateLimitHandler: (_request, _response, next) => next(),
            distDirectory,
        });
        const state = { app, database, sentMail, agent: request.agent(app) };

        await state.agent.get('/analysis').expect(303).expect('location', '/login');
        await state.agent.get('/index.html').expect(303).expect('location', '/login');
        await state.agent.get('/login').expect(200).expect(/private-shell/);

        await createAdmin(state);
        const memberAgent = request.agent(app);
        await post(memberAgent, '/api/auth/register', {
            fullName: 'Sample Member',
            email: 'member@example.test',
            password: 'Strong!MemberPassword9',
        }).expect(202);
        const verificationToken = new URL(sentMail.at(-1).url).searchParams.get('token');
        await post(memberAgent, '/api/auth/verify-email', { token: verificationToken }).expect(200);
        await post(memberAgent, '/api/auth/login', {
            email: 'member@example.test',
            password: 'Strong!MemberPassword9',
        }).expect(200);
        await memberAgent.get('/analysis').expect(303).expect('location', '/pending');
        await memberAgent.get('/pending').expect(200).expect(/private-shell/);

        const users = await state.agent.get('/api/admin/users').expect(200);
        const member = users.body.users.find(user => user.email === 'member@example.test');
        await patch(state.agent, `/api/admin/users/${member.id}`, { action: 'approve' }).expect(200);
        await memberAgent.get('/analysis').expect(200).expect(/private-shell/);
        await memberAgent.get('/admin').expect(303).expect('location', '/access-denied');
    } finally {
        await database.end();
        await rm(distDirectory, { recursive: true, force: true });
    }
});
