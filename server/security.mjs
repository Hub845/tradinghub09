import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import argon2 from 'argon2';

const ARGON_OPTIONS = {
    type: argon2.argon2id,
    memoryCost: 19456,
    timeCost: 2,
    parallelism: 1,
};

export const generateOpaqueToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

export const hashOpaqueToken = token => createHash('sha256').update(token).digest('hex');

export const safeStringEqual = (left, right) => {
    if (typeof left !== 'string' || typeof right !== 'string') return false;
    const leftBuffer = Buffer.from(left);
    const rightBuffer = Buffer.from(right);
    return leftBuffer.length === rightBuffer.length && timingSafeEqual(leftBuffer, rightBuffer);
};

export const normalizeEmail = value => String(value || '').trim().toLowerCase();

export const validateEmail = value =>
    typeof value === 'string' &&
    value.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);

export const validatePassword = value => {
    if (typeof value !== 'string' || value.length < 12 || value.length > 128) {
        return 'Password must be 12–128 characters.';
    }
    if (!/[a-z]/.test(value) || !/[A-Z]/.test(value) || !/\d/.test(value) || !/[^A-Za-z0-9]/.test(value)) {
        return 'Use uppercase and lowercase letters, a number, and a symbol.';
    }
    return null;
};

export const hashPassword = password => argon2.hash(password, ARGON_OPTIONS);

export const verifyPassword = (hash, password) => argon2.verify(hash, password);
