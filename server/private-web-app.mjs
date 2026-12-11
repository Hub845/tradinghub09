import express from 'express';
import path from 'node:path';
import { createAuthApp } from './app.mjs';

const publicPagePaths = new Set([
    '/login',
    '/register',
    '/resend-verification',
    '/verify-email',
    '/forgot-password',
    '/reset-password',
    '/access-denied',
    '/setup',
]);

export const createPrivateWebApp = ({
    database,
    mailer,
    appOrigin,
    secureCookies,
    setupToken,
    rateLimitHandler,
    distDirectory,
}) => {
    if (!distDirectory) throw new Error('A production build directory is required.');
    const app = createAuthApp({
        database,
        mailer,
        appOrigin,
        secureCookies,
        setupToken,
        rateLimitHandler,
    });
    const indexPath = path.join(distDirectory, 'index.html');
    const staticAssets = express.static(distDirectory, {
        index: false,
        fallthrough: true,
        dotfiles: 'deny',
        setHeaders: response => response.setHeader('Cache-Control', 'public, max-age=3600'),
    });

    app.use((request, response, next) => {
        if (request.path === '/index.html') {
            next();
            return;
        }
        staticAssets(request, response, next);
    });

    app.get(/.*/, async (request, response, next) => {
        try {
            if (publicPagePaths.has(request.path)) {
                response.setHeader('Cache-Control', 'no-store');
                response.sendFile(indexPath);
                return;
            }
            const session = await app.locals.auth.sessionFromRequest(request);
            if (!session) {
                response.redirect(303, '/login');
                return;
            }
            if (session.user.role === 'PENDING') {
                if (request.path === '/pending') {
                    response.setHeader('Cache-Control', 'no-store');
                    response.sendFile(indexPath);
                    return;
                }
                response.redirect(303, '/pending');
                return;
            }
            if (session.user.role === 'SUSPENDED' || session.user.role === 'REJECTED') {
                response.redirect(303, '/access-denied');
                return;
            }
            if (
                (request.path === '/admin' || request.path.startsWith('/admin/')) &&
                session.user.role !== 'ADMIN'
            ) {
                response.redirect(303, '/access-denied');
                return;
            }
            response.setHeader('Cache-Control', 'no-store');
            response.sendFile(indexPath);
        } catch (error) {
            next(error);
        }
    });

    app.use((error, _request, response, _next) => {
        if (response.headersSent) return;
        response.status(500).json({ error: 'The request could not be completed.' });
    });
    return app;
};
