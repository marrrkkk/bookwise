// found-07 bundle guard: fail CI if a service-role marker reaches the client
// bundle (.next/static). Patterns are deliberately narrow — the env-var name
// literal, the new sb_secret_ key prefix, an unencoded "role":"service_role"
// claim, and JWT-shaped strings whose decoded payload actually carries
// role=service_role (G4). Anon-role publishable JWTs are legitimate client
// material and pass; a bare `service_role` grep would false-positive on
// legitimate client code that merely mentions roles.
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TEXT_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.html',
  '.json',
  '.txt',
  // Sourcemaps embed original sources; they leak env names like any chunk.
  '.map',
]);

const PATTERNS = [
  {
    name: 'SUPABASE_SERVICE_ROLE_KEY literal',
    regex: /SUPABASE_SERVICE_ROLE_KEY/,
  },
  {
    name: 'sb_secret_ key value',
    // Bare prefix appears in supabase-js library strings shipped to the
    // browser; flag only value-shaped tokens (20+ chars after the prefix).
    regex: /sb_secret_[A-Za-z0-9_-]{20,}/,
  },
  {
    name: '"role":"service_role" JWT claim',
    regex: /"role"\s*:\s*"service_role"/,
  },
];

// JWT-shaped strings are flagged only when the decoded payload carries
// role=service_role (G4): publishable anon JWTs are expected in client
// bundles. Decode is best-effort — an undecodable segment is not, by
// itself, a service-role leak.
const JWT_SHAPE = /eyJ[A-Za-z0-9_-]{8,}\.([A-Za-z0-9_-]{8,})\.[A-Za-z0-9_-]+/g;

function hasServiceRoleJwt(contents) {
  for (const match of contents.matchAll(JWT_SHAPE)) {
    try {
      const payload = JSON.parse(
        Buffer.from(match[1], 'base64url').toString('utf8'),
      );
      if (payload?.role === 'service_role') {
        return true;
      }
    } catch {
      // Not decodable JSON: not evidence of a service-role JWT.
    }
  }
  return false;
}

async function collectFiles(dir) {
  const entries = await readdir(dir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      files.push(...(await collectFiles(fullPath)));
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name);
      if (ext === '' || TEXT_EXTENSIONS.has(ext)) {
        files.push(fullPath);
      }
    }
  }
  return files;
}

// Findings name the file and pattern only — never matched text, so a real
// leaked secret is not printed into CI logs while reporting it.
export async function scanBundle(dir) {
  const findings = [];
  for (const file of await collectFiles(dir)) {
    const contents = await readFile(file, 'utf8');
    for (const { name, regex } of PATTERNS) {
      if (regex.test(contents)) {
        findings.push(`${path.relative(dir, file)}: ${name}`);
      }
    }
    if (hasServiceRoleJwt(contents)) {
      findings.push(
        `${path.relative(dir, file)}: service_role JWT (decoded payload)`,
      );
    }
  }
  return findings;
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMain) {
  const dir = process.argv[2] ?? '.next/static';
  try {
    const findings = await scanBundle(dir);
    if (findings.length > 0) {
      for (const finding of findings) {
        console.error(
          `::error::found-07: service-role marker in client bundle — ${finding}`,
        );
      }
      process.exit(1);
    }
    console.log(`found-07: no service-role markers under ${dir}`);
  } catch (error) {
    console.error(
      `::error::found-07: bundle guard could not scan ${dir}: ${error.message}`,
    );
    process.exit(1);
  }
}
