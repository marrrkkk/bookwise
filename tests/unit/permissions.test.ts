// auth-01: the TS permission matrix is canonical (colon strings verbatim
// from blueprints/05-data/04-rls-policies.sql section 1); the SQL mirror is
// proven by `node scripts/gen-capabilities.ts --check` in codespace/CI.
import { describe, expect, it } from 'vitest';
import {
  ALL_CAPABILITIES,
  CAPABILITIES_BY_ROLE,
  ROLES,
  can,
  capabilitiesForRole,
} from '../../lib/domain/tenancy/permissions';

const OWNER = [
  'appointment:read:all',
  'appointment:write:all',
  'appointment:move:all',
  'appointment:cancel:all',
  'appointment:status:all',
  'client:read:all',
  'client:write',
  'client:delete',
  'sale:read:all',
  'sale:write:all',
  'sale:refund',
  'service:read',
  'service:write',
  'availability:read:all',
  'availability:write:all',
  'availability:write:own',
  'team:read',
  'team:write',
  'team:role',
  'settings:read',
  'settings:write',
  'settings:payments',
  'settings:danger',
  'platform:read',
  'platform:write',
  'insights:read',
];

const STAFF = [
  'appointment:read:own',
  'appointment:write:own',
  'appointment:move:own',
  'appointment:cancel:own',
  'appointment:status:own',
  'client:read:own',
  'client:write',
  'sale:read:own',
  'sale:write:own',
  'service:read',
  'availability:read:all',
  'availability:write:own',
  'insights:read:none',
];

const FRONT_DESK = [
  'appointment:read:all',
  'appointment:write:all',
  'appointment:move:all',
  'appointment:cancel:all',
  'appointment:status:all',
  'client:read:all',
  'client:write',
  'sale:read:all',
  'sale:write:all',
  'service:read',
  'availability:read:all',
];

const READONLY = [
  'appointment:read:all',
  'client:read:all',
  'sale:read:all',
  'service:read',
  'availability:read:all',
  'team:read',
  'settings:read',
  'platform:read',
  'insights:read',
];

describe('auth-01 permission matrix', () => {
  it('auth-01 ROLES are the five canonical roles in order', () => {
    expect([...ROLES]).toEqual([
      'owner',
      'manager',
      'staff',
      'front_desk',
      'readonly',
    ]);
  });

  it('auth-01 owner list is exact and in authored order', () => {
    expect(capabilitiesForRole('owner')).toEqual(OWNER);
  });

  it('auth-01 manager is owner minus exactly the three payment/danger deltas', () => {
    const delta = capabilitiesForRole('owner').filter(
      (capability) => !capabilitiesForRole('manager').includes(capability),
    );
    expect(new Set(delta)).toEqual(
      new Set(['client:delete', 'settings:payments', 'settings:danger']),
    );
    expect(delta).toHaveLength(3);
    expect(new Set(capabilitiesForRole('manager'))).toEqual(
      new Set(OWNER.filter((capability) => !delta.includes(capability))),
    );
  });

  it('auth-01 staff list is exact and in authored order', () => {
    expect(capabilitiesForRole('staff')).toEqual(STAFF);
  });

  it('auth-01 front_desk holds every appointment:*:all and no settings write caps', () => {
    expect(capabilitiesForRole('front_desk')).toEqual(FRONT_DESK);
    for (const action of ['read', 'write', 'move', 'cancel', 'status']) {
      expect(can('front_desk', `appointment:${action}:all`)).toBe(true);
    }
    for (const capability of [
      'settings:write',
      'settings:payments',
      'settings:danger',
    ]) {
      expect(capabilitiesForRole('front_desk')).not.toContain(capability);
      expect(can('front_desk', capability)).toBe(false);
    }
  });

  it('auth-01 readonly list is exact and holds zero write-ish capabilities', () => {
    expect(capabilitiesForRole('readonly')).toEqual(READONLY);
    const writePatterns = [
      ':write',
      ':delete',
      ':refund',
      ':payments',
      ':danger',
      ':role',
      ':move',
      ':cancel',
      ':status',
    ];
    const writeCapabilities = ALL_CAPABILITIES.filter((capability) =>
      writePatterns.some((pattern) => capability.includes(pattern)),
    );
    expect(writeCapabilities.length).toBeGreaterThan(0);
    const readonlyWrite = capabilitiesForRole('readonly').filter(
      (capability) => writeCapabilities.includes(capability),
    );
    expect(readonlyWrite).toEqual([]);
    for (const capability of capabilitiesForRole('readonly')) {
      expect(capability).toContain(':read');
    }
  });

  it('auth-01 can() spot checks true and false cases', () => {
    expect(can('owner', 'settings:danger')).toBe(true);
    expect(can('manager', 'settings:danger')).toBe(false);
    expect(can('manager', 'sale:refund')).toBe(true);
    expect(can('staff', 'sale:refund')).toBe(false);
    expect(can('staff', 'appointment:write:own')).toBe(true);
    expect(can('staff', 'appointment:write:all')).toBe(false);
    expect(can('readonly', 'appointment:read:all')).toBe(true);
    expect(can('readonly', 'client:write')).toBe(false);
    expect(can('owner', 'no:such:capability')).toBe(false);
  });

  it('auth-01 capabilitiesForRole returns the authored arrays (order preserved)', () => {
    for (const role of ROLES) {
      expect(capabilitiesForRole(role)).toBe(CAPABILITIES_BY_ROLE[role]);
    }
    expect(capabilitiesForRole('staff')).toEqual(STAFF);
  });

  it('auth-01 ALL_CAPABILITIES is the sorted unique union', () => {
    expect(new Set(ALL_CAPABILITIES).size).toBe(ALL_CAPABILITIES.length);
    expect([...ALL_CAPABILITIES]).toEqual([...ALL_CAPABILITIES].sort());
    const union = new Set(
      ROLES.flatMap((role) => CAPABILITIES_BY_ROLE[role]),
    );
    expect(new Set(ALL_CAPABILITIES)).toEqual(union);
    expect(ALL_CAPABILITIES).toHaveLength(35);
  });
});
