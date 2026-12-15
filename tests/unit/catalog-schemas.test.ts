import { describe, expect, it } from 'vitest';
import {
  createServiceCatalogInput,
  setServiceResourcesInput,
  updateBookingSettingsInput,
  updateServiceInput,
} from '../../lib/domain/catalog/schema';
import { occupiedMinutes } from '../../lib/domain/catalog/addons';

function baseService(overrides: Record<string, unknown> = {}) {
  return {
    name: 'Haircut',
    durationMinutes: 30,
    priceMajor: '45.00',
    ...overrides,
  };
}

function fieldKeys(error: { issues: Array<{ path: PropertyKey[] }> }) {
  return error.issues.map((issue) => issue.path.join('.'));
}

describe('createServiceCatalogInput deposit consistency', () => {
  it('none with no amounts passes; none with an amount fails on that field', () => {
    expect(
      createServiceCatalogInput.safeParse(baseService({ depositMode: 'none' }))
        .success,
    ).toBe(true);
    const badValue = createServiceCatalogInput.safeParse(
      baseService({ depositMode: 'none', depositValueMinor: 100 }),
    );
    expect(badValue.success).toBe(false);
    if (!badValue.success) {
      expect(fieldKeys(badValue.error)).toContain('depositValueMinor');
    }
    const badPercent = createServiceCatalogInput.safeParse(
      baseService({ depositMode: 'none', depositPercentBps: 500 }),
    );
    expect(badPercent.success).toBe(false);
    if (!badPercent.success) {
      expect(fieldKeys(badPercent.error)).toContain('depositPercentBps');
    }
  });

  it('fixed needs a positive value; percent needs positive bps', () => {
    expect(
      createServiceCatalogInput.safeParse(
        baseService({ depositMode: 'fixed', depositValueMinor: 1000 }),
      ).success,
    ).toBe(true);
    const fixedNoValue = createServiceCatalogInput.safeParse(
      baseService({ depositMode: 'fixed' }),
    );
    expect(fixedNoValue.success).toBe(false);
    if (!fixedNoValue.success) {
      expect(fieldKeys(fixedNoValue.error)).toContain('depositValueMinor');
    }
    const fixedZero = createServiceCatalogInput.safeParse(
      baseService({ depositMode: 'fixed', depositValueMinor: 0 }),
    );
    expect(fixedZero.success).toBe(false);

    expect(
      createServiceCatalogInput.safeParse(
        baseService({ depositMode: 'percent', depositPercentBps: 1000 }),
      ).success,
    ).toBe(true);
    const percentNoBps = createServiceCatalogInput.safeParse(
      baseService({ depositMode: 'percent' }),
    );
    expect(percentNoBps.success).toBe(false);
    if (!percentNoBps.success) {
      expect(fieldKeys(percentNoBps.error)).toContain('depositPercentBps');
    }
  });

  it('full accepts any stored amounts (DDL clause unconditional)', () => {
    expect(
      createServiceCatalogInput.safeParse(
        baseService({ depositMode: 'full', depositPercentBps: 0 }),
      ).success,
    ).toBe(true);
    expect(
      createServiceCatalogInput.safeParse(baseService({ depositMode: 'full' }))
        .success,
    ).toBe(true);
  });

  it('omitted mode defaults to none: a stray amount fails', () => {
    const stray = createServiceCatalogInput.safeParse(
      baseService({ depositValueMinor: 500 }),
    );
    expect(stray.success).toBe(false);
  });
});

describe('createServiceCatalogInput capacity rules', () => {
  it('class needs capacity >= 2', () => {
    expect(
      createServiceCatalogInput.safeParse(
        baseService({ kind: 'class', capacity: 8 }),
      ).success,
    ).toBe(true);
    const tiny = createServiceCatalogInput.safeParse(
      baseService({ kind: 'class', capacity: 1 }),
    );
    expect(tiny.success).toBe(false);
    if (!tiny.success) {
      expect(fieldKeys(tiny.error)).toContain('capacity');
    }
  });

  it('appointment capacity must be 1 when stated', () => {
    expect(
      createServiceCatalogInput.safeParse(
        baseService({ kind: 'appointment', capacity: 1 }),
      ).success,
    ).toBe(true);
    const big = createServiceCatalogInput.safeParse(
      baseService({ kind: 'appointment', capacity: 4 }),
    );
    expect(big.success).toBe(false);
    if (!big.success) {
      expect(fieldKeys(big.error)).toContain('capacity');
    }
  });
});

