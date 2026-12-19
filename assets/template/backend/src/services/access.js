/**
 * Who a caller is, and what that lets them do. Both halves work on the same
 * shape (the token claims), so a route never reaches for the database to
 * answer an authorisation question.
 *
 * One role per person; what a role may do is this table, mirrored for display
 * by frontend/src/lib/auth/roles.ts. Abilities, not roles, are what routes ask
 * for, so moving a power between roles is a one-line change here.
 */

export const ROLES = ['admin', 'editor', 'viewer'];

// content.read / content.write are the starting point for the project's own
// features: guard their staff routes with them, or rename them to fit.
export const ABILITIES = {
  admin: ['content.read', 'content.write', 'users.manage', 'settings.manage', 'reports.read'],
  editor: ['content.read', 'content.write'],
  viewer: ['content.read'],
};

/** Whether this caller (req.user, or anything with a `role`) may do `ability`. */
export const can = (principal, ability) =>
  Object.hasOwn(ABILITIES, principal?.role ?? '') && ABILITIES[principal.role].includes(ability);

/** The claims put in the bearer token: who, and their role. */
export const toClaims = (user) => ({ sub: user.id, name: user.name, role: user.role });

/** The caller as routes see it on `req.user`. */
export const toPrincipal = (claims) => ({ id: claims.sub, name: claims.name, role: claims.role ?? null });
