import { ESLint } from 'eslint';

// The found-08..13 (+ money) test: good fixture must pass, every bad fixture must fail.
const good = 'tests/lint/good.tsx';
const bad = [
  'tests/lint/found-08.tsx',
  'tests/lint/found-09.tsx',
  'tests/lint/found-10.tsx',
  'tests/lint/found-11.tsx',
  'tests/lint/found-12.ts',
  'tests/lint/found-13.ts',
  'tests/lint/money-outside-domain.ts',
  'tests/lint/money-amount.ts',
  'tests/lint/env-import.tsx',
];

const eslint = new ESLint({ cwd: process.cwd() });
let failed = false;

async function errorCount(file) {
  const [result] = await eslint.lintFiles([file]);
  return result.errorCount;
}

const goodErrors = await errorCount(good);
if (goodErrors === 0) {
  console.log(`ok ${good}: 0 errors as expected`);
} else {
  console.error(`FAIL ${good}: expected 0 errors, got ${goodErrors}`);
  failed = true;
}

for (const file of bad) {
  const errors = await errorCount(file);
  if (errors > 0) {
    console.log(`ok ${file}: ${errors} error(s) as expected`);
  } else {
    console.error(`FAIL ${file}: expected lint errors, got none`);
    failed = true;
  }
}

process.exit(failed ? 1 : 0);