describe('createServiceCatalogInput ranges and formats', () => {
  it('duration must be 5-1440 and a multiple of 5', () => {
    expect(
      createServiceCatalogInput.safeParse(baseService({ durationMinutes: 45 }))
        .success,
    ).toBe(true);
    for (const bad of [0, 7, 1441, 30.5]) {
      expect(
        createServiceCatalogInput.safeParse(
          baseService({ durationMinutes: bad }),
        ).success,
        `duration ${bad}`,
      ).toBe(false);
    }
  });

  it('buffers are 0-240', () => {
    expect(
      createServiceCatalogInput.safeParse(
        baseService({ bufferBeforeMinutes: 0, bufferAfterMinutes: 240 }),
      ).success,
    ).toBe(true);
    expect(
      createServiceCatalogInput.safeParse(
        baseService({ bufferBeforeMinutes: 241 }),
      ).success,
    ).toBe(false);
    expect(
      createServiceCatalogInput.safeParse(
        baseService({ bufferAfterMinutes: -1 }),
      ).success,
    ).toBe(false);
  });

  it('slug format: lowercase segments, no leading/trailing hyphen', () => {
    expect(
      createServiceCatalogInput.safeParse(baseService({ slug: 'hair-cut-2' }))
        .success,
    ).toBe(true);
    for (const bad of [
      'Hair Cut',
      '-lead',
      'trail-',
      'double--hyphen',
      'UPPER',
    ]) {
      expect(
        createServiceCatalogInput.safeParse(baseService({ slug: bad })).success,
        `slug ${bad}`,
      ).toBe(false);
    }
  });

  it("visibility enum includes 'link'", () => {
    expect(
      createServiceCatalogInput.safeParse(baseService({ visibility: 'link' }))
        .success,
    ).toBe(true);
    expect(
      createServiceCatalogInput.safeParse(
        baseService({ visibility: 'everywhere' }),
      ).success,
    ).toBe(false);
  });

  it('tax bps range 0-10000, nullable', () => {
    expect(
      createServiceCatalogInput.safeParse(baseService({ taxRateBps: 2000 }))
        .success,
    ).toBe(true);
    expect(
      createServiceCatalogInput.safeParse(baseService({ taxRateBps: null }))
        .success,
    ).toBe(true);
    expect(
      createServiceCatalogInput.safeParse(baseService({ taxRateBps: 10001 }))
        .success,
    ).toBe(false);
  });

  it('unknown keys are rejected (strictObject)', () => {
    expect(
      createServiceCatalogInput.safeParse(baseService({ tenantId: 'x' }))
        .success,
    ).toBe(false);
  });

  it('legacy onboarding payload still parses (subset compatibility)', () => {
    const parsed = createServiceCatalogInput.safeParse({
      name: 'Manual cut',
      durationMinutes: 30,
      priceMajor: '19.99',
      bufferAfterMinutes: 5,
      categoryName: 'Haircuts',
      showOnBookingPage: false,
    });
    expect(parsed.success).toBe(true);
  });
});

describe('updateServiceInput patch rules', () => {
  const base = { serviceId: 'svc-1' };

  it('fixed patch without a value passes schema (merged check is domain)', () => {
    expect(
      updateServiceInput.safeParse({ ...base, depositMode: 'fixed' }).success,
    ).toBe(true);
    expect(
      updateServiceInput.safeParse({
        ...base,
        depositMode: 'fixed',
        depositValueMinor: 0,
      }).success,
    ).toBe(false);
  });

  it('none patch with an amount fails on that field', () => {
    const bad = updateServiceInput.safeParse({
      ...base,
      depositMode: 'none',
      depositPercentBps: 250,
    });
    expect(bad.success).toBe(false);
    if (!bad.success) {
      expect(fieldKeys(bad.error)).toContain('depositPercentBps');
    }
  });

  it('class capacity patch below 2 fails', () => {
    expect(
      updateServiceInput.safeParse({ ...base, kind: 'class', capacity: 1 })
        .success,
    ).toBe(false);
  });
});

describe('setServiceResourcesInput requirement enum', () => {
  it("accepts 'required'/'optional', rejects 'none' (absence is none)", () => {
    const ok = setServiceResourcesInput.safeParse({
      serviceId: 'svc-1',
      links: [
        { resourceId: 'r1', requirement: 'required' },
        { resourceId: 'r2', requirement: 'optional' },
      ],
    });
    expect(ok.success).toBe(true);
    const bad = setServiceResourcesInput.safeParse({
      serviceId: 'svc-1',
      links: [{ resourceId: 'r1', requirement: 'none' }],
    });
    expect(bad.success).toBe(false);
  });
});

describe('updateBookingSettingsInput ranges', () => {
  it('granularity is the 0002 enum; hold 5-30; advance 1-730', () => {
    expect(
      updateBookingSettingsInput.safeParse({ slotGranularityMinutes: 15 })
        .success,
    ).toBe(true);
    expect(
      updateBookingSettingsInput.safeParse({ slotGranularityMinutes: 7 })
        .success,
    ).toBe(false);
    expect(
      updateBookingSettingsInput.safeParse({ holdMinutes: 31 }).success,
    ).toBe(false);
    expect(
      updateBookingSettingsInput.safeParse({ maxAdvanceDays: 0 }).success,
    ).toBe(false);
    expect(
      updateBookingSettingsInput.safeParse({ minNoticeMinutes: -5 }).success,
    ).toBe(false);
  });
});

describe('occupiedMinutes (§4.3 math)', () => {
  it('bufferBefore + duration + addons + bufferAfter', () => {
    const service = {
      durationMinutes: 30,
      bufferBeforeMinutes: 5,
      bufferAfterMinutes: 10,
    };
    expect(occupiedMinutes(service, [])).toBe(45);
    expect(
      occupiedMinutes(service, [
        { durationMinutes: 15 },
        { durationMinutes: 5 },
      ]),
    ).toBe(65);
  });
});
