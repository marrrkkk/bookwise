import { getFormByTokenHandler } from '@/lib/actions/booking-handlers';
import { FormClient } from './form-client';

// Public intake form (workflow 06 §3.2/§3.3): the manage token in
// the URL is the credential. The server core resolves the booked
// service's attached form (metadata only, never answers) plus the
// latest submission in masked form. No form (or a dead token)
// renders the honest unavailable sentence.

export default async function IntakeFormPage({
  params,
}: {
  params: Promise<{ slug: string; token: string }>;
}) {
  const { slug, token } = await params;
  const result = await getFormByTokenHandler({}, { token }).catch(() => null);

  if (!result?.ok || !result.data.form) {
    return (
      <div className="flex flex-col gap-3">
        <h1 className="text-xl font-semibold text-text-primary">Intake form</h1>
        <p className="text-base text-text-secondary">
          This form is no longer available.
        </p>
        <p>
          <a
            className="text-text-brand underline"
            href={`/b/${slug}/manage/${encodeURIComponent(token)}`}
          >
            Back to your appointment
          </a>
        </p>
      </div>
    );
  }

  return (
    <FormClient
      token={token}
      form={result.data.form}
      existingSubmission={result.data.existingSubmission}
    />
  );
}
