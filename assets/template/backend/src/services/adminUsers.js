import { ConflictError, NotFoundError, ValidationError } from '../db/errors.js';
import { ROLES } from './access.js';
import { optionalString, parseExpiry } from './validation.js';

const MAX_NAME = 120;

/**
 * The list page's own page size, distinct from — and smaller than — the
 * repository's general 100-row cap. Keeping it under that cap by more than
 * one leaves room for the "ask for one extra" trick below to always fit
 * inside the repository's own clamp, so `hasMore` is never wrong at the edge.
 */
const MAX_LIST_PAGE_SIZE = 90;
const DEFAULT_LIST_PAGE_SIZE = 50;

/** Statuses an administrator may set by hand. `invited` is only ever the result of inviting. */
const SETTABLE_STATUSES = ['active', 'disabled'];

/** `?twoStep=` on the list. */
const TWO_STEP_FILTERS = ['on', 'required', 'off'];

const emailOf = (user) => user.identities.find((identity) => identity.provider === 'email')?.subject;

/** An administrator who can sign in: the kind there must always be one of. */
const isWorkingAdmin = (user, now) =>
  user.role === 'admin' && user.status === 'active' && !(user.expiresAt && new Date(user.expiresAt) <= now);

/**
 * Administering staff accounts. Who may is the route's question (users.manage,
 * administrators only); this file holds the rules that apply even to them:
 *
 *  - Nobody changes their own role, status or end date, or deletes themselves (409).
 *  - The last working administrator cannot be demoted, disabled, given an end
 *    date or deleted (409): somebody must always be able to manage the rest.
 *
 * @param {object} deps
 * @param {any} deps.users
 * @param {any} deps.accounts the accounts service, for sending links
 * @param {any} deps.authTokens the one-time links repository, cleared on delete
 * @param {any} deps.twoStep the two-step service, for an administrator's reset
 * @param {() => Date} [deps.now]
 */
