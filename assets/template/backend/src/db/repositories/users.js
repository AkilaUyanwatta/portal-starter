import { isValidObjectId, trusted } from 'mongoose';
import { mapDbError } from '../errors.js';

const READ_TIMEOUT_MS = 3_000; // a login that cannot read in 3s should fail, not hang
const WRITE_TIMEOUT_MS = 5_000; // account creation is rare and may pay for majority acknowledgement

/**
 * Makes a string safe to drop into `$regex`. Without this, a filter value is a
 * pattern the caller writes, not text they are searching for — `a.b` would
 * match "axb", and a crafted value could make the match pathologically slow.
 */
const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * A case-insensitive "contains", as a plain (untrusted) clause. The caller
 * wraps the value it is assigned to in `trusted()` — once, at the point it
 * joins the query — rather than this wrapping itself and risking two nested
 * trusted() marks where one would do.
 */
const contains = (value) => ({ $regex: escapeRegExp(value), $options: 'i' });

/** The fields `withSecrets` adds: the password hash and the two-step secrets, hidden by the schema otherwise. */
const SECRET_FIELDS = '+identities.passwordHash +twoStep.secret +twoStep.pendingSecret +twoStep.backupCodes +twoStep.lastStep';

/**
 * Documents leave the data layer as plain objects in the shape the services
 * expect. Anything the database holds that is not mapped here simply does not
 * reach the API, and a document missing a field shows up as undefined at the
 * boundary rather than deep inside a route.
 */
const toUser = (doc, { withSecrets = false } = {}) =>
  doc && {
    id: String(doc._id),
    name: doc.name,
    status: doc.status,
    expiresAt: doc.expiresAt ?? null,
    identities: (doc.identities ?? []).map((identity) => ({
      provider: identity.provider,
      subject: identity.subject,
      ...(withSecrets ? { passwordHash: identity.passwordHash } : {}),
    })),
    role: doc.role,
    twoStepRequired: doc.twoStepRequired === true,
    twoStep: {
      enabled: doc.twoStep?.enabled === true,
      enabledAt: doc.twoStep?.enabledAt ?? null,
      ...(withSecrets
        ? {
            secret: doc.twoStep?.secret ?? null,
            pendingSecret: doc.twoStep?.pendingSecret ?? null,
            backupCodes: doc.twoStep?.backupCodes ?? [],
            lastStep: doc.twoStep?.lastStep ?? null,
          }
        : {}),
    },
  };

