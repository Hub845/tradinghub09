import 'dotenv/config';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pool } from 'pg';
import { createPrivateWebApp } from './private-web-app.mjs';
import { createMailer } from './mail.mjs';

const directory = path.dirname(fileURLToPath(import.meta.url));
const projectRoot = path.resolve(directory, '..');
const production = process.env.NODE_ENV === 'production';
const appOrigin = process.env.APP_ORIGIN || process.env.RENDER_EXTERNAL_URL || 'http://localhost:4003';
const setupToken = process.env.INITIAL_ADMIN_SETUP_TOKEN || '';
const start = async () => {
    if (!process.env.DATABASE_URL) {
        throw new Error('DATABASE_URL is required; private authentication fails closed without a database.');
    }
    const parsedOrigin = new URL(appOrigin);
    if (production && parsedOrigin.protocol !== 'https:') {
        throw new Error('APP_ORIGIN must use HTTPS in production.');
    }
    const mailer = createMailer();
    if (production && !mailer.configured) {
        throw new Error('Configure RESEND_API_KEY or SMTP settings in production so account verification and recovery work.');
    }

    // Keep TLS enabled in production. Render's internal PostgreSQL endpoint may use
    // a self-signed certificate, so allow an explicit deployment override while
    // retaining strict certificate verification by default.
    const databaseSslRejectUnauthorized = process.env.DATABASE_SSL_REJECT_UNAUTHORIZED !== 'false';
    const database = new Pool({
        connectionString: process.env.DATABASE_URL,
        ssl: production ? { rejectUnauthorized: databaseSslRejectUnauthorized } : undefined,
        max: Number(process.env.DB_POOL_SIZE) || 10,
        connectionTimeoutMillis: 10000,
        idleTimeoutMillis: 30000,
    });
    database.on('error', () => {
        console.error('Authentication database connection failed.');
    });

    try {
        await database.query('SELECT 1');
        const schema = await readFile(path.join(directory, 'schema.sql'), 'utf8');
        await database.query(schema);
        const cleanupAuthenticationData = async () => {
            await Promise.all([
                database.query(
                    `DELETE FROM auth_sessions
                     WHERE expires_at <= NOW() OR last_seen_at <= NOW() - INTERVAL '30 minutes'`
                ),
                database.query(`DELETE FROM auth_tokens WHERE expires_at <= NOW()`),
                database.query(`DELETE FROM auth_attempts WHERE created_at < NOW() - INTERVAL '30 days'`),
                database.query(`DELETE FROM auth_events WHERE created_at < NOW() - INTERVAL '90 days'`),
            ]);
        };
        await cleanupAuthenticationData();
        const admins = await database.query(`SELECT COUNT(*)::INTEGER AS count FROM auth_users WHERE role = 'ADMIN'`);
        if (Number(admins.rows[0].count) === 0 && setupToken.length < 32) {
            throw new Error('Set a one-time INITIAL_ADMIN_SETUP_TOKEN (at least 32 characters) before starting.');
        }

        const app = createPrivateWebApp({
            database,
            mailer,
            appOrigin,
            secureCookies: production,
            setupToken,
            distDirectory: path.join(projectRoot, 'dist'),
        });

        const port = production ? Number(process.env.PORT || 3000) : Number(process.env.AUTH_PORT || 4004);
        const server = app.listen(port, production ? '0.0.0.0' : '127.0.0.1', () => {
            console.info(`Private authentication service listening on port ${port}.`);
        });
        const cleanupTimer = setInterval(() => {
            void cleanupAuthenticationData().catch(() => {
                console.error('Authentication data retention job failed.');
            });
        }, 60 * 60 * 1000);
        cleanupTimer.unref();
        const shutdown = async () => {
            clearInterval(cleanupTimer);
            server.close(async () => {
                await database.end();
                process.exit(0);
            });
        };
        process.once('SIGINT', shutdown);
        process.once('SIGTERM', shutdown);
    } catch (error) {
        await database.end();
        throw error;
    }
};

start().catch(error => {
    console.error(error.message || 'Authentication service failed.');
    process.exitCode = 1;
});
