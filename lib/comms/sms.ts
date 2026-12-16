// SMS port (Phase 8 Ruling 4): mirrors lib/comms/email.ts. The stub
// adapter records sends; real Twilio wiring is Phase 12 and selecting
// it today fails loudly rather than silently dropping texts.

export interface SmsSendInput {
  to: string;
  body: string;
}

export interface SmsSendResult {
  providerId: string;
  segments: number;
}

export interface SmsPort {
  // Recorded on the delivery row (provider column).
  readonly provider: string;
  send(input: SmsSendInput): Promise<SmsSendResult>;
}

// GSM-7-ish segment count (07 §5.3): one segment holds 160 chars,
// concatenated segments hold 153 each. Pure — shared by the template
// editor and the stub provider.
export function segmentCount(body: string): number {
  if (body.length <= 160) {
    return 1;
  }
  return Math.ceil(body.length / 153);
}

export type StubSmsHandler = (
  input: SmsSendInput,
) => Promise<SmsSendResult | void> | SmsSendResult | void;

export class StubSmsProvider implements SmsPort {
  readonly provider = 'stub';
  readonly sent: SmsSendInput[] = [];

  constructor(private readonly handler?: StubSmsHandler) {}

  async send(input: SmsSendInput): Promise<SmsSendResult> {
    let result: SmsSendResult | void = undefined;
    if (this.handler) {
      result = await this.handler(input);
    }
    this.sent.push(input);
    return {
      providerId: result?.providerId ?? `stub-sms-${this.sent.length}`,
      segments: result?.segments ?? segmentCount(input.body),
    };
  }
}

export function createSmsPort(
  env: Record<string, string | undefined> = process.env,
): SmsPort {
  const provider = (env.SMS_PROVIDER ?? 'stub').trim().toLowerCase();
  if (provider === '' || provider === 'stub') {
    return new StubSmsProvider();
  }
  if (provider === 'twilio') {
    throw new Error('Twilio provider not wired until Phase 12');
  }
  throw new Error(`Unknown SMS_PROVIDER "${provider}" (expected stub|twilio)`);
}