export function createUsersRepository({ User }) {
  return {
    /**
     * Looks a user up by one of their identities. `withSecrets` additionally
     * selects the password hash and two-step secrets, which the schema hides by default.
     */
    async findByIdentity({ provider, subject }, { withSecrets = false } = {}) {
      // Nothing but a string can identify a user. Checked here as well as in
      // the service because trusted() below suspends sanitizeFilter for the
      // whole subtree, values included: an object arriving as `subject` would
      // otherwise reach MongoDB as an operator.
      if (typeof provider !== 'string' || typeof subject !== 'string') return null;

      // trusted() marks the $elemMatch as ours rather than something that came
      // out of a request body; without it sanitizeFilter rewrites the operator
      // into a literal and the query matches nothing.
      const query = User.findOne({
        identities: trusted({ $elemMatch: { provider, subject } }),
      })
        .maxTimeMS(READ_TIMEOUT_MS)
        .lean();

      if (withSecrets) query.select(SECRET_FIELDS);

      return toUser(await query.exec(), { withSecrets });
    },

    async findById(id, { withSecrets = false } = {}) {
      if (!isValidObjectId(id)) return null;

      const query = User.findById(id).maxTimeMS(READ_TIMEOUT_MS).lean();
      if (withSecrets) query.select(SECRET_FIELDS);
      return toUser(await query.exec(), { withSecrets });
    },

    /**
     * Staff by name, optionally narrowed by role, two-step enabled and
     * required flags, name and address (all must match). Always bounded: an admin list is never allowed to be unbounded.
     */
    async list({ role, twoStepEnabled, twoStepRequired, limit = 50, skip = 0, name, email } = {}) {
      const page = {
        limit: Math.min(Number.isInteger(limit) && limit > 0 ? limit : 50, 100),
        skip: Number.isInteger(skip) && skip > 0 ? skip : 0,
      };

      const clauses = [];
      if (typeof role === 'string') clauses.push({ role });
      // `!== true` rather than `false`: an account that never had the field reads as off.
      if (typeof twoStepEnabled === 'boolean') {
        clauses.push({ 'twoStep.enabled': twoStepEnabled ? true : trusted({ $ne: true }) });
      }
      if (typeof twoStepRequired === 'boolean') {
        clauses.push({ twoStepRequired: twoStepRequired ? true : trusted({ $ne: true }) });
      }
      if (typeof name === 'string' && name.trim()) {
        clauses.push({ name: trusted(contains(name.trim())) });
      }
      if (typeof email === 'string' && email.trim()) {
        // The address lives inside the identities array, not as a top-level
        // field, so this is an $elemMatch rather than a plain path filter.
        clauses.push({
          identities: trusted({ $elemMatch: { provider: 'email', subject: contains(email.trim()) } }),
        });
      }
      const filter = clauses.length > 0 ? { $and: clauses } : {};

      const docs = await User.find(filter)
        .sort({ name: 1 })
        .skip(page.skip)
        .limit(page.limit)
        .maxTimeMS(READ_TIMEOUT_MS)
        .lean()
        .exec();
      return docs.map((doc) => toUser(doc));
    },

    /** Top-level fields only (name, status, end date, role, twoStepRequired): the service has whitelisted them. */
    async update(id, fields) {
      if (!isValidObjectId(id)) return null;

      try {
        const doc = await User.findOneAndUpdate(
          { _id: id },
          { $set: fields },
          { returnDocument: 'after', runValidators: true, maxTimeMS: WRITE_TIMEOUT_MS },
        ).exec();
        return doc ? this.findById(doc._id) : null;
      } catch (error) {
        throw mapDbError(error);
      }
    },

    /**
     * Changes the address on the one email identity every user has. A
     * collision with somebody else's address surfaces as the same
     * ConflictError the unique index gives `create`.
     */
    async setEmail(id, email) {
      if (!isValidObjectId(id)) return null;

      try {
        const doc = await User.findOneAndUpdate(
          { _id: id, 'identities.provider': 'email' },
          { $set: { 'identities.$.subject': email } },
          { returnDocument: 'after', runValidators: true, maxTimeMS: WRITE_TIMEOUT_MS },
        ).exec();
        return doc ? this.findById(doc._id) : null;
      } catch (error) {
        throw mapDbError(error);
      }
    },

    /**
     * Deletes the account. Returns whether one was there.
     *
     * Nothing that merely *mentions* the person is touched: the activity log
     * keeps the name it recorded. That is history, and history should outlive the account.
     */
    async remove(id) {
      if (!isValidObjectId(id)) return false;

      try {
        const result = await User.deleteOne({ _id: id }, { maxTimeMS: WRITE_TIMEOUT_MS }).exec();
        return result.deletedCount > 0;
      } catch (error) {
        throw mapDbError(error);
      }
    },

    /**
     * Puts an account back to `invited`: no password, cannot sign in, until the
     * person chooses a new one from a fresh link. This is what "enable" means
     * for a disabled account — a password that worked before the account was
     * switched off should not silently work again.
     */
    async reinvite(id) {
      if (!isValidObjectId(id)) return null;

      try {
        const doc = await User.findOneAndUpdate(
          { _id: id },
          {
            $set: { status: 'invited' },
            // $[] is every identity: there is one today, and a future login
            // method should not keep a stale credential either.
            $unset: { 'identities.$[].passwordHash': '' },
          },
          { returnDocument: 'after', maxTimeMS: WRITE_TIMEOUT_MS },
        ).exec();
        return doc ? this.findById(doc._id) : null;
      } catch (error) {
        throw mapDbError(error);
      }
    },

    /**
     * How many administrators can actually sign in: active and not past an
     * end date. Losing the last *working* admin is the lock-out this guards.
     */
    async countActiveAdmins(now = new Date()) {
      return User.countDocuments({
        role: 'admin',
        status: 'active',
        $or: [{ expiresAt: null }, { expiresAt: trusted({ $gt: now }) }],
      })
        .maxTimeMS(READ_TIMEOUT_MS)
        .exec();
    },

    /**
     * Changes two-step fields: each key of `changes` is set, or removed when
     * null (turning it off removes the secrets, not just the flag).
     */
    async updateTwoStep(id, changes) {
      if (!isValidObjectId(id)) return null;

      const $set = {};
      const $unset = {};
      for (const [key, value] of Object.entries(changes)) {
        if (value === null || value === undefined) $unset[`twoStep.${key}`] = '';
        else $set[`twoStep.${key}`] = value;
      }
      try {
        const doc = await User.findOneAndUpdate(
          { _id: id },
          { ...(Object.keys($set).length ? { $set } : {}), ...(Object.keys($unset).length ? { $unset } : {}) },
          { returnDocument: 'after', runValidators: true, maxTimeMS: WRITE_TIMEOUT_MS },
        ).exec();
        return doc ? this.findById(doc._id) : null;
      } catch (error) {
        throw mapDbError(error);
      }
    },

    /**
     * Records `step` as the last accepted authenticator time step, only if it
     * is later than the one recorded. One atomic write, so two requests with
     * the same code cannot both get in. Returns whether it was recorded.
     */
    async acceptTwoStepStep(id, step) {
      if (!isValidObjectId(id) || !Number.isInteger(step)) return false;
      const result = await User.updateOne(
        { _id: id, $or: [{ 'twoStep.lastStep': trusted({ $exists: false }) }, { 'twoStep.lastStep': trusted({ $lt: step }) }] },
        { $set: { 'twoStep.lastStep': step } },
        { maxTimeMS: WRITE_TIMEOUT_MS },
      ).exec();
      return result.modifiedCount === 1;
    },

    /** Removes one backup code (its hash) if it is there. Atomic; returns whether it was. */
    async spendBackupCode(id, codeHash) {
      if (!isValidObjectId(id) || typeof codeHash !== 'string') return false;
      const result = await User.updateOne(
        { _id: id, 'twoStep.backupCodes': codeHash },
        { $pull: { 'twoStep.backupCodes': codeHash } },
        { maxTimeMS: WRITE_TIMEOUT_MS },
      ).exec();
      return result.modifiedCount === 1;
    },

    /**
     * The milestone 2 migration, at the driver level because the old shape no
     * longer fits the schema: every account without a `role` gets
     * `roleFor(memberships)`, each membership `{ role, portalTeam }` (whether it
     * was in the old super organisation), and `memberships` goes from every
     * account. Idempotent. Returns how many accounts were given a role.
     *
     * @param {(memberships: { role: string, portalTeam: boolean }[]) => string} roleFor
     */
    async migrateLegacyRoles(roleFor) {
      const raw = User.collection;
      const legacy = await raw.find({ role: { $exists: false } }, { projection: { memberships: 1 } }).toArray();
      if (legacy.length > 0) {
        const superOrgs = await User.db.collection('organizations').find({ isSuper: true }, { projection: { _id: 1 } }).toArray();
        const superIds = new Set(superOrgs.map((org) => String(org._id)));
        await raw.bulkWrite(
          legacy.map((doc) => ({
            updateOne: {
              filter: { _id: doc._id, role: { $exists: false } },
              update: {
                $set: {
                  role: roleFor((doc.memberships ?? []).map((m) => ({ role: m.role, portalTeam: superIds.has(String(m.organization)) }))),
                },
              },
            },
          })),
        );
      }
      await raw.updateMany({ memberships: { $exists: true } }, { $unset: { memberships: '' } });
      return legacy.length;
    },

    /**
     * Replaces the password for one identity, and activates an invited account
     * in the same write — redeeming an invitation is exactly "you now have a
     * password". The status only moves from `invited`, so a disabled account
     * holding an unspent link cannot re-enable itself with it.
     */
    async setPassword(id, { provider, subject }, passwordHash) {
      if (!isValidObjectId(id)) return null;

      try {
        const doc = await User.findOneAndUpdate(
          {
            _id: id,
            identities: trusted({ $elemMatch: { provider, subject } }),
          },
          [
            {
              $set: {
                status: {
                  $cond: [{ $eq: ['$status', 'invited'] }, 'active', '$status'],
                },
                identities: {
                  $map: {
                    input: '$identities',
                    as: 'identity',
                    in: {
                      $cond: [
                        {
                          $and: [
                            { $eq: ['$$identity.provider', provider] },
                            { $eq: ['$$identity.subject', subject] },
                          ],
                        },
                        { $mergeObjects: ['$$identity', { passwordHash }] },
                        '$$identity',
                      ],
                    },
                  },
                },
              },
            },
          ],
          {
            returnDocument: 'after',
            // The update above is an aggregation pipeline, not a plain $set:
            // it has to read `status` to decide whether to change it. Mongoose
            // requires this to be declared rather than inferred from the array.
            updatePipeline: true,
            maxTimeMS: WRITE_TIMEOUT_MS,
          },
        ).exec();
        return doc ? this.findById(doc._id) : null;
      } catch (error) {
        throw mapDbError(error);
      }
    },

    async create({ name, identities, role, status = 'active', expiresAt = null, twoStepRequired = false, twoStep }) {
      try {
        const created = await User.create([{ name, status, expiresAt, identities, role, twoStepRequired, ...(twoStep ? { twoStep } : {}) }], {
          // Mongoose passes this straight to the insert command.
          maxTimeMS: WRITE_TIMEOUT_MS,
        });
        return this.findById(created[0]._id);
      } catch (error) {
        throw mapDbError(error);
      }
    },
  };
}
