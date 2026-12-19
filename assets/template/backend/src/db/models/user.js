import { Schema } from 'mongoose';
import { ROLES } from '../../services/access.js';
import { stripInternals } from './stripInternals.js';

/**
 * `invited` is an account that exists but has never been used: it carries no
 * passwordHash, so it cannot sign in until the invitation is redeemed.
 */
export const USER_STATUSES = ['active', 'disabled', 'invited'];

/**
 * How a person proves who they are. Email plus a password is the only method
 * today; another provider ('google', 'username', ...) is a new entry here, not
 * a schema change elsewhere. The user's id is the ObjectId, never the email.
 */
const identitySchema = new Schema(
  {
    provider: { type: String, required: true, enum: ['email'] },
    /** Provider-specific handle: the email address for provider 'email'. */
    subject: { type: String, required: true, trim: true },
    /** Only set for password-backed providers. Never selected by default. */
    passwordHash: { type: String, select: false },
  },
  { _id: false, strict: 'throw' },
);

/**
 * Two-step login with an authenticator app. The secrets are sealed
 * (services/secretBox.js) and, like the password hash, never selected unless
 * asked for. Backup codes are kept only as SHA-256 hex, each removed once used.
 */
const twoStepSchema = new Schema(
  {
    enabled: { type: Boolean, default: false },
    enabledAt: { type: Date, default: null },
    secret: { type: String, select: false },
    /** Set up but not yet confirmed with a code; replaced on every new setup. */
    pendingSecret: { type: String, select: false },
    backupCodes: { type: [String], select: false, default: undefined },
    /** The last time step whose code was accepted: no code is accepted twice. */
    lastStep: { type: Number, select: false },
  },
  { _id: false, strict: 'throw' },
);

export const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true },
    status: { type: String, required: true, enum: USER_STATUSES, default: 'active' },
    /**
     * Optional. Checked at sign-in only — there is no scheduler here, so
     * nothing runs at the moment it passes. Clearing it restores access.
     */
    expiresAt: { type: Date, default: null },
    identities: {
      type: [identitySchema],
      required: true,
      validate: [(value) => value.length > 0, 'a user needs at least one identity'],
    },
    role: { type: String, required: true, enum: ROLES },
    twoStep: { type: twoStepSchema, default: () => ({}) },
    /** Must use two-step login even when the policy is `selected`. */
    twoStepRequired: { type: Boolean, default: false },
  },
  {
    strict: 'throw',
    timestamps: true,
    collection: 'users',
    toJSON: { virtuals: false, transform: stripInternals },
    toObject: { virtuals: false, transform: stripInternals },
  },
);

// One account per identity, e.g. an email address cannot be registered twice.
userSchema.index({ 'identities.provider': 1, 'identities.subject': 1 }, { unique: true });
// "Who are the administrators", for the last-administrator rule, and the role filter.
userSchema.index({ role: 1, status: 1 });
