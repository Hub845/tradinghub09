import nodemailer from 'nodemailer';

const requiredSmtpVariables = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'MAIL_FROM'];

const escapeHtml = value =>
    String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    })[character]);

const createResendMailer = (environment, apiKey) => {
    const from = environment.RESEND_FROM_EMAIL || 'Deriv Intelligence <onboarding@resend.dev>';

    const send = async ({ email, fullName, url, subject, actionLabel }) => {
        const response = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${apiKey}`,
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                from,
                to: [email],
                subject,
                text: `Hello ${fullName}, ${actionLabel.toLowerCase()}: ${url}`,
                html: `<p>Hello ${escapeHtml(fullName)},</p><p><a href="${escapeHtml(url)}">${actionLabel}</a></p>`,
            }),
            signal: AbortSignal.timeout(15000),
        });

        const result = await response.json().catch(() => ({}));
        if (!response.ok) {
            const detail = typeof result.message === 'string' ? result.message : 'Resend rejected the email request.';
            throw new Error(`Resend API error (${response.status}): ${detail}`);
        }
        return result;
    };

    return {
        configured: true,
        provider: 'resend',
        sendVerification: details => send({
            ...details,
            subject: 'Verify your Deriv Intelligence account',
            actionLabel: 'Verify your email address',
        }),
        sendPasswordReset: details => send({
            ...details,
            subject: 'Reset your Deriv Intelligence password',
            actionLabel: 'Reset your password',
        }),
    };
};

export const createMailer = (environment = process.env) => {
    // Prefer Resend's HTTPS API when configured. This avoids outbound SMTP port
    // restrictions on hosting platforms such as Render's Free web services.
    if (environment.RESEND_API_KEY) {
        return createResendMailer(environment, environment.RESEND_API_KEY);
    }

    const configured = requiredSmtpVariables.every(name => Boolean(environment[name]));
    if (!configured) {
        return {
            configured: false,
            provider: null,
            sendVerification: async () => {
                throw new Error('Email delivery is not configured.');
            },
            sendPasswordReset: async () => {
                throw new Error('Email delivery is not configured.');
            },
        };
    }

    const port = Number(environment.SMTP_PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('SMTP_PORT must be a valid TCP port.');
    }
    const transport = nodemailer.createTransport({
        host: environment.SMTP_HOST,
        port,
        secure: port === 465,
        requireTLS: port !== 465,
        auth: {
            user: environment.SMTP_USER,
            pass: environment.SMTP_PASSWORD,
        },
    });

    return {
        configured: true,
        provider: 'smtp',
        sendVerification: ({ email, fullName, url }) =>
            transport.sendMail({
                from: environment.MAIL_FROM,
                to: email,
                subject: 'Verify your Deriv Intelligence account',
                text: `Hello ${fullName}, verify your account: ${url}`,
                html: `<p>Hello ${escapeHtml(fullName)},</p><p><a href="${escapeHtml(url)}">Verify your email address</a></p>`,
            }),
        sendPasswordReset: ({ email, fullName, url }) =>
            transport.sendMail({
                from: environment.MAIL_FROM,
                to: email,
                subject: 'Reset your Deriv Intelligence password',
                text: `Hello ${fullName}, reset your password: ${url}`,
                html: `<p>Hello ${escapeHtml(fullName)},</p><p><a href="${escapeHtml(url)}">Reset your password</a></p>`,
            }),
    };
};
