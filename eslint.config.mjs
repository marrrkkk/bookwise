import jsxA11y from 'eslint-plugin-jsx-a11y';
import tseslint from 'typescript-eslint';
import bookwise from './tools/eslint/bookwise.mjs';

// tests/lint/** appears in the rule blocks below only so the found-08..13
// fixtures exercise the real config via scripts/lint-fixtures.mjs; the main
// `lint` script never passes tests/, so fixtures cannot break real linting.
const uiFiles = [
  'app/**/*.{ts,tsx}',
  'components/**/*.{ts,tsx}',
  'tests/lint/**/*.{ts,tsx}',
];

// lib/db sources as written in an import: alias, ../lib/db, sibling ../db, ./lib/db.
const dbImportPatterns = [
  { regex: '^(@/)?lib/db(/.*)?$' },
  { regex: '^(\\.\\./)+lib/db(/.*)?$' },
  { regex: '^\\.\\./db(/.*)?$' },
  { regex: '^\\./lib/db(/.*)?$' },
];

// lib/actions may import the withTenant helper (the only connection
// path) but never the raw client or barrel; lib/actions/tenancy.ts
// alone may also import privileged (tenant creation / invitation-
// token lookup, Ruling 6). Exact subpaths only — deeper paths and the
// bare barrel stay banned (negative lookahead on the exact subpath).
const actionsDbImportPatterns = [
  { regex: '^(@/)?lib/db(/(?!withTenant$).*)?$' },
  { regex: '^(\\.\\./)+lib/db(/(?!withTenant$).*)?$' },
  { regex: '^\\.\\./db(/(?!withTenant$).*)?$' },
  { regex: '^\\./lib/db(/(?!withTenant$).*)?$' },
];
const privilegedDbImportPatterns = [
  { regex: '^(@/)?lib/db(/(?!(withTenant|privileged)$).*)?$' },
  { regex: '^(\\.\\./)+lib/db(/(?!(withTenant|privileged)$).*)?$' },
  { regex: '^\\.\\./db(/(?!(withTenant|privileged)$).*)?$' },
  { regex: '^\\./lib/db(/(?!(withTenant|privileged)$).*)?$' },
];
// invite page imports ONLY privileged (no withTenant): narrower list.
const invitePageDbImportPatterns = [
  { regex: '^(@/)?lib/db(/(?!privileged$).*)?$' },
  { regex: '^(\\.\\./)+lib/db(/(?!privileged$).*)?$' },
  { regex: '^\\.\\./db(/(?!privileged$).*)?$' },
  { regex: '^\\./lib/db(/(?!privileged$).*)?$' },
];

// lib/domain may import the pure id leaf (lib/db/ids: no client, no
// connection — the mirror of the tenancy/context leaf below) for
// UUIDv7 generation in tenant bootstrap; every other lib/db subpath
// (raw client, withTenant, privileged) stays banned in domain.
const domainDbImportPatterns = [
  { regex: '^(@/)?lib/db(/(?!ids$).*)?$' },
  { regex: '^(\\.\\./)+lib/db(/(?!ids$).*)?$' },
  { regex: '^\\.\\./db(/(?!ids$).*)?$' },
  { regex: '^\\./lib/db(/(?!ids$).*)?$' },
];

