import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanBundle } from '../../scripts/bundle-guard.mjs';

let dir: string | undefined;

async function makeBundle(
  files: Record<string, string>,
): Promise<string> {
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

  it('flags a JWT-shaped string', async () => {
    const bundleDir = await makeBundle({
      'chunk.js':
        'const t = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature";\n',
    });
    const findings = await scanBundle(bundleDir);
    expect(findings.length).toBeGreaterThan(0);
  });

  it('scans files in nested subdirectories', async () => {
    const bundleDir = await makeBundle({
      'static/chunks/deep.js':
        'const k = "SUPABASE_SERVICE_ROLE_KEY";\n',
    });
    const findings = await scanBundle(bundleDir);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toContain(
      path.join('static', 'chunks', 'deep.js'),
    );
  });
});
