import { EmptyState } from '@/components/ui/empty-state';
import { loadFormsPageData } from '@/lib/actions/handlers';
import { PageHeader } from '@/components/ui/page-header';
import { requireTenantContext } from '../../guard';
import { FormsBuilder } from './forms-builder';

// Intake forms settings (workflow 06 §3.1): owner/manager surface
// mirroring locations (form writes require service:write, which is
// owner/manager only). The loader returns active forms with field
// and submission counts; archived forms leave the list by design.

export default async function FormsSettingsPage() {
  const ctx = await requireTenantContext();
  const role = ctx.role as NonNullable<typeof ctx.role>;

  if (role !== 'owner' && role !== 'manager') {
    return (
      <EmptyState
        title="Only owners and managers can change forms"
        message="Your account settings are under Settings → Account."
      />
    );
  }

  let forms: Awaited<ReturnType<typeof loadFormsPageData>> | null = null;
  try {
    forms = await loadFormsPageData();
  } catch {
    forms = null;
  }

  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Forms"
        description="Intake forms clients complete before services that need one. Sensitive answers are encrypted."
      />
      {forms === null ? (
        <EmptyState
          title="Forms unavailable"
          message="We couldn't load your forms. Try again."
        />
      ) : (
        <FormsBuilder initialForms={forms} />
      )}
    </div>
  );
}
