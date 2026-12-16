// Email port (Phase 8 Ruling 4): the notification sender talks only
// to EmailPort. The default stub adapter records sends in memory and
// always succeeds (or follows an injected handler, which tests use to
// simulate hard bounces). Real SES wiring is Phase 12 — selecting it
// today fails loudly instead of silently dropping mail.

// Typed hard-bounce signal: providers throw this (never return it) and
// the sender flags the client + stops future email (job-07).
export class BounceError extends Error {
  readonly code = 'BOUNCE' as const;

  constructor(message = 'Hard bounce reported by provider') {
    super(message);
    this.name = 'BounceError';
  }
}

export interface EmailSendInput {
  to: string;
  fromName: string;
  fromAddress: string;
  subject: string;
  html: string;
  text: string;
}

export interface EmailSendResult {
  providerId: string;
}

export interface EmailPort {
  // Recorded on the delivery row (provider column).
  readonly provider: string;
  send(input: EmailSendInput): Promise<EmailSendResult>;
}

export type StubEmailHandler = (
  input: EmailSendInput,
) => Promise<EmailSendResult | void> | EmailSendResult | void;

export class StubEmailProvider implements EmailPort {
  readonly provider = 'stub';
  readonly sent: EmailSendInput[] = [];

  constructor(private readonly handler?: StubEmailHandler) {}

  async send(input: EmailSendInput): Promise<EmailSendResult> {
    let providerId: string | null = null;
    if (this.handler) {
      const result = await this.handler(input);
      providerId = result?.providerId ?? null;
    }
    // Recorded only once the provider accepted the message; a thrown
    // BounceError above leaves no record, mirroring a real provider.
    this.sent.push(input);
    return { providerId: providerId ?? `stub-email-${this.sent.length}` };
  }
}

export function createEmailPort(
  env: Record<string, string | undefined> = process.env,
): EmailPort {
  const provider = (env.EMAIL_PROVIDER ?? 'stub').trim().toLowerCase();
  if (provider === '' || provider === 'stub') {
    return new StubEmailProvider();
  }
  if (provider === 'ses') {
    throw new Error('SES provider not wired until Phase 12');
  }
  throw new Error(`Unknown EMAIL_PROVIDER "${provider}" (expected stub|ses)`);
}

// Closed-variable substitution (07 §5.1): {{var}} resolves from vars,
// anything else — unknown names, typos — renders as ''. No code, ever.
export function substituteVariables(
  text: string,
  vars: Record<string, string>,
): string {
  return text.replace(
    /\{\{\s*([A-Za-z0-9_.]+)\s*\}\}/g,
    (_match, key: string) => vars[key] ?? '',
  );
}

export interface EmailTemplateText {
  subject?: string | null;
  bodyHtml?: string | null;
  bodyText?: string | null;
}

export function renderTemplate(
  template: EmailTemplateText,
  vars: Record<string, string>,
): { subject: string; bodyHtml: string; bodyText: string } {
  return {
    subject: substituteVariables(template.subject ?? '', vars),
    bodyHtml: substituteVariables(template.bodyHtml ?? '', vars),
    bodyText: substituteVariables(template.bodyText ?? '', vars),
  };
}

// Public manage link (workflow 01 §8): /b/{slug}/manage/{token}, on
// APP_URL when configured, relative otherwise.
export function buildManageUrl(
  slug: string,
  token: string,
  env: Record<string, string | undefined> = process.env,
): string {
  const base = (env.APP_URL ?? '').replace(/\/+$/, '');
  return `${base}/b/${slug}/manage/${encodeURIComponent(token)}`;
}
