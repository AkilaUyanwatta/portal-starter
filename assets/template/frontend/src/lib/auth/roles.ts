/**
 * Staff roles and what each may do. The API enforces the same table
 * (backend/src/services/access.js); here it only decides what to show, so a
 * page never offers a button the API would refuse.
 */
export type StaffRole = "admin" | "editor" | "viewer";

export type Ability =
  | "content.read"
  | "content.write"
  | "users.manage"
  | "settings.manage"
  | "reports.read";

export const ABILITIES: Record<StaffRole, readonly Ability[]> = {
  admin: ["content.read", "content.write", "users.manage", "settings.manage", "reports.read"],
  editor: ["content.read", "content.write"],
  viewer: ["content.read"],
};

export const STAFF_ROLES = Object.keys(ABILITIES) as StaffRole[];

export const isStaffRole = (value: unknown): value is StaffRole =>
  typeof value === "string" && Object.hasOwn(ABILITIES, value);

/** Whether `role` may do `ability`; no role may do nothing. */
export const can = (role: StaffRole | null | undefined, ability: Ability): boolean =>
  !!role && ABILITIES[role].includes(ability);

/** The dictionary key of a role's name ("Administrator", "Editor", "Viewer"). */
export const roleLabelKey = (role: StaffRole): string => `roles.${role}`;

/** The roles that may do `ability` (every role when there is none): what `data-roles` markers list. */
export const rolesWith = (ability?: Ability): StaffRole[] =>
  ability ? STAFF_ROLES.filter((role) => can(role, ability)) : STAFF_ROLES;
