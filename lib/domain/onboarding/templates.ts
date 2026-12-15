import type { ServiceSegment } from '../tenancy/schema';

// Step-3 service templates (07-workflows/05 §1.4 + plan ruling:
// "0014 template defaults" are code constants, no table). Each
// segment pre-fills 3–6 REAL services: durationMinutes (DDL 5–1440,
// %5), priceMajor as a decimal string in major units ("45.00" —
// whole amounts so exponent-0 currencies like JPY accept them as-is),
// bufferAfterMinutes (DDL 0–240), and the category the service is
// created under. The class segment creates kind='class' services.

export interface TemplateService {
  name: string;
  durationMinutes: number;
  priceMajor: string;
  bufferAfterMinutes: number;
  categoryName: string;
}

export interface SegmentTemplate {
  segment: ServiceSegment;
  label: string;
  services: TemplateService[];
}

export const SERVICE_TEMPLATES: SegmentTemplate[] = [
  {
    segment: 'barber',
    label: 'Barber',
    services: [
      {
        name: 'Haircut',
        durationMinutes: 45,
        priceMajor: '45.00',
        bufferAfterMinutes: 10,
        categoryName: 'Haircuts',
      },
      {
        name: 'Skin fade',
        durationMinutes: 40,
        priceMajor: '40.00',
        bufferAfterMinutes: 10,
        categoryName: 'Haircuts',
      },
      {
        name: 'Cut & beard',
        durationMinutes: 60,
        priceMajor: '65.00',
        bufferAfterMinutes: 10,
        categoryName: 'Haircuts',
      },
      {
        name: 'Beard trim',
        durationMinutes: 20,
        priceMajor: '25.00',
        bufferAfterMinutes: 5,
        categoryName: 'Beard',
      },
      {
        name: 'Kids cut',
        durationMinutes: 30,
        priceMajor: '30.00',
        bufferAfterMinutes: 5,
        categoryName: 'Haircuts',
      },
    ],
  },
  {
    segment: 'salon',
    label: 'Salon',
    services: [
      {
        name: 'Cut & finish',
        durationMinutes: 60,
        priceMajor: '75.00',
        bufferAfterMinutes: 10,
        categoryName: 'Cutting',
      },
      {
        name: 'Wash & blow-dry',
        durationMinutes: 45,
        priceMajor: '55.00',
        bufferAfterMinutes: 10,
        categoryName: 'Styling',
      },
      {
        name: 'Occasion styling',
        durationMinutes: 60,
        priceMajor: '85.00',
        bufferAfterMinutes: 10,
        categoryName: 'Styling',
      },
      {
        name: 'Full colour',
        durationMinutes: 90,
        priceMajor: '95.00',
        bufferAfterMinutes: 15,
        categoryName: 'Colour',
      },
      {
        name: 'Balayage',
        durationMinutes: 120,
        priceMajor: '140.00',
        bufferAfterMinutes: 15,
        categoryName: 'Colour',
      },
    ],
  },
  {
    segment: 'nails',
    label: 'Nails',
    services: [
      {
        name: 'Gel manicure',
        durationMinutes: 45,
        priceMajor: '45.00',
        bufferAfterMinutes: 5,
        categoryName: 'Manicures',
      },
      {
        name: 'Gel pedicure',
        durationMinutes: 60,
        priceMajor: '55.00',
        bufferAfterMinutes: 10,
        categoryName: 'Pedicures',
      },
      {
        name: 'Nail art',
        durationMinutes: 60,
        priceMajor: '65.00',
        bufferAfterMinutes: 10,
        categoryName: 'Art',
      },
      {
        name: 'Extensions',
        durationMinutes: 90,
        priceMajor: '85.00',
        bufferAfterMinutes: 15,
        categoryName: 'Extensions',
      },
    ],
  },
  {
    segment: 'massage',
    label: 'Massage',
    services: [
      {
        name: 'Express back & shoulders',
        durationMinutes: 30,
        priceMajor: '40.00',
        bufferAfterMinutes: 5,
        categoryName: 'Massage',
      },
      {
        name: 'Relaxation massage',
        durationMinutes: 60,
        priceMajor: '60.00',
        bufferAfterMinutes: 5,
        categoryName: 'Massage',
      },
      {
        name: 'Deep tissue massage',
        durationMinutes: 60,
        priceMajor: '75.00',
        bufferAfterMinutes: 10,
        categoryName: 'Massage',
      },
      {
        name: 'Hot stone massage',
        durationMinutes: 75,
        priceMajor: '85.00',
        bufferAfterMinutes: 10,
        categoryName: 'Massage',
      },
    ],
  },
  {
    segment: 'clinic',
    label: 'Clinic',
    services: [
      {
        name: 'Consultation',
        durationMinutes: 30,
        priceMajor: '80.00',
        bufferAfterMinutes: 5,
        categoryName: 'Consultations',
      },
      {
        name: 'Skin consultation',
        durationMinutes: 45,
        priceMajor: '95.00',
        bufferAfterMinutes: 5,
        categoryName: 'Consultations',
      },
      {
        name: 'Treatment session',
        durationMinutes: 60,
        priceMajor: '120.00',
        bufferAfterMinutes: 10,
        categoryName: 'Treatments',
      },
    ],
  },
  {
    segment: 'class',
    label: 'Class',
    services: [
      {
        name: 'Meditation session',
        durationMinutes: 40,
        priceMajor: '18.00',
        bufferAfterMinutes: 0,
        categoryName: 'Classes',
      },
      {
        name: 'Spin class',
        durationMinutes: 45,
        priceMajor: '22.00',
        bufferAfterMinutes: 5,
        categoryName: 'Classes',
      },
      {
        name: 'Pilates class',
        durationMinutes: 50,
        priceMajor: '28.00',
        bufferAfterMinutes: 5,
        categoryName: 'Classes',
      },
      {
        name: 'Yoga class',
        durationMinutes: 60,
        priceMajor: '25.00',
        bufferAfterMinutes: 5,
        categoryName: 'Classes',
      },
    ],
  },
];

export function templateForSegment(
  segment: ServiceSegment,
): SegmentTemplate | null {
  return SERVICE_TEMPLATES.find((t) => t.segment === segment) ?? null;
}

/** Capacity for class-segment services (seed precedent: 8). */
export const CLASS_CAPACITY = 8;
