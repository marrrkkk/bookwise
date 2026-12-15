import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanBundle } from '../../scripts/bundle-guard.mjs';

let dir: string | undefined;

async function makeBundle(files: Record<string, string>): Promise<string> {
  dir = await mkdtemp(path.join(tmpdir(), 'bookwise-bundle-guard-'));
  for (const [name, contents] of Object.entries(files)) {
    const filePath = path.join(dir, name);
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, contents);
  }
  return dir;
}

afterEach(async () => {
  if (dir !== undefined) {
    await rm(dir, { recursive: true, force: true });
  }
  dir = undefined;
});

describe('scanBundle (found-07)', () => {
  it('passes a clean bundle file', async () => {
    const bundleDir = await makeBundle({ 'app.js': 'export const x = 1;\n' });
    await expect(scanBundle(bundleDir)).resolves.toEqual([]);
  });

  it('flags a file containing the service-role env-var name', async () => {
    const bundleDir = await makeBundle({
      'chunk.js': 'const k = process.env.SUPABASE_SERVICE_ROLE_KEY;\n',
    });
    const findings = await scanBundle(bundleDir);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain('chunk.js');
  });

  // G4: JWT discrimination by decoded payload role. Fixtures are built
  // header.payload.signature with base64url segments, like real JWTs.
  function fakeJwt(role: string): string {
    const segment = (value: unknown) =>
      Buffer.from(JSON.stringify(value)).toString('base64url');
    return [
      segment({ alg: 'HS256', typ: 'JWT' }),
      segment({ role, sub: '1234567890' }),
      segment({ sig: 'fake' }),
    ].join('.');
  }

  it('flags a JWT whose payload role is service_role', async () => {
    const bundleDir = await makeBundle({
      'chunk.js': `const t = "${fakeJwt('service_role')}";\n`,
    });
    const findings = await scanBundle(bundleDir);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.join('\n')).toContain('service_role');
  });

  it('passes an anon-role JWT (publishable key material)', async () => {
    const bundleDir = await makeBundle({
      'chunk.js': `const t = "${fakeJwt('anon')}";\n`,
    });
    await expect(scanBundle(bundleDir)).resolves.toEqual([]);
  });

  it('flags an sb_secret_ key value', async () => {
    const bundleDir = await makeBundle({
      'chunk.js': 'const k = "sb_secret_0123456789abcdef0123456789abcdef";\n',
    });
    const findings = await scanBundle(bundleDir);
    expect(findings.length).toBeGreaterThan(0);
    expect(findings.join('\n')).toContain('sb_secret_');
  });

  it('passes the bare sb_secret_ library prefix string', async () => {
    const bundleDir = await makeBundle({
      'chunk.js': 'const k = "sb_secret_";\n',
    });
    await expect(scanBundle(bundleDir)).resolves.toEqual([]);
  });

  it('scans files in nested subdirectories', async () => {
    const bundleDir = await makeBundle({
      'static/chunks/deep.js': 'const k = "SUPABASE_SERVICE_ROLE_KEY";\n',
    });
    const findings = await scanBundle(bundleDir);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(path.join('static', 'chunks', 'deep.js'));
  });
});
