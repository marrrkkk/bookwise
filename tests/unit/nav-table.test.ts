import { describe, expect, it } from 'vitest';
import {
  availableDestinations,
  canAccess,
  DESTINATIONS,
  hrefForRole,
  isReadonly,
  primaryActionFor,
  visibleDestinations,
  type DestinationVisibility,
  type Role,
} from '../../lib/ui/nav';

// Inventory §3.1 destination×role table, verbatim expectations.
const EXPECTED: Record<string, Record<Role, DestinationVisibility>> = {
  calendar: {
    owner: 'full',
    manager: 'full',
    staff: 'full',
    front_desk: 'full',
    readonly: 'readonly',
  },
  sales: {
    owner: 'full',
    manager: 'full',
    staff: 'full',
    front_desk: 'full',
    readonly: 'readonly',
  },
  clients: {
    owner: 'full',
    manager: 'full',
    staff: 'full',
    front_desk: 'full',
    readonly: 'readonly',
  },
  services: {
    owner: 'full',
    manager: 'full',
    staff: 'readonly',
    front_desk: 'readonly',
    readonly: 'readonly',
  },
  availability: {
    owner: 'full',
    manager: 'full',
    staff: 'full',
    front_desk: 'readonly',
    readonly: 'readonly',
  },
  team: {
    owner: 'full',
    manager: 'full',
    staff: 'hidden',
    front_desk: 'hidden',
    readonly: 'readonly',
  },
  insights: {
    owner: 'full',
    manager: 'full',
    staff: 'hidden',
    front_desk: 'hidden',
    readonly: 'readonly',
  },
  settings: {
    owner: 'full',
    manager: 'full',
    staff: 'own-account',
    front_desk: 'own-account',
    readonly: 'own-account',
  },
};

describe('nav §3.1 matrix', () => {
  it('every destination matches the inventory table', () => {
    expect(DESTINATIONS.map((d) => d.id)).toEqual(Object.keys(EXPECTED));
    for (const destination of DESTINATIONS) {
      expect(destination.visible).toEqual(EXPECTED[destination.id]);
    }
  });

  it('visibleDestinations hides only hidden roles', () => {
    expect(visibleDestinations('staff').map((d) => d.id)).not.toContain('team');
    expect(visibleDestinations('staff').map((d) => d.id)).not.toContain(
      'insights',
    );
    expect(visibleDestinations('readonly').map((d) => d.id)).toContain('team');
    expect(visibleDestinations('owner')).toHaveLength(8);
  });

  it('canAccess agrees with visibility (guard single source)', () => {
    expect(canAccess('staff', 'team')).toBe(false);
    expect(canAccess('front_desk', 'insights')).toBe(false);
    expect(canAccess('readonly', 'team')).toBe(true);
    expect(canAccess('staff', 'settings')).toBe(true);
    expect(canAccess('owner', 'nope')).toBe(false);
  });

  it('settings own-account roles land on /app/settings/account', () => {
    const settings = DESTINATIONS.find((d) => d.id === 'settings');
    if (!settings) throw new Error('settings destination missing');
    expect(hrefForRole('owner', settings)).toBe('/app/settings/business');
    expect(hrefForRole('manager', settings)).toBe('/app/settings/business');
    expect(hrefForRole('staff', settings)).toBe('/app/settings/account');
    expect(hrefForRole('front_desk', settings)).toBe('/app/settings/account');
    expect(hrefForRole('readonly', settings)).toBe('/app/settings/account');
  });

  it('readonly visibility flags match the table', () => {
    expect(isReadonly('readonly', 'team')).toBe(true);
    expect(isReadonly('staff', 'services')).toBe(true);
    expect(isReadonly('owner', 'team')).toBe(false);
  });

  it('Phase 10 available set adds insights (no dead links)', () => {
    // Clients + sales visibility per the EXPECTED table above: full
    // for owner/manager/staff/front_desk, readonly for readonly — so
    // both are available for every role (never hidden). Insights is
    // available only where visible (owner/manager full, readonly
    // readonly; staff/front_desk hidden per the EXPECTED table).
    for (const role of [
      'owner',
      'manager',
      'staff',
      'front_desk',
      'readonly',
    ] as Role[]) {
      const ids = availableDestinations(role).map((d) => d.id);
      expect(ids).toContain('calendar');
      expect(ids).toContain('sales');
      expect(ids).toContain('clients');
      if (role === 'owner' || role === 'manager' || role === 'readonly') {
        expect(ids).toContain('insights');
      } else {
        expect(ids).not.toContain('insights');
      }
      expect(ids).toContain('services');
      expect(ids).toContain('availability');
      expect(ids).toContain('settings');
    }
    expect(availableDestinations('owner').map((d) => d.id)).toEqual([
      'calendar',
      'sales',
      'clients',
      'services',
      'availability',
      'team',
      'insights',
      'settings',
    ]);
    expect(availableDestinations('manager').map((d) => d.id)).toEqual([
      'calendar',
      'sales',
      'clients',
      'services',
      'availability',
      'team',
      'insights',
      'settings',
    ]);
    expect(availableDestinations('staff').map((d) => d.id)).toEqual([
      'calendar',
      'sales',
      'clients',
      'services',
      'availability',
      'settings',
    ]);
    expect(availableDestinations('front_desk').map((d) => d.id)).toEqual([
      'calendar',
      'sales',
      'clients',
      'services',
      'availability',
      'settings',
    ]);
    expect(availableDestinations('readonly').map((d) => d.id)).toEqual([
      'calendar',
      'sales',
      'clients',
      'services',
      'availability',
      'team',
      'insights',
      'settings',
    ]);
  });

  it('team primary action absent for readonly, present for writers', () => {
    const team = DESTINATIONS.find((d) => d.id === 'team');
    if (!team) throw new Error('team destination missing');
    expect(primaryActionFor('readonly', team)).toBeUndefined();
    expect(primaryActionFor('staff', team)).toBeUndefined();
    expect(primaryActionFor('manager', team)?.label).toBe('Invite member');
    expect(primaryActionFor('owner', team)?.label).toBe('Invite member');
  });
});
