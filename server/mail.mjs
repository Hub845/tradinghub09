import nodemailer from 'nodemailer';

const requiredVariables = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASSWORD', 'MAIL_FROM'];

export const createMailer = (environment = process.env) => {
    const configured = requiredVariables.every(name => Boolean(environment[name]));
    if (!configured) {
        return {
            configured: false,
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
        sendVerification: ({ email, fullName, url }) =>
            transport.sendMail({
                from: environment.MAIL_FROM,
                to: email,
                subject: 'Verify your Deriv Analysis Tool account',
                text: `Hello ${fullName}, verify your account: ${url}`,
                html: `<p>Hello ${escapeHtml(fullName)},</p><p><a href="${escapeHtml(url)}">Verify your email address</a></p>`,
            }),
        sendPasswordReset: ({ email, fullName, url }) =>
            transport.sendMail({
                from: environment.MAIL_FROM,
                to: email,
                subject: 'Reset your Deriv Analysis Tool password',
                text: `Hello ${fullName}, reset your password: ${url}`,
                html: `<p>Hello ${escapeHtml(fullName)},</p><p><a href="${escapeHtml(url)}">Reset your password</a></p>`,
            }),
    };
};

const escapeHtml = value =>
    String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;',
    })[character]);
