// Prerequisite: run `npm run db:reset` first (0003 applied —
// private.capabilities_for_role exists there).
//
// auth-01 DB leg: for every role, the SQL capabilities_for_role
// array equals the TS capabilitiesForRole set exactly (order may
// differ; membership and length must not). The generation check
// (`node scripts/gen-capabilities.ts --check`) proves the SQL text
// source; this proves the deployed function matches the TS matrix.
import postgres from 'postgres';
import { afterAll, describe, expect, it } from 'vitest';
import {
  ROLES,
  capabilitiesForRole,
} from '../../lib/domain/tenancy/permissions';

const DATABASE_URL =
  process.env.DATABASE_URL_DIRECT ??
  process.env.DATABASE_URL ??
  'postgres://postgres@127.0.0.1:5432/bookwise';

const sql = postgres(DATABASE_URL);

afterAll(async () => {
  await sql.end();
});

describe('capabilities parity TS <-> SQL (auth-01 DB leg)', () => {
  for (const role of ROLES) {
    it(`role ${role}: SQL array == TS capabilitiesForRole set`, async () => {
      const rows = await sql<{ caps: string[] }[]>`
        select private.capabilities_for_role(${role}::public.member_role) as caps
      `;
      const fromSql = rows[0]?.caps ?? [];
      const fromTs = [...capabilitiesForRole(role)];
      expect(new Set(fromSql).size).toBe(fromSql.length);
      expect([...fromSql].sort()).toEqual([...fromTs].sort());
    });
  }
});