export function createAdminUsersService({ users, accounts, authTokens, twoStep, now = () => new Date() }) {
  /** One row of the users page. */
  const present = (user) => ({
    id: user.id,
    name: user.name,
    email: emailOf(user),
    status: user.status,
    expiresAt: user.expiresAt,
    role: user.role,
    twoStep: { enabled: user.twoStep?.enabled === true, required: user.twoStepRequired === true },
  });

  /** Refuses a change that would leave nobody able to sign in as an administrator. */
  const keepAnAdmin = async (user) => {
    if (!isWorkingAdmin(user, now())) return;
    if ((await users.countActiveAdmins(now())) <= 1) {
      throw new ConflictError(`${user.name} is the last active administrator`);
    }
  };

  return {
    /** Resolves a user for an admin request; 404 when there is none. */
    async load(id) {
      const user = await users.findById(id);
      if (!user) throw new NotFoundError('no such user');
      return user;
    },

    /**
     * A page of staff, optionally narrowed by role, and by name and/or address
     * (case-insensitive "contains"; all must match when several are given).
     *
     * `hasMore` is answered by asking the repository for one row more than
     * the page holds: if that extra row comes back, there is a next page.
     */
    async list({ limit, skip, name, email, role, twoStep: twoStepFilter } = {}) {
      if (role !== undefined && !ROLES.includes(role)) throw new ValidationError(`role must be one of ${ROLES.join(', ')}`);
      if (twoStepFilter !== undefined && !TWO_STEP_FILTERS.includes(twoStepFilter)) {
        throw new ValidationError(`twoStep must be one of ${TWO_STEP_FILTERS.join(', ')}`);
      }
      const pageSize = Math.min(
        Number.isInteger(limit) && limit > 0 ? limit : DEFAULT_LIST_PAGE_SIZE,
        MAX_LIST_PAGE_SIZE,
      );

      // on: two-step enabled; required: not enabled but must be (the policy, or their own flag); off: the rest.
      let twoStepWhere = {};
      if (twoStepFilter === 'on') twoStepWhere = { twoStepEnabled: true };
      else if (twoStepFilter) {
        const all = (await twoStep.policy()) === 'all';
        if (twoStepFilter === 'off' && all) return { users: [], hasMore: false };
        twoStepWhere = { twoStepEnabled: false, ...(all ? {} : { twoStepRequired: twoStepFilter === 'required' }) };
      }

      const found = await users.list({ role, ...twoStepWhere, limit: pageSize + 1, skip, name, email });
      const hasMore = found.length > pageSize;
      return { users: found.slice(0, pageSize).map(present), hasMore };
    },

    read: (user) => ({ user: present(user) }),

    /** Name, address, status, end date, role and twoStepRequired. Nothing else is patchable, whatever the body says. */
    async update(user, input, actor) {
      const changes = {};

      const name = optionalString(input?.name, 'name', { max: MAX_NAME });
      if (name !== undefined) {
        if (name.length === 0) throw new ValidationError('name is required');
        changes.name = name;
      }

      // Kept apart from `changes`: it lives inside `identities`, not as a
      // top-level field, so it takes its own repository call.
      let email;
      if (input?.email !== undefined) {
        email = optionalString(input.email, 'email', { max: 254 })?.toLowerCase();
        if (!email || !email.includes('@')) throw new ValidationError('email is not a valid address');
      }

      if (input?.status !== undefined) {
        if (!SETTABLE_STATUSES.includes(input.status)) {
          throw new ValidationError(`status must be one of ${SETTABLE_STATUSES.join(', ')}`);
        }
        if (user.status === 'invited' && input.status === 'active') {
          // Activating by hand would skip the one step that gives them a password.
          throw new ValidationError('an invited account is activated by the person choosing a password');
        }
        changes.status = input.status;
      }

      if (input?.expiresAt !== undefined) changes.expiresAt = parseExpiry(input.expiresAt);

      if (input?.role !== undefined) {
        if (!ROLES.includes(input.role)) throw new ValidationError(`role must be one of ${ROLES.join(', ')}`);
        changes.role = input.role;
      }

      if (input?.twoStepRequired !== undefined) {
        if (typeof input.twoStepRequired !== 'boolean') throw new ValidationError('twoStepRequired must be true or false');
        changes.twoStepRequired = input.twoStepRequired;
      }

      if (Object.keys(changes).length === 0 && email === undefined) {
        throw new ValidationError('nothing to change');
      }

      // Locking yourself out is the commonest support request there is.
      if (user.id === actor.id) {
        if (changes.role !== undefined && changes.role !== user.role) throw new ConflictError('you cannot change your own role');
        if (changes.status !== undefined && changes.status !== user.status) throw new ConflictError('you cannot change your own status');
        if (changes.expiresAt) throw new ConflictError('you cannot set an end date on your own account');
      }

      // An end date, even a future one, ends their access then.
      if ((changes.role !== undefined && changes.role !== 'admin') || changes.status === 'disabled' || changes.expiresAt) {
        await keepAnAdmin(user);
      }

      // Enabling a disabled account is not flipping a flag back: it puts them
      // back to `invited` and emails a link, so the person chooses a fresh
      // password. What worked before the account was switched off does not.
      const enabling = user.status === 'disabled' && changes.status === 'active';
      if (enabling) delete changes.status;

      let updated = user;
      if (Object.keys(changes).length > 0) updated = await users.update(user.id, changes);

      if (email !== undefined) {
        try {
          updated = await users.setEmail(updated.id, email);
        } catch (error) {
          if (error instanceof ConflictError) throw new ConflictError(`${email} already has an account`);
          throw error;
        }

        // The invitation already sent went to whatever address was here
        // before. Sending it again is the only way to reach the corrected
        // one, and it retires the old link on the way.
        if (updated.status === 'invited') {
          const { invitationSent } = await accounts.resendInvitation(updated, actor);
          return { user: present(updated), invitationSent };
        }

        // Otherwise there is nothing to send, but a reset link already in
        // flight was addressed to the old owner of that mailbox, not this one.
        await accounts.revokeLinks(updated.id);
      }

      if (!enabling) return { user: present(updated) };

      updated = await users.reinvite(user.id);
      const invitationSent = await accounts.sendInvitationTo(updated, actor.id);
      return { user: present(updated), invitationSent };
    },

    /**
     * Deletes the account. Disabling is the reversible way to stop someone
     * signing in; this is for when the account should not exist. The activity
     * log keeps the name it recorded: history outlives the account.
     */
    async remove(user, actor) {
      if (user.id === actor.id) throw new ConflictError('you cannot delete your own account');
      await keepAnAdmin(user);

      if (!(await users.remove(user.id))) throw new NotFoundError('no such user');
      await authTokens.removeAll(user.id);

      return { id: user.id, deleted: true };
    },

    /** Turns their two-step login off; they set it up again at their next sign-in if it is required. */
    async resetTwoStep(user) {
      return { user: present(await twoStep.reset(user.id)) };
    },

    resendInvitation: (user, actor) => accounts.resendInvitation(user, actor),

    async sendReset(user, actor) {
      if (user.status === 'disabled') {
        throw new ValidationError('that account is disabled — enable it before sending a reset');
      }
      return accounts.sendPasswordReset(user, actor);
    },
  };
}
