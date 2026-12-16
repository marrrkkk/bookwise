// Catalogue record shapes shared by the services server pages and
// their client components. These mirror the 0005 columns verbatim
// (camelCase per the tenancy schema convention); the handlers'
// loaders (lib/actions/handlers.ts) return these shapes. Kept in
// app/ so pages cast loader results defensively while C-A's loader
// names settle (see task-cb-report.md).

export type ServiceKind = 'appointment' | 'class';
export type ServiceVisibility = 'public' | 'link' | 'hidden';
export type DepositMode = 'none' | 'fixed' | 'percent' | 'full';
export type ResourceRequirement = 'required' | 'optional';

export interface ServiceRecord {
  id: string;
  categoryId: string | null;
  kind: ServiceKind;
  name: string;
  slug: string;
  description: string | null;
  imageUrl: string | null;
  color: string | null;
  durationMinutes: number;
  bufferBeforeMinutes: number;
  bufferAfterMinutes: number;
  priceMinorUnits: number;
  taxRateBps: number | null;
  taxInclusive: boolean;
  visibility: ServiceVisibility;
  minNoticeMinutes: number | null;
  maxAdvanceDays: number | null;
  maxPerClientPerDay: number | null;
  requiresApproval: boolean;
  depositMode: DepositMode;
  depositValueMinorUnits: number | null;
  depositPercentBps: number | null;
  intakeFormId: string | null;
  capacity: number;
  position: number;
  archivedAt: string | null;
}

export interface CategoryRecord {
  id: string;
  name: string;
  description: string | null;
  position: number;
  archivedAt: string | null;
}

export interface AddonRecord {
  id: string;
  name: string;
  durationMinutes: number;
  priceMinorUnits: number;
  archivedAt: string | null;
}

export interface ResourceRecord {
  id: string;
  locationId: string;
  locationName?: string | null;
  name: string;
  kind: string;
  description: string | null;
  isActive: boolean;
  archivedAt: string | null;
}

export interface LocationOption {
  id: string;
  name: string;
}

export interface StaffOption {
  staffProfileId: string;
  displayName: string;
  color: string | null;
}

export interface StaffServiceAssignment {
  staffProfileId: string;
  durationMinutes: number | null;
  priceMinorUnits: number | null;
  isAvailable: boolean;
}

export interface ServiceResourceLink {
  resourceId: string;
  requirement: ResourceRequirement;
}

export interface ServiceAddonLink {
  addonId: string;
  position: number;
}

export interface ServicesPageData {
  services: ServiceRecord[];
  categories: CategoryRecord[];
  currency: string;
}

export interface IntakeFormOption {
  id: string;
  name: string;
  isRequired: boolean;
}

export interface ServiceEditorData {
  /** Null only for the 'new' sentinel (create mode). */
  service: ServiceRecord | null;
  categories: CategoryRecord[];
  staff: StaffOption[];
  staffAssignments: StaffServiceAssignment[];
  resources: ResourceRecord[];
  locations: LocationOption[];
  resourceLinks: ServiceResourceLink[];
  addons: AddonRecord[];
  addonLinks: ServiceAddonLink[];
  currency: string;
  /** Additive (Phase 7 F4): active intake forms for the Forms tab. */
  forms?: IntakeFormOption[];
}

export interface CategoriesPageData {
  categories: CategoryRecord[];
}

export interface AddonsPageData {
  addons: AddonRecord[];
  currency: string;
}

export interface BookingSettingsRecord {
  slotGranularityMinutes: number;
  minNoticeMinutes: number;
  maxAdvanceDays: number;
  holdMinutes: number;
  allowAnyStaff: boolean;
  showUnavailableSlots: boolean;
  allowGuestBooking: boolean;
}

export interface BookingSettingsPageData {
  settings: BookingSettingsRecord;
}
