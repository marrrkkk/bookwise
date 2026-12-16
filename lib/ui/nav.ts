// Workspace navigation (08-screen-inventory §3.1): the SINGLE
// destination×role visibility table, imported by the shell (sidebar /
// bottom tabs) AND by route guards — hiding is presentation, the
// guard is security (§3.1 rule 1). Pure + server-safe (no react/next
// imports) so server guards and client shell share one source.
//
// Visibility values extend the inventory legend with `own-account`:
// settings is "own account only" for staff/front_desk/readonly (§3.1
// table verbatim), which is neither full read-only access to every
// settings page nor hidden. canAccess() covers the destination root;
// sub-route guards must additionally check capabilities (e.g.
// settings:read) — own-account roles reach /app/settings/account only.
//
// `available` is the Phase-3 honesty flag: the table carries the full
// §3.1 destination set, but routes land in later phases (sales 9,
// insights 10). The shell renders only `available`
// destinations — no disabled-looking dead links. Phases flip flags
// as routes land (clients flipped in Phase 7, insights in Phase 10).
//
// Role type comes from the canonical capabilities leaf (permissions.ts);
// primary actions are ABSENT (not disabled) for readonly visibility
// (§3.1 rule 2), enforced by primaryActionFor below.

import { can, type Role } from '../domain/tenancy/permissions';

export type { Role };

export type DestinationVisibility =
  'full' | 'readonly' | 'own-account' | 'hidden';

export interface DestinationPrimaryAction {
  label: string;
  href: string;
  /** Any-of: the action shows when the role holds at least one. */
  capabilities: readonly string[];
}

export interface Destination {
  id: string;
  label: string;
  href: string;
  /** Icon key mapped to a lucide component by the shell (this leaf stays icon-free for server guards). */
  icon?: string;
  visible: Record<Role, DestinationVisibility>;
  /** Route exists in the current phase (see header comment). */
  available: boolean;
  primaryAction?: DestinationPrimaryAction;
}

/** Shown once at the top of a page a readonly role can read (§3.1 rule 2). */
export const READONLY_NOTICE = 'You have read-only access.';

export const DESTINATIONS: readonly Destination[] = [
  {
    id: 'calendar',
    label: 'Calendar',
    href: '/app/calendar',
    icon: 'calendar',
    visible: {
      owner: 'full',
      manager: 'full',
      staff: 'full',
      front_desk: 'full',
      readonly: 'readonly',
    },
    available: true,
    primaryAction: {
      label: 'New appointment',
      href: '/app/calendar',
      capabilities: ['appointment:write:all', 'appointment:write:own'],
    },
  },
  {
    id: 'sales',
    label: 'Sales',
    href: '/app/sales',
    icon: 'receipt',
    visible: {
      owner: 'full',
      manager: 'full',
      staff: 'full',
      front_desk: 'full',
      readonly: 'readonly',
    },
    // Phase 9 M5: /app/sales + checkout land here.
    available: true,
  },
  {
    id: 'clients',
    label: 'Clients',
    href: '/app/clients',
    icon: 'users',
    visible: {
      owner: 'full',
      manager: 'full',
      staff: 'full',
      front_desk: 'full',
      readonly: 'readonly',
    },
    available: true,
  },
  {
    id: 'services',
    label: 'Services',
    href: '/app/services',
    icon: 'scissors',
    visible: {
      owner: 'full',
      manager: 'full',
      staff: 'readonly',
      front_desk: 'readonly',
      readonly: 'readonly',
    },
    available: true,
  },
  {
    id: 'availability',
    label: 'Availability',
    href: '/app/availability',
    // 'clock' has no shell icon mapping yet (falls back in the shell);
    // keyed honestly for when it lands.
    icon: 'clock',
    visible: {
      owner: 'full',
      manager: 'full',
      staff: 'full',
      front_desk: 'readonly',
      readonly: 'readonly',
    },
    available: true,
  },
  {
    id: 'team',
    label: 'Team',
    href: '/app/team',
    icon: 'users',
    visible: {
      owner: 'full',
      manager: 'full',
      staff: 'hidden',
      front_desk: 'hidden',
      readonly: 'readonly',
    },
    available: true,
    primaryAction: {
      label: 'Invite member',
      href: '/app/team/invite',
      capabilities: ['team:write'],
    },
  },
  {
    id: 'insights',
    label: 'Insights',
    href: '/app/insights',
    icon: 'chart',
    visible: {
      owner: 'full',
      manager: 'full',
      staff: 'hidden',
      front_desk: 'hidden',
      readonly: 'readonly',
    },
    // Phase 10: /app/insights + sub-reports land here.
    available: true,
  },
  {
    id: 'settings',
    label: 'Settings',
    // Full roles land on business settings; own-account roles land on
    // their personal account page (see hrefForRole).
    href: '/app/settings/business',
    icon: 'settings',
    visible: {
      owner: 'full',
      manager: 'full',
      staff: 'own-account',
      front_desk: 'own-account',
      readonly: 'own-account',
    },
    available: true,
  },
];

/** Destinations the role can see at all (full §3.1 table truth, any phase). */
export function visibleDestinations(role: Role): Destination[] {
  return DESTINATIONS.filter((d) => d.visible[role] !== 'hidden');
}

/** Destinations to render in the shell today: visible AND route exists. */
export function availableDestinations(role: Role): Destination[] {
  return visibleDestinations(role).filter((d) => d.available);
}

/** Route-guard check: may this role reach the destination at all? */
export function canAccess(role: Role, destinationId: string): boolean {
  const destination = DESTINATIONS.find((d) => d.id === destinationId);
  return destination !== undefined && destination.visible[role] !== 'hidden';
}

export function isReadonly(role: Role, destinationId: string): boolean {
  const destination = DESTINATIONS.find((d) => d.id === destinationId);
  return destination !== undefined && destination.visible[role] === 'readonly';
}

/** Entry href for a role (settings sends own-account roles to /account). */
export function hrefForRole(role: Role, destination: Destination): string {
  if (
    destination.id === 'settings' &&
    destination.visible[role] === 'own-account'
  ) {
    return '/app/settings/account';
  }
  return destination.href;
}

/**
 * The destination's primary action for a role, or undefined. Absent
 * (never disabled) for readonly/own-account visibility (§3.1 rule 2)
 * and when the role lacks every listed capability.
 */
export function primaryActionFor(
  role: Role,
  destination: Destination,
): DestinationPrimaryAction | undefined {
  const action = destination.primaryAction;
  if (!action) {
    return undefined;
  }
  const visibility = destination.visible[role];
  if (
    visibility === 'readonly' ||
    visibility === 'own-account' ||
    visibility === 'hidden'
  ) {
    return undefined;
  }
  return action.capabilities.some((capability) => can(role, capability))
    ? action
    : undefined;
}