export default [
  {
    ignores: [
      'node_modules/**',
      '.next/**',
      'storybook-static/**',
      '.playwright/**',
      'coverage/**',
      '.superpowers/**',
    ],
  },
  {
    files: ['**/*.{js,mjs,ts,tsx}'],
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
      // Espree+JSX for js/mjs; .ts/.tsx files get the TS parser in the next block.
      parserOptions: { ecmaFeatures: { jsx: true } },
    },
    plugins: {
      'jsx-a11y': jsxA11y,
      bookwise,
    },
    rules: {
      'jsx-a11y/alt-text': 'error',
      'jsx-a11y/anchor-has-content': 'error',
      'jsx-a11y/heading-has-content': 'error',
      'jsx-a11y/no-autofocus': 'error',
    },
  },
  {
    // TypeScript syntax parsing only — no type-aware/projectService rules;
    // all Bookwise rules are AST/syntax rules. Espree stays for js/mjs above.
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: tseslint.parser,
    },
  },
  {
    // found-08 arbitrary values, found-09 literal/palette colours,
    // inline style colour, <img>, service-role key (10-frontend-architecture §4.3, §1).
    // Literal classNames via selectors below; template classNames via the
    // bookwise/no-literal-template-class rule (joined raw quasis).
    files: uiFiles,
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "JSXAttribute[name.name='className'] Literal[value=/-\\[/]",
          message:
            'Arbitrary Tailwind values (p-[13px]) escape the token scale (found-08).',
        },
        {
          selector:
            "JSXAttribute[name.name='className'] Literal[value=/#[0-9a-fA-F]{3,8}/]",
          message: 'Literal hex colours escape the semantic tokens (found-09).',
        },
        {
          selector:
            "JSXAttribute[name.name='className'] Literal[value=/(bg|text|border|ring|fill|stroke|from|to|via|outline|decoration|accent|divide|placeholder|caret)-(slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|brand)-\\d{1,3}/]",
          message:
            'Palette colours (text-red-500) escape the semantic tokens (found-09).',
        },
        {
          selector:
            "JSXAttribute[name.name='style'] Property[key.name=/^(color|backgroundColor|borderColor)$/]",
          message: 'Inline style colours escape the semantic tokens.',
        },
        {
          selector: "JSXIdentifier[name='img']",
          message: 'Use next/image instead of <img>.',
        },
        {
          selector: "Identifier[name='SUPABASE_SERVICE_ROLE_KEY']",
          message:
            'The service-role key must never reach components or app code.',
        },
      ],
      'bookwise/icon-only-button-aria-label': 'error',
      'bookwise/no-literal-template-class': 'error',
      'bookwise/require-autocomplete': 'error',
    },
  },
  {
    // found-12: Temporal only in domain/format code.
    files: [
      'lib/domain/**/*.{ts,tsx}',
      'lib/format/**/*.{ts,tsx}',
      'tests/lint/**/*.{ts,tsx}',
    ],
    rules: {
      'no-restricted-globals': [
        'error',
        {
          name: 'Date',
          message: 'Use Temporal in lib/domain and lib/format (found-12).',
        },
      ],
    },
  },
  {
    // Components: never app/**, lib/actions/**, or lib/config/env
    // (10-frontend-architecture §1 — env access goes through lib/ server and
    // browser clients, never components; the module also holds server-only
    // getters), plus the lib/db allow-list (found-13).
    files: ['components/**/*.{ts,tsx}', 'tests/lint/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...dbImportPatterns,
            { regex: '^(@/)?app(/.*)?$' },
            { regex: '^(\\.\\./)+app(/.*)?$' },
            { regex: '^(@/)?lib/actions(/.*)?$' },
            { regex: '^(@/)?lib/config/env(/.*)?$' },
            { regex: '^(\\.\\./)+lib/actions(/.*)?$' },
            { regex: '^(\\.\\./)+lib/config/env(/.*)?$' },
            { regex: '^\\./lib/config/env(/.*)?$' },
          ],
        },
      ],
    },
  },
  {
    // App: lib/db allow-list only (found-13).
    files: ['app/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: dbImportPatterns }],
    },
  },
  {
    // lib/**: lib/db allow-list only (found-13); domain/format block below is a superset.
    files: ['lib/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: dbImportPatterns }],
    },
  },
  {
    // lib/actions: withTenant is the sanctioned connection path
    // (exact subpath only); the raw client and privileged stay banned
    // here — the privileged carve-out below names the exact files.
    files: ['lib/actions/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': ['error', { patterns: actionsDbImportPatterns }],
    },
  },
  {
    // Tenant creation + invitation-token lookup/acceptance + the
    // allow-listed self-profile update ONLY (Ruling 6; P7 — the
    // handlers.ts cores behind the tenancy/auth wrappers; wrappers
    // themselves import nothing from lib/db), plus the public
    // booking cores (sanctioned use 7, Phase 5). Do not widen.
    files: [
      'lib/actions/tenancy.ts',
      'lib/actions/auth.ts',
      'lib/actions/handlers.ts',
      // Public booking cores (privileged.ts sanctioned use 7).
      'lib/actions/booking-handlers.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: privilegedDbImportPatterns },
      ],
    },
  },
  {
    // Membership lookup by verified user id, before any tenant is known
    // (P6 session resolution): same privileged carve-out as tenancy
    // actions, this one exact file only.
    files: ['lib/auth/memberships.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: privilegedDbImportPatterns },
      ],
    },
  },
  {
    // P8 sanctioned page reads (lib/db/privileged.ts uses 5+6), exact
    // literal file paths only. (app) page imports withTenant +
    // privileged, so it gets the full privileged pattern list.
    // Parentheses are literal in minimatch; [token] brackets must be
    // escaped. Every other app/** file stays on the db ban.
    files: ['app/(app)/app/page.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: privilegedDbImportPatterns },
      ],
    },
  },
  {
    // Invite page imports ONLY privileged (token pre-check lookup):
    // narrower pattern list — withTenant stays banned here.
    files: ['app/invite/\\[token\\]/page.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: invitePageDbImportPatterns },
      ],
    },
  },
  {
    // Domain + format: framework-free (10-frontend-architecture §1) + lib/db allow-list.
    files: ['lib/domain/**/*.{ts,tsx}', 'lib/format/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...domainDbImportPatterns,
            { regex: '^(next|react|react-dom)(/.*)?$' },
            { regex: '^(@/)?(components|app)(/.*)?$' },
            { regex: '^(\\.\\./)+(components|app)(/.*)?$' },
            { regex: '^(@/)?lib/integrations(/.*)?$' },
            { regex: '^(\\.\\./)+lib/integrations(/.*)?$' },
          ],
        },
      ],
    },
  },
  {
    // lib/db imports nothing above its layer (§1); external packages unrestricted.
    files: ['lib/db/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            { regex: '^(@/)?(app|components)(/.*)?$' },
            { regex: '^(\\.\\./)+(app|components)(/.*)?$' },
            { regex: '^(@/)?lib/(actions|format)(/.*)?$' },
            // domain/tenancy/context is the one allowed domain import:
            // a pure types + closed-const-lists leaf shared with lib/db.
            { regex: '^(@/)?lib/domain$' },
            { regex: '^(@/)?lib/domain/(?!tenancy/context$)' },
            { regex: '^(\\.\\./)+lib/(actions|format)(/.*)?$' },
            { regex: '^(\\.\\./)+lib/domain$' },
            { regex: '^(\\.\\./)+lib/domain/(?!tenancy/context$)' },
            { regex: '^\\.\\./(actions|format)(/.*)?$' },
            { regex: '^\\.\\./domain$' },
            { regex: '^\\.\\./domain/(?!tenancy/context$)' },
          ],
        },
      ],
    },
  },
  {
    // lib/db allow-list: lib/jobs may import lib/db (unchanged).
    files: ['lib/jobs/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': 'off',
    },
  },
  {
    // Cron jobs webhook (privileged.ts sanctioned use 8, Phase 8 P3):
    // the route enqueues sweep jobs on the privileged executor; the
    // actual runner/dispatcher live in lib/jobs. This one exact file.
    files: ['app/api/webhooks/jobs/route.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: privilegedDbImportPatterns },
      ],
    },
  },
  {
    // /me portal cores (privileged.ts sanctioned uses, Phase 8 P6):
    // magic-link claim lookup runs privileged; session reads via
    // withTenant. This one exact file.
    files: ['lib/actions/me-handlers.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: privilegedDbImportPatterns },
      ],
    },
  },
  {
    // Calendar sync routes (privileged.ts sanctioned use 9, Phase 8 P5):
    // OAuth callback + provider webhooks resolve connections/tokens on
    // the privileged executor (no member session on webhooks).
    files: [
      'app/api/integrations/**/*.{ts,tsx}',
      'app/api/webhooks/google-calendar/route.ts',
      'app/api/webhooks/microsoft-graph/route.ts',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: privilegedDbImportPatterns },
      ],
    },
  },
  {
    // Domain sync may import the calendar port (lib/domain/sync is the
    // one domain module sanctioned to depend on lib/integrations —
    // ports only, no provider SDKs leak: implementations live in
    // lib/integrations/calendar and are injected by routes/handlers).
    files: ['lib/domain/sync/**/*.{ts,tsx}'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...domainDbImportPatterns,
            { regex: '^(next|react|react-dom)(/.*)?$' },
            { regex: '^(@/)?(components|app)(/.*)?$' },
            { regex: '^(\\.\\./)+(components|app)(/.*)?$' },
          ],
        },
      ],
    },
  },
  {
    // Stripe webhook ingestion (privileged.ts sanctioned use 11,
    // Phase 9 M7): signature-verified events resolve tenant from
    // account/session/payment rows on the privileged executor.
    // This one exact file.
    files: ['app/api/webhooks/stripe/route.ts'],
    rules: {
      'no-restricted-imports': [
        'error',
        { patterns: privilegedDbImportPatterns },
      ],
    },
  },
  {
    // Money maths on *_minor/amount/price/total/cost values only inside
    // lib/domain/money (T6).
    files: [
      'app/**/*.{ts,tsx}',
      'components/**/*.{ts,tsx}',
      'lib/**/*.{ts,tsx}',
      'tests/lint/**/*.{ts,tsx}',
    ],
    rules: {
      'bookwise/no-money-math-outside-domain': 'error',
    },
  },
  {
    files: ['lib/domain/money/**/*.{ts,tsx}'],
    rules: {
      'bookwise/no-money-math-outside-domain': 'off',
    },
  },
];
