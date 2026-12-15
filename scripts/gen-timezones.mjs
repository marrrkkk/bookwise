// Generates the time_zones section of
// supabase/migrations/0022_seed_reference_data.sql from pg_timezone_names().
//
// Run: node scripts/gen-timezones.mjs
// Rewrites only the section between the BEGIN/END GENERATED markers;
// if the file or markers do not exist yet, the file/section is created.
// Connection URL (DIRECT preferred, then DATABASE_URL, then the local
// default) comes from .env.local via scripts/env.mjs.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import postgres from 'postgres';
import './env.mjs';

const BEGIN = '-- BEGIN GENERATED time_zones (scripts/gen-timezones.mjs)';
const END = '-- END GENERATED time_zones';
const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const target = path.join(
  scriptDir,
  '..',
  'supabase',
  'migrations',
  '0022_seed_reference_data.sql',
);

// Used only when creating the file from scratch; mirrors the committed
// 0022 header (keep in sync if that header changes).
const FILE_HEADER = `-- =============================================================================
-- Bookwise · 0022 seed reference data
--
-- The time_zones section below is GENERATED: run
-- \`node scripts/gen-timezones.mjs\` to regenerate it from
-- pg_timezone_names() (it rewrites only the marked section). Do not edit
-- the generated rows by hand.
--
-- Scope split: the currencies seed (9 rows) lives in 0002 per
-- 02-schema-core.sql, not here. The remaining 0022 reference tables
-- (countries, notification-template defaults, feature-flag definitions —
-- conventions §8) land with the phases that create those tables; this
-- phase seeds time_zones only.
-- =============================================================================
`;

function escapeSqlText(value) {
  return String(value).replace(/'/g, "''");
}

// utc_offset is selected as ::text, so this is normally already a string
// like '-05:00:00'; the object branch formats defensively in case the
// driver ever returns an interval object instead.
function formatInterval(value) {
  if (typeof value === 'string') {
    return value;
  }
  if (value !== null && typeof value === 'object') {
    const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    const hours = num(value.hours);
    const minutes = num(value.minutes);
    const seconds = num(value.seconds) + num(value.milliseconds) / 1000;
    const pad = (n) => String(Math.abs(n)).padStart(2, '0');
    const sign = hours < 0 || minutes < 0 || seconds < 0 ? '-' : '';
    const secText = Number.isInteger(seconds)
      ? pad(seconds)
      : Math.abs(seconds).toFixed(3).padStart(6, '0');
    return `${sign}${pad(hours)}:${pad(minutes)}:${secText}`;
  }
  return String(value);
}

const sql = postgres(
  process.env.DATABASE_URL_DIRECT ??
    process.env.DATABASE_URL ??
    'postgres://postgres@127.0.0.1:5432/bookwise',
);

try {
  const rows = await sql`
    select name, utc_offset::text as utc_offset
    from pg_timezone_names
    order by name
  `;
  const lines = rows.map(
    (row) =>
      `insert into public.time_zones (name, utc_offset_now) values ('${escapeSqlText(row.name)}', interval '${escapeSqlText(formatInterval(row.utc_offset))}') on conflict (name) do nothing;`,
  );
  const section = `${BEGIN}\n${lines.join('\n')}${lines.length > 0 ? '\n' : ''}${END}`;

  let content;
  if (!existsSync(target)) {
    content = `${FILE_HEADER}\n${section}\n`;
  } else {
    content = readFileSync(target, 'utf8');
    const beginAt = content.indexOf(BEGIN);
    const endAt = content.indexOf(END);
    if (beginAt === -1 || endAt === -1 || endAt < beginAt) {
      content = `${content.replace(/\n?$/, '\n')}${section}\n`;
    } else {
      content =
        content.slice(0, beginAt) + section + content.slice(endAt + END.length);
    }
  }
  writeFileSync(target, content);
  console.log(
    `gen-timezones: wrote ${lines.length} time_zones rows to ${target}`,
  );
} finally {
  await sql.end();
}
