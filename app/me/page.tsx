import { MeEntryClient } from './me-entry-client';

// Tenant-less /me entry: explainer + business-code form. The portal
// itself lives at /me/[slug] (one area per business, workflow §9).
export default function MeEntryPage() {
  return <MeEntryClient />;
}
