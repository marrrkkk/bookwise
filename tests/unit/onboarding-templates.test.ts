import { describe, expect, it } from 'vitest';
import {
  SERVICE_TEMPLATES,
  templateForSegment,
} from '../../lib/domain/onboarding/templates';
import { SERVICE_SEGMENTS } from '../../lib/domain/tenancy/schema';
import { toMinorUnits } from '../../lib/domain/catalog/pricing';

describe('service templates (workflow §1.4)', () => {
  it('covers exactly the six segments', () => {
    expect(SERVICE_TEMPLATES.map((t) => t.segment)).toEqual([
      ...SERVICE_SEGMENTS,
    ]);
    for (const segment of SERVICE_SEGMENTS) {
      expect(templateForSegment(segment)?.segment).toBe(segment);
    }
  });

  it('each template has 3-6 services with DDL-valid fields', () => {
    for (const template of SERVICE_TEMPLATES) {
      expect(template.services.length).toBeGreaterThanOrEqual(3);
      expect(template.services.length).toBeLessThanOrEqual(6);
      for (const service of template.services) {
        expect(service.name.trim().length).toBeGreaterThanOrEqual(1);
        expect(service.name.length).toBeLessThanOrEqual(120);
        expect(service.durationMinutes).toBeGreaterThanOrEqual(5);
        expect(service.durationMinutes).toBeLessThanOrEqual(1440);
        expect(service.durationMinutes % 5).toBe(0);
        expect(service.bufferAfterMinutes).toBeGreaterThanOrEqual(0);
        expect(service.bufferAfterMinutes).toBeLessThanOrEqual(240);
        expect(service.categoryName.length).toBeGreaterThanOrEqual(1);
        expect(service.categoryName.length).toBeLessThanOrEqual(80);
        // Whole major amounts convert in both exponent flavours.
        expect(() => toMinorUnits(service.priceMajor, 0)).not.toThrow();
        expect(() => toMinorUnits(service.priceMajor, 2)).not.toThrow();
      }
    }
  });

  it('class template services are class-kind candidates (capacity handled at insert)', () => {
    const klass = templateForSegment('class');
    expect(klass?.services.length).toBeGreaterThanOrEqual(3);
  });
});
