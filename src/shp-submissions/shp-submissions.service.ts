import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { ReviewShpSubmissionDto } from './dto/review-shp-submission.dto';
import { SaveShpDraftDto } from './dto/save-shp-draft.dto';
import { SubmitShpProfileDto } from './dto/submit-shp-profile.dto';
import {
  SHP_LGA_NAMES,
  SHP_PROGRAMMES_META,
  ShpAnalyticsSyncService,
} from './shp-analytics-sync.service';
import { CloudinaryService } from './cloudinary.service';

export interface BaselineLgaItem {
  id: string;
  name: string;
  wards: number | null;
  lpop: number | null;
}

export interface BaselineCoverageMetaItem {
  source: string | null;
  dataYear: string | null;
  calendarYear: number | null;
}

export interface PreviousPopulationBaseline {
  year: number;
  tpop: number | null;
  lpop: Record<string, number>;
  lgas?: BaselineLgaItem[];
  scorecardPrev?: Record<string, 'G' | 'R' | null>;
  coverageMeta?: Record<string, BaselineCoverageMetaItem>;
}

export interface AuthReqUser {
  id: number;
  email: string;
  username: string;
  role: string;
  state: string;
  assignedSections?: string[];
}

const NATIONAL_ROLES = new Set([
  'ngf',
  'h-admin',
  's-admin',
  'admin',
  'administrator',
]);

const SECTION_IDS = ['dem', 'cap', 'fin', 'sc', 'cov', 'inn'];

const ESSENTIAL_SERVICE_FIELDS: Array<{ id: string; label: string }> = [
  { id: 'svc_anc', label: 'Facilities providing ANC services' },
  { id: 'svc_del', label: 'Facilities providing delivery services' },
  { id: 'svc_imm', label: 'Facilities providing immunisation services' },
  { id: 'svc_fp', label: 'Facilities providing family planning services' },
  {
    id: 'svc_gmp',
    label: 'Facilities providing growth monitoring and promotion services',
  },
  { id: 'svc_atm', label: 'Facilities providing ATM services' },
];

const FACILITY_DISTRIBUTION_KEYS = [
  'fac_pri_pub',
  'fac_pri_pvt',
  'fac_sec_pub',
  'fac_sec_pvt',
  'fac_ter_pub',
  'fac_ter_pvt',
];

const REVIEW_CHECK_FIELDS: Array<{ id: string; label: string }> = [
  { id: 'rev_p1', label: 'Demographics pre-filled figures review' },
  { id: 'rev_p7', label: 'Training institutions review' },
  { id: 'rev_p8', label: 'Health finance budget review' },
  { id: 'rev_p9', label: 'Programme spending review' },
  { id: 'rev_p16', label: 'Access & service utilisation review' },
  { id: 'rev_p17', label: 'Health outcomes review' },
];

@Injectable()
export class ShpSubmissionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly analyticsSync: ShpAnalyticsSyncService,
    private readonly cloudinary: CloudinaryService = new CloudinaryService(),
  ) {}

  private normalizeRole(role?: string): string {
    return (role ?? '').trim().toLowerCase();
  }

  private isNationalRole(role?: string): boolean {
    return NATIONAL_ROLES.has(this.normalizeRole(role));
  }

  private resolveTargetState(user: AuthReqUser, requestedState?: string): string {
    const isNational = this.isNationalRole(user.role);
    if (isNational && requestedState && requestedState !== 'All') {
      return requestedState.trim();
    }
    if (user.state && user.state !== 'All') {
      return user.state.trim();
    }
    return 'Abia';
  }

  private stampNow(): string {
    return new Date().toLocaleString('en-GB', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
    });
  }

  private async notifyRoleGroup(params: {
    group: 'officer' | 'mda' | 'commissioner' | 'ngf';
    state: string;
    year: number;
    text: string;
    excludeUserId?: number;
  }) {
    const roleMatches =
      params.group === 'officer'
        ? ['dhprs']
        : params.group === 'mda'
          ? ['mda']
          : params.group === 'commissioner'
            ? ['hch']
            : Array.from(NATIONAL_ROLES);

    const stateScoped = params.group !== 'ngf';
    const users = await this.prisma.user.findMany({
      where: {
        isActive: true,
        role: { in: roleMatches },
        ...(stateScoped
          ? { state: { equals: params.state, mode: 'insensitive' } }
          : {}),
        ...(params.excludeUserId ? { id: { not: params.excludeUserId } } : {}),
      },
      select: { id: true },
    });

    const data =
      users.length > 0
        ? users.map((u) => ({
            recipientGroup: params.group,
            userId: u.id,
            state: params.state,
            year: params.year,
            commentId: null,
            text: params.text,
            read: false,
          }))
        : [
            {
              recipientGroup: params.group,
              userId: null,
              state: params.state,
              year: params.year,
              commentId: null,
              text: params.text,
              read: false,
            },
          ];

    await this.prisma.shp_Notification.createMany({ data });
  }

  private async findSubmission(state: string, year: number) {
    return this.prisma.shp_Submission.findFirst({
      where: {
        state: { equals: state, mode: 'insensitive' },
        year,
      },
    });
  }

  private normalizeNameKey(value?: string | null): string {
    return (value ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  private getStateQueryVariants(state: string): string[] {
    const trimmed = state.trim();
    const norm = trimmed.toLowerCase();
    const variants = new Set<string>([trimmed]);
    if (norm === 'nasarawa' || norm === 'nassarawa') {
      variants.add('Nasarawa');
      variants.add('Nassarawa');
    } else if (norm === 'fct' || norm === 'federal capital territory') {
      variants.add('Federal Capital Territory');
      variants.add('FCT');
    }
    return Array.from(variants);
  }

  private round2(value: number): number {
    return Math.round(value * 100) / 100;
  }

  private resolveTargetBaselineYear(year: number): number {
    return Math.min(year - 1, 2025);
  }

  private pickTargetYear<T extends { year?: number | null }>(
    rows: T[],
    preferredYear: number,
  ): number | null {
    const years = rows
      .map((r) => r.year)
      .filter((y): y is number => typeof y === 'number');
    if (years.length === 0) return null;
    if (years.includes(preferredYear)) return preferredYear;
    return Math.max(...years);
  }

  private prioritizeYear<T>(
    rows: T[],
    getYear: (r: T) => number | null | undefined,
    preferredYear: number,
  ): T[] {
    return [...rows].sort((a, b) => {
      const ya = getYear(a) ?? 0;
      const yb = getYear(b) ?? 0;
      if (ya === preferredYear && yb !== preferredYear) return -1;
      if (yb === preferredYear && ya !== preferredYear) return 1;
      return yb - ya;
    });
  }

  private matchProgrammeIndex(raw?: string | null): number {
    const key = this.normalizeNameKey(raw);
    if (!key) return -1;
    const direct = SHP_PROGRAMMES_META.findIndex(
      (p) => this.normalizeNameKey(p) === key,
    );
    if (direct !== -1) return direct;

    const aliases: Record<string, number> = {
      governance: 0,
      community: 1,
      essentialpackage: 2,
      essentialhealthpackage: 2,
      essentialpackageofhealthservices: 2,
      humanresourcesforhealth: 3,
      humanresourceforhealth: 3,
      infrastructure: 4,
      supply: 5,
      his: 6,
      healthinformationsystems: 6,
      security: 7,
      uhc: 8,
      financialprotection: 8,
      unclassified: 9,
    };
    return aliases[key] ?? -1;
  }

  private async getPreviousYearFinanceBaseline(
    state: string,
    year: number,
    tpop: number | null,
  ): Promise<Record<string, number>> {
    const prevYear = this.resolveTargetBaselineYear(year);
    const stateVariants = this.getStateQueryVariants(state);

    const [prevSub, finRows, perCapitaRows] = await Promise.all([
      this.findSubmission(state, prevYear),
      this.prisma.health_Fin.findMany({
        where: {
          OR: stateVariants.map((s) => ({
            state: { equals: s, mode: 'insensitive' as const },
          })),
          year: { lt: year },
        },
        orderBy: { year: 'desc' },
      }),
      this.prisma.lGA_Per_Capita.findMany({
        where: {
          OR: stateVariants.map((s) => ({
            state: { equals: s, mode: 'insensitive' as const },
          })),
          year: { lt: year },
        },
        orderBy: { year: 'desc' },
      }),
    ]);

    const finTargetYear = this.pickTargetYear(finRows, prevYear) ?? prevYear;
    const scopedFinRows = finRows.filter((r) => r.year === finTargetYear);

    const pcTargetYear = this.pickTargetYear(perCapitaRows, prevYear) ?? prevYear;
    const scopedPerCapitaRows = perCapitaRows.filter(
      (r) => r.year === pcTargetYear,
    );

    const result: Record<string, number> = {};
    const prevSubValues = ((prevSub?.values as Record<string, any>) ??
      {}) as Record<string, any>;

    // 1. Copy any explicit finance values saved on the prior year's SHP submission
    const financeKeys = [
      'fin_sb',
      'fin_sbc',
      'fin_sbr',
      'fin_hb',
      'fin_hbc',
      'fin_hbr',
      'fin_sp',
      'fin_spc',
      'fin_spr',
      'fin_hp',
      'fin_hpc',
      'fin_hpr',
      'fin_pc',
      'fin_phc',
      'fin_shc',
    ];
    for (const k of financeKeys) {
      if (typeof prevSubValues[k] === 'number' && Number.isFinite(prevSubValues[k])) {
        result[k] = prevSubValues[k];
      }
    }
    SHP_PROGRAMMES_META.forEach((_, idx) => {
      for (const suffix of ['b', 'a'] as const) {
        const key = `pg${idx}_${suffix}`;
        if (
          typeof prevSubValues[key] === 'number' &&
          Number.isFinite(prevSubValues[key])
        ) {
          result[key] = prevSubValues[key];
        }
      }
    });

    // 2. Hydrate from previous year's uploaded/synced Health_Fin analytics rows
    const moneyRows = scopedFinRows.filter((row) => {
      const cat = (row.category ?? '').toLowerCase();
      const ind = (row.indicator ?? '').toLowerCase();
      return (
        typeof row.value === 'number' &&
        Number.isFinite(row.value) &&
        cat !== 'indicator' &&
        !ind.includes('%')
      );
    });

    if (moneyRows.length > 0) {
      const maxAbs = Math.max(
        ...moneyRows.map((r) => Math.abs(Number(r.value) || 0)),
      );
      // Excel uploads store raw Naira (e.g. 19,353,415,140), while SHP sync stores ₦ billions (< 100,000).
      const divisor = maxAbs >= 100_000 ? 1_000_000_000 : 1;
      const toBn = (v: number) => this.round2(v / divisor);

      let sbc = 0;
      let hasSbc = false;
      let sbr = 0;
      let hasSbr = false;
      let sbTotalOnly = 0;
      let hasSbTotalOnly = false;

      let hbc = 0;
      let hasHbc = false;
      let hbr = 0;
      let hasHbr = false;
      let hbTotalOnly = 0;
      let hasHbTotalOnly = false;

      let spc = 0;
      let hasSpc = false;
      let spr = 0;
      let hasSpr = false;
      let spTotalOnly = 0;
      let hasSpTotalOnly = false;

      let hpc = 0;
      let hasHpc = false;
      let hpr = 0;
      let hasHpr = false;
      let hpTotalOnly = 0;
      let hasHpTotalOnly = false;

      let phc = 0;
      let hasPhc = false;
      let shc = 0;
      let hasShc = false;

      const progTotals: Record<string, number> = {};

      for (const row of moneyRows) {
        const val = toBn(Number(row.value));
        const cat = (row.category ?? '').trim().toLowerCase();
        const ind = (row.indicator ?? '').trim().toLowerCase();
        const exp = (row.expenditure_type ?? '').trim().toLowerCase();
        const prog = (row.program_classification ?? '').trim();

        const isBudgeted = cat.includes('budget');
        const isActual =
          cat === 'actual' ||
          cat.includes('perf') ||
          cat.includes('spend') ||
          cat.includes('exp');

        const isCap = exp === 'capital' || exp.includes('cap');
        const isRec =
          exp === 'recurrent' ||
          exp === 'overhead' ||
          exp === 'personnel' ||
          exp.includes('rec') ||
          exp.includes('over') ||
          exp.includes('pers');

        if (ind === 'state budget') {
          if (isBudgeted) {
            if (isCap) {
              sbc += val;
              hasSbc = true;
            } else if (isRec) {
              sbr += val;
              hasSbr = true;
            } else {
              sbTotalOnly += val;
              hasSbTotalOnly = true;
            }
          } else if (isActual) {
            if (isCap) {
              spc += val;
              hasSpc = true;
            } else if (isRec) {
              spr += val;
              hasSpr = true;
            } else {
              spTotalOnly += val;
              hasSpTotalOnly = true;
            }
          }
        } else if (ind === 'health budget') {
          if (isBudgeted) {
            if (isCap) {
              hbc += val;
              hasHbc = true;
            } else if (isRec) {
              hbr += val;
              hasHbr = true;
            } else {
              hbTotalOnly += val;
              hasHbTotalOnly = true;
            }
          } else if (isActual) {
            if (isCap) {
              hpc += val;
              hasHpc = true;
            } else if (isRec) {
              hpr += val;
              hasHpr = true;
            } else {
              hpTotalOnly += val;
              hasHpTotalOnly = true;
            }
          }
        }

        // Care level rows if explicitly tagged
        const careSource = `${ind} ${exp} ${prog.toLowerCase()}`;
        if (isBudgeted) {
          if (
            careSource.includes('phc') ||
            careSource.includes('primary health')
          ) {
            phc += val;
            hasPhc = true;
          } else if (
            careSource.includes('shc') ||
            careSource.includes('thc') ||
            careSource.includes('secondary') ||
            careSource.includes('tertiary')
          ) {
            shc += val;
            hasShc = true;
          }
        }

        // Programme classification rows
        const progIdx = this.matchProgrammeIndex(prog || row.indicator);
        if (progIdx !== -1) {
          if (isBudgeted) {
            const k = `pg${progIdx}_b`;
            progTotals[k] = this.round2((progTotals[k] ?? 0) + val);
          } else if (isActual) {
            const k = `pg${progIdx}_a`;
            progTotals[k] = this.round2((progTotals[k] ?? 0) + val);
          }
        }
      }

      const setIfMissing = (key: string, val: number) => {
        if (result[key] === undefined) {
          result[key] = this.round2(val);
        }
      };

      if (hasSbc) setIfMissing('fin_sbc', sbc);
      if (hasSbr) setIfMissing('fin_sbr', sbr);
      if (hasSbc || hasSbr) {
        setIfMissing('fin_sb', sbc + sbr);
      } else if (hasSbTotalOnly) {
        setIfMissing('fin_sb', sbTotalOnly);
      }

      if (hasHbc) setIfMissing('fin_hbc', hbc);
      if (hasHbr) setIfMissing('fin_hbr', hbr);
      if (hasHbc || hasHbr) {
        setIfMissing('fin_hb', hbc + hbr);
      } else if (hasHbTotalOnly) {
        setIfMissing('fin_hb', hbTotalOnly);
      }

      if (hasSpc) setIfMissing('fin_spc', spc);
      if (hasSpr) setIfMissing('fin_spr', spr);
      if (hasSpc || hasSpr) {
        setIfMissing('fin_sp', spc + spr);
      } else if (hasSpTotalOnly) {
        setIfMissing('fin_sp', spTotalOnly);
      }

      if (hasHpc) setIfMissing('fin_hpc', hpc);
      if (hasHpr) setIfMissing('fin_hpr', hpr);
      if (hasHpc || hasHpr) {
        setIfMissing('fin_hp', hpc + hpr);
      } else if (hasHpTotalOnly) {
        setIfMissing('fin_hp', hpTotalOnly);
      }

      if (hasPhc) setIfMissing('fin_phc', phc);
      if (hasShc) setIfMissing('fin_shc', shc);

      for (const [k, val] of Object.entries(progTotals)) {
        setIfMissing(k, val);
      }
    }

    // 3. Per capita in Naira
    if (result.fin_pc === undefined) {
      if (typeof result.fin_hb === 'number' && tpop && tpop > 0) {
        result.fin_pc = this.round2((result.fin_hb * 1_000_000_000) / tpop);
      } else if (scopedPerCapitaRows.length > 0) {
        const validPc = scopedPerCapitaRows
          .map((r) => Number(r.per_capita))
          .filter((n) => Number.isFinite(n) && n > 0);
        if (validPc.length > 0) {
          const avg = validPc.reduce((a, b) => a + b, 0) / validPc.length;
          result.fin_pc = this.round2(avg);
        }
      }
    }

    return result;
  }

  private mergeFinancePrefill(
    values: Record<string, any>,
    financeBaseline: Record<string, number>,
  ): Record<string, any> {
    const merged: Record<string, any> = { ...values };
    for (const [key, val] of Object.entries(financeBaseline)) {
      if (merged[key] === undefined || merged[key] === null) {
        merged[key] = val;
      }
    }
    return merged;
  }

  private async getPreviousYearPopulationBaseline(
    state: string,
    year: number,
  ): Promise<PreviousPopulationBaseline> {
    const prevYear = this.resolveTargetBaselineYear(year);
    const stateVariants = this.getStateQueryVariants(state);
    const stateOr = stateVariants.map((s) => ({
      state: { equals: s, mode: 'insensitive' as const },
    }));

    const [prevSub, rawDemRows, rawLgaRows] = await Promise.all([
      this.findSubmission(state, prevYear),
      this.prisma.demography.findMany({
        where: {
          OR: stateOr,
          year: { lt: year },
        },
        orderBy: { year: 'desc' },
        select: { year: true, indicator: true, value: true },
      }),
      this.prisma.demography_LGA.findMany({
        where: {
          OR: stateOr,
          year: { lt: year },
        },
        orderBy: [{ year: 'desc' }, { lga: 'asc' }],
        select: {
          year: true,
          lga: true,
          lga_population: true,
          number_of_wards: true,
        },
      }),
    ]);

    const demRows = this.prioritizeYear(rawDemRows, (r) => r.year, prevYear);
    const prevSubValues = ((prevSub?.values as Record<string, any>) ??
      {}) as Record<string, any>;

    const lgaTargetYear =
      this.pickTargetYear(rawLgaRows, prevYear) ?? prevYear;
    const scopedLgaRows = rawLgaRows.filter(
      (r) =>
        (r.year ?? lgaTargetYear) === lgaTargetYear &&
        r.lga &&
        r.lga.trim() !== '' &&
        this.normalizeNameKey(r.lga) !== 'total',
    );

    const uniqueLgaMap = new Map<
      string,
      { name: string; wards: number | null; lpop: number | null }
    >();
    for (const row of scopedLgaRows) {
      const name = row.lga!.trim();
      const key = this.normalizeNameKey(name);
      if (!key) continue;
      const existingEntry = uniqueLgaMap.get(key);
      const pop =
        typeof row.lga_population === 'number' &&
        Number.isFinite(row.lga_population) &&
        row.lga_population > 0
          ? Math.round(row.lga_population)
          : null;
      const wards =
        typeof row.number_of_wards === 'number' &&
        Number.isFinite(row.number_of_wards) &&
        row.number_of_wards >= 0
          ? Math.round(row.number_of_wards)
          : null;
      if (!existingEntry) {
        uniqueLgaMap.set(key, { name, wards, lpop: pop });
      } else {
        if (existingEntry.lpop === null && pop !== null) existingEntry.lpop = pop;
        if (existingEntry.wards === null && wards !== null)
          existingEntry.wards = wards;
      }
    }

    const staticAbiaIdByNorm = new Map(
      SHP_LGA_NAMES.map((l) => [this.normalizeNameKey(l.name), l.id]),
    );
    const sortedLgaEntries = Array.from(uniqueLgaMap.entries()).sort((a, b) =>
      a[1].name.localeCompare(b[1].name),
    );
    const isAbia = this.normalizeNameKey(state) === 'abia';

    const lgas: BaselineLgaItem[] =
      sortedLgaEntries.length > 0
        ? sortedLgaEntries.map(([normKey, entry], idx) => {
            const id =
              (isAbia ? staticAbiaIdByNorm.get(normKey) : undefined) ??
              `l${String(idx + 1).padStart(2, '0')}`;
            return {
              id,
              name: entry.name,
              wards: entry.wards,
              lpop: entry.lpop,
            };
          })
        : isAbia
          ? SHP_LGA_NAMES.map((l) => ({
              id: l.id,
              name: l.name,
              wards: null,
              lpop: null,
            }))
          : [];

    const lpop: Record<string, number> = {};
    for (const l of lgas) {
      const fromSub = prevSubValues[`lpop_${l.id}`];
      if (
        typeof fromSub === 'number' &&
        Number.isFinite(fromSub) &&
        fromSub > 0
      ) {
        lpop[l.id] = Math.round(fromSub);
        continue;
      }
      if (typeof l.lpop === 'number' && l.lpop > 0) {
        lpop[l.id] = l.lpop;
      }
    }

    let tpop: number | null = null;
    if (
      typeof prevSubValues.tpop === 'number' &&
      Number.isFinite(prevSubValues.tpop) &&
      prevSubValues.tpop > 0
    ) {
      tpop = Math.round(prevSubValues.tpop);
    } else {
      const totalPopRow = demRows.find(
        (r) =>
          this.normalizeNameKey(r.indicator) === 'totalpopulation' &&
          typeof r.value === 'number' &&
          Number.isFinite(r.value) &&
          r.value > 0,
      );
      if (totalPopRow && typeof totalPopRow.value === 'number') {
        tpop = Math.round(totalPopRow.value);
      } else {
        const lgaSum = Object.values(lpop).reduce((sum, n) => sum + n, 0);
        if (lgaSum > 0) {
          tpop = lgaSum;
        }
      }
    }

    const baselineYear =
      this.pickTargetYear(demRows, prevYear) ?? lgaTargetYear;

    return { year: baselineYear, tpop, lpop, lgas };
  }

  private mergePopulationPrefill(
    values: Record<string, any>,
    baseline: PreviousPopulationBaseline,
  ): Record<string, any> {
    const merged: Record<string, any> = { ...values };
    if (
      (merged.tpop === undefined || merged.tpop === null) &&
      baseline.tpop !== null
    ) {
      merged.tpop = baseline.tpop;
    }
    for (const [lgaId, pop] of Object.entries(baseline.lpop)) {
      const key = `lpop_${lgaId}`;
      if (merged[key] === undefined || merged[key] === null) {
        merged[key] = pop;
      }
    }
    for (const l of baseline.lgas ?? []) {
      const wKey = `lwd_${l.id}`;
      if ((merged[wKey] === undefined || merged[wKey] === null) && l.wards !== null) {
        merged[wKey] = l.wards;
      }
    }
    return merged;
  }

  private async getPreviousYearGeneralPrefill(
    state: string,
    year: number,
    baseline: PreviousPopulationBaseline,
  ): Promise<{
    values: Record<string, any>;
    rows: { fl: Array<{ k: string; ngf: boolean }>; pr: Array<{ k: string; ngf: boolean }> };
    scorecardPrev: Record<string, 'G' | 'R' | null>;
    coverageMeta: Record<string, BaselineCoverageMetaItem>;
  }> {
    const stateVariants = this.getStateQueryVariants(state);
    const stateOr = stateVariants.map((s) => ({
      state: { equals: s, mode: 'insensitive' as const },
    }));

    const [demRows, trRows, quotaRows, scRows, covRows, outRows, flRows, prRows] =
      await Promise.all([
        this.prisma.demography.findMany({
          where: { OR: stateOr, year: { lt: year } },
          orderBy: { year: 'desc' },
          select: { year: true, indicator: true, value: true },
        }),
        this.prisma.health_Training_Institutions.findMany({
          where: { OR: stateOr, year: { lt: year } },
          orderBy: { year: 'desc' },
        }),
        this.prisma.admission_Quota.findMany({
          where: { OR: stateOr, year: { lt: year } },
          orderBy: { year: 'desc' },
        }),
        this.prisma.scorecards.findMany({
          where: { OR: stateOr, year: { lt: year } },
          orderBy: { year: 'desc' },
        }),
        this.prisma.access_Service_Utilization.findMany({
          where: { OR: stateOr, calendar_year: { lt: year } },
          orderBy: { calendar_year: 'desc' },
        }),
        this.prisma.health_Outcomes.findMany({
          where: { OR: stateOr, calendar_year: { lt: year } },
          orderBy: { calendar_year: 'desc' },
        }),
        this.prisma.flagship_Project.findMany({
          where: { OR: stateOr, year: { lt: year } },
          orderBy: [{ year: 'desc' }, { id: 'asc' }],
        }),
        this.prisma.partners_Mapping.findMany({
          where: { OR: stateOr, year: { lt: year } },
          orderBy: [{ year: 'desc' }, { id: 'asc' }],
        }),
      ]);

    const targetBaselineYear = this.resolveTargetBaselineYear(year);
    const values: Record<string, any> = {};
    const scorecardPrev: Record<string, 'G' | 'R' | null> = {};
    const coverageMeta: Record<string, BaselineCoverageMetaItem> = {};

    // 1. Page 1 fixed Demography metrics (yr, land, nlga, nward) — prioritize 2025 baseline year
    for (const r of this.prioritizeYear(demRows, (x) => x.year, targetBaselineYear)) {
      if (typeof r.value !== 'number' || !Number.isFinite(r.value)) continue;
      const k = this.normalizeNameKey(r.indicator);
      if (k === 'yearcreated' || k === 'yearofcreation') {
        if (values.yr === undefined) values.yr = Math.round(r.value);
      } else if (k === 'landmass' || k === 'landmasskm2') {
        if (values.land === undefined) values.land = Math.round(r.value);
      } else if (k === 'lgas' || k === 'localgovernmentareas') {
        if (values.nlga === undefined) values.nlga = Math.round(r.value);
      } else if (k === 'politicalwards' || k === 'wards') {
        if (values.nward === undefined) values.nward = Math.round(r.value);
      }
    }
    if (values.nlga === undefined && baseline.lgas && baseline.lgas.length > 0) {
      values.nlga = baseline.lgas.length;
    }
    if (values.nward === undefined && baseline.lgas && baseline.lgas.length > 0) {
      const wardSum = baseline.lgas.reduce((acc, l) => acc + (l.wards ?? 0), 0);
      if (wardSum > 0) values.nward = wardSum;
    }

    // 2. Page 7 Training Institutions (0: College of Medicine, 1: Nursing & Midwifery, 2: Health Technology, 3: Pharmacy)
    const trTargetYear = this.pickTargetYear(trRows, targetBaselineYear);
    if (trTargetYear !== null) {
      for (const r of trRows.filter((row) => row.year === trTargetYear)) {
        if (typeof r.value !== 'number' || !Number.isFinite(r.value)) continue;
        const inst = (r.institution ?? '').toLowerCase();
        const own = (r.ownership ?? '').toLowerCase();
        const isPub = own.includes('pub');
        const isPvt = own.includes('priv') || own.includes('pvt');
        if (!isPub && !isPvt) continue;

        let idx = -1;
        if (inst.includes('medicine')) idx = 0;
        else if (inst.includes('nursing')) idx = 1;
        else if (inst.includes('health tech')) idx = 2;
        else if (inst.includes('pharmacy')) idx = 3;

        if (idx !== -1) {
          const fieldId = `tr${idx}_${isPub ? 'pub' : 'pvt'}`;
          values[fieldId] = (values[fieldId] ?? 0) + Math.round(r.value);
        }
      }
    }

    // 3. Page 7 Admission Quotas (q0..q12)
    const qTargetYear = this.pickTargetYear(quotaRows, targetBaselineYear);
    if (qTargetYear !== null) {
      for (const r of quotaRows.filter((row) => row.year === qTargetYear)) {
        if (typeof r.value !== 'number' || !Number.isFinite(r.value)) continue;
        const fac = this.normalizeNameKey(r.faculty);
        let qIdx = -1;
        if (fac === 'medicine') qIdx = 0;
        else if (fac === 'dentistry') qIdx = 1;
        else if (fac === 'nursing') qIdx = 2;
        else if (fac === 'midwifery') qIdx = 3;
        else if (fac === 'nursinguniversitygraduates') qIdx = 4;
        else if (
          fac === 'communityhealthextensionworkers' ||
          fac === 'communityhealthextentionworkers'
        )
          qIdx = 5;
        else if (
          fac === 'juniorcommunityhealthextensionworkers' ||
          fac === 'juniorcommunityhealthextentionworkers'
        )
          qIdx = 6;
        else if (fac === 'pharmtech' || fac === 'pharmacytechnicians') qIdx = 7;
        else if (fac === 'dentaltechnician') qIdx = 8;
        else if (fac === 'labtech' || fac === 'medicallaboratorytechnicians')
          qIdx = 9;
        else if (fac === 'medicalrecordofficers') qIdx = 10;
        else if (fac === 'publichealth') qIdx = 11;
        else if (fac === 'pharmacy') qIdx = 12;

        if (qIdx !== -1) {
          const key = `q${qIdx}`;
          values[key] = (values[key] ?? 0) + Math.round(r.value);
        }
      }
    }

    // 4. Scorecards (Health Insurance, Nutrition, SDSS, PHC, HMIS)
    const scorecardMatchers: Array<{ scId: string; idx: number; keys: string[] }> = [
      { scId: 'hi', idx: 0, keys: ['sshiaestablished', 'existenceofastatesocialhealthinsuranceagency'] },
      { scId: 'hi', idx: 1, keys: ['mandatoryhealthinsurance', 'healthinsurancemademandatory'] },
      { scId: 'hi', idx: 2, keys: ['equityfundsreleased', 'atleast67equityfundsrelease'] },
      { scId: 'hi', idx: 3, keys: ['governmentformalsectorcontribution', 'governmentcontributionforformalsectorreleased'] },
      { scId: 'hi', idx: 4, keys: ['employeeformalsectorcontribution', 'employeecontributionforformalsector'] },
      { scId: 'nu', idx: 0, keys: ['existenceofstatecommitteeonfoodandnutrition'] },
      { scId: 'nu', idx: 1, keys: ['presenceofnutritiondepartmentsinrelevantmdas'] },
      { scId: 'nu', idx: 2, keys: ['existenceofstatecouncilonnutrition'] },
      { scId: 'nu', idx: 3, keys: ['existenceoflocalgovernmentcommitteeonfoodandnutrition'] },
      { scId: 'nu', idx: 4, keys: ['availabilityofmultisectoralactionplanofactionfornutritionmspan', 'availabilityofmultisectoralactionplanfornutrition'] },
      { scId: 'nu', idx: 5, keys: ['approvedsixmonthspaidmaternityleave'] },
      { scId: 'nu', idx: 6, keys: ['availabilityofgovernmentownedcreche'] },
      { scId: 'nu', idx: 7, keys: ['budgetlinefornutritioninkeymdas'] },
      { scId: 'nu', idx: 8, keys: ['releaseoffundsfornutrition'] },
      { scId: 'ds', idx: 0, keys: ['establishmentofboard', 'statehasestablishedanautonomousdmabackedbylaw'] },
      { scId: 'ds', idx: 1, keys: ['capitalizeddma', 'drugmanagementagencyiscapitalised'] },
      { scId: 'ds', idx: 2, keys: ['atleast60ofthefocalwardphcsiscapitalized', 'atleast60ofthefocalwardphcsiscapitalised'] },
      { scId: 'ds', idx: 3, keys: ['singlesupplychain', 'statehasasinglesupplychainsystem'] },
      { scId: 'ds', idx: 4, keys: ['warehousing', 'dmahaspharmagradewarehousewithadequatecapacity'] },
      { scId: 'ds', idx: 5, keys: ['owneroflastmile', 'statemanageslastmiledelivery'] },
      { scId: 'ph', idx: 0, keys: ['phcperformancereview', 'phcperformancereviewconductedandpresentedatsecmeeting'] },
      { scId: 'ph', idx: 1, keys: ['statehealthbudgetinformedbyaopandlinkedtosshdp'] },
      { scId: 'ph', idx: 2, keys: ['availabilityofadequateandequitablydistributedessentialhealthworkers'] },
      { scId: 'ph', idx: 3, keys: ['availabilityofcoresetofessentialhealthcommoditiesinwardfocalfacilities'] },
      { scId: 'ph', idx: 4, keys: ['coverageofessentialhealthservicesinwardfocalphcs'] },
      { scId: 'hm', idx: 0, keys: ['80facilityondhis2', 'atleast80offacilitiesondhis2'] },
      { scId: 'hm', idx: 1, keys: ['quarterlyperformancereviewsconducted', 'quarterlyperformancereviewconducted'] },
      { scId: 'hm', idx: 2, keys: ['functionalhealthdatacommittee', 'functionalityofhealthdataconsultativecommittee'] },
      { scId: 'hm', idx: 3, keys: ['functionaldatacentre', 'availabilityofdatacentrewithatleastthreecomputersacentralscreenandstaffcapacity'] },
      { scId: 'hm', idx: 4, keys: ['nhmisreportingrate80', 'nhmisreportingrateofatleast80'] },
      { scId: 'hs', idx: 0, keys: ['statejeeandfiveyearsaphs', 'jee', 'saphs'] },
      { scId: 'hs', idx: 1, keys: ['annualassessmentandannualoperationalplan'] },
      { scId: 'hs', idx: 2, keys: ['functionalmultisectoralphemc', 'governanceplatform'] },
      { scId: 'hs', idx: 3, keys: ['ncdcrecognisedpublichealthlaboratory', 'phlab'] },
      { scId: 'hs', idx: 4, keys: ['epidemiologyunitwithdedicatedfunding', 'epidunit'] },
      { scId: 'hs', idx: 5, keys: ['atleast50ofoutbreaksmeeting717', '717target'] },
      { scId: 'hs', idx: 6, keys: ['intrastatespecimenreferralandtransport', 'referralmechanism'] },
      { scId: 'hs', idx: 7, keys: ['functionalpheoc', 'pheoc'] },
      { scId: 'hs', idx: 8, keys: ['functionalinfectiousdiseasetreatmentfacility', 'infectiousdiseasehospital'] },
    ];
    for (const r of this.prioritizeYear(scRows, (x) => x.year, targetBaselineYear)) {
      const indKey = this.normalizeNameKey(r.indicator);
      if (!indKey) continue;
      const match = scorecardMatchers.find((m) => m.keys.includes(indKey));
      if (!match) continue;
      const key = `sc_${match.scId}_${match.idx}`;
      if (scorecardPrev[key] !== undefined) continue;
      const rawVal = (r.value ?? '').trim().toLowerCase();
      if (rawVal === 'yes' || rawVal === '1' || rawVal === 'met') {
        scorecardPrev[key] = 'G';
        if (values[key] === undefined) {
          values[key] = 'Met';
          const evKey = `ev_${match.scId}_${match.idx}`;
          const refYear = r.year ?? year - 1;
          values[evKey] = `NGF evidence on file (${refYear} edition)`;
        }
      } else if (rawVal === 'no' || rawVal === '0' || rawVal === 'not met' || rawVal.includes('missing')) {
        scorecardPrev[key] = 'R';
      }
    }

    // 5. Page 16 Service Utilization / Coverage (cov_*)
    const covMatchers: Array<{ key: string; unit: '%' | 'count'; indicators: string[] }> = [
      { key: 'cov_ancs', unit: '%', indicators: ['1stancvisit', 'ancfromskilledprovider'] },
      { key: 'cov_anc4', unit: '%', indicators: ['4thancvisit', 'anc4visits'] },
      { key: 'cov_sba', unit: '%', indicators: ['deliverybyskilledprovider'] },
      { key: 'cov_fdel', unit: '%', indicators: ['deliveryinhealthfacility'] },
      { key: 'cov_p1', unit: '%', indicators: ['penta1'] },
      { key: 'cov_p3', unit: '%', indicators: ['penta3'] },
      { key: 'cov_mcpr', unit: '%', indicators: ['contraceptiveprevalenceratemodern'] },
      { key: 'cov_unmet', unit: '%', indicators: ['unmetneedforfamilyplanning'] },
      { key: 'cov_ebf', unit: '%', indicators: ['exclusivebreastfeeding', 'exclusivebreastfeedingrate'] },
      { key: 'cov_mal', unit: '%', indicators: ['malariaprevalence'] },
      { key: 'cov_ipt3', unit: '%', indicators: ['ipt3coverage'] },
      { key: 'cov_dm', unit: 'count', indicators: ['newcasesofdiabetesmellitus'] },
      { key: 'cov_htn', unit: 'count', indicators: ['newcasesofhypertension'] },
    ];
    const sortedCovRows = this.prioritizeYear(
      covRows,
      (x) => x.calendar_year,
      targetBaselineYear,
    );
    for (const r of sortedCovRows) {
      if (typeof r.value !== 'number' || !Number.isFinite(r.value)) continue;
      const indKey = this.normalizeNameKey(r.indicator);
      const match = covMatchers.find((m) => m.indicators.includes(indKey));
      if (!match || values[match.key] !== undefined) continue;
      if (match.unit === '%') {
        const pct = Math.abs(r.value) <= 1 ? r.value * 100 : r.value;
        values[match.key] = Math.round(pct * 10) / 10;
      } else {
        values[match.key] = Math.round(r.value);
      }
      coverageMeta[match.key] = {
        source: r.source?.trim() || null,
        dataYear: r.data_year?.trim() || null,
        calendarYear: r.calendar_year ?? null,
      };
    }

    // 6. Page 17 Health Outcomes (out_*)
    const outMatchers: Array<{ key: string; indicators: string[] }> = [
      { key: 'out_zd', indicators: ['zerodose', 'zerodosechildren12to23months'] },
      { key: 'out_stunt', indicators: ['childrenwithstunting'] },
      { key: 'out_waste', indicators: ['childrenwithwasting'] },
      { key: 'out_imr', indicators: ['infantmortalityrate', 'infantmortality'] },
      { key: 'out_u5mr', indicators: ['under5mortalityrate', 'under5mortality'] },
    ];
    for (const r of this.prioritizeYear(outRows, (x) => x.calendar_year, targetBaselineYear)) {
      if (typeof r.value !== 'number' || !Number.isFinite(r.value)) continue;
      const indKey = this.normalizeNameKey(r.indicator);
      const match = outMatchers.find((m) => m.indicators.includes(indKey));
      if (!match || values[match.key] !== undefined) continue;
      values[match.key] = Math.round(r.value);
    }

    // 7. Page 18 Flagship Projects & Page 19 Partners Mapping
    const flYears = flRows
      .map((r) => r.year)
      .filter((y): y is number => typeof y === 'number');
    const flTargetYear = flYears.length ? Math.max(...flYears) : null;
    const scopedFlRows =
      flTargetYear !== null ? flRows.filter((r) => r.year === flTargetYear) : [];
    const fl: Array<{ k: string; ngf: boolean }> = [];
    scopedFlRows.forEach((row, idx) => {
      if (!row.project) return;
      const k = `f${idx + 1}`;
      fl.push({ k, ngf: true });
      values[`fl_${k}_name`] = row.project;
      if (row.description) {
        const impMarker = row.description.indexOf(' Impact: ');
        if (impMarker !== -1) {
          values[`fl_${k}_desc`] = row.description.slice(0, impMarker).trim();
          values[`fl_${k}_imp`] = row.description.slice(impMarker + ' Impact: '.length).trim();
        } else {
          values[`fl_${k}_desc`] = row.description.trim();
        }
      }
    });

    const prTargetYear = this.pickTargetYear(prRows, targetBaselineYear);
    const scopedPrRows =
      prTargetYear !== null ? prRows.filter((r) => r.year === prTargetYear) : [];
    const lgaByNorm = new Map(
      (baseline.lgas ?? []).map((l) => [this.normalizeNameKey(l.name), l.id]),
    );
    const pr: Array<{ k: string; ngf: boolean }> = [];
    scopedPrRows.forEach((row, idx) => {
      if (!row.partner) return;
      const k = `r${idx + 1}`;
      pr.push({ k, ngf: true });
      values[`pr_${k}_name`] = row.partner.trim();
      if (row.intervention_area) {
        values[`pr_${k}_area`] = row.intervention_area.trim();
      }
      const covRaw = (row.coverage_area ?? '').trim();
      if (covRaw) {
        const numCov = Number(covRaw);
        const totalLgas = baseline.lgas?.length ?? 0;
        if (
          (Number.isFinite(numCov) && totalLgas > 0 && numCov >= totalLgas) ||
          covRaw.toLowerCase().startsWith('all ')
        ) {
          values[`pr_${k}_lgas`] = (baseline.lgas ?? []).map((l) => l.id);
        } else if (covRaw.includes(',') || lgaByNorm.has(this.normalizeNameKey(covRaw))) {
          const matchedIds = covRaw
            .split(',')
            .map((part) => lgaByNorm.get(this.normalizeNameKey(part)))
            .filter((id): id is string => Boolean(id));
          if (matchedIds.length > 0) {
            values[`pr_${k}_lgas`] = matchedIds;
          }
        }
      }
    });

    return {
      values,
      rows: { fl, pr },
      scorecardPrev,
      coverageMeta,
    };
  }

  private mergeGeneralPrefill(
    values: Record<string, any>,
    prefillValues: Record<string, any>,
  ): Record<string, any> {
    const merged: Record<string, any> = { ...values };
    const authoritativeNgfPrefixes = ['cov_', 'out_'];
    const authoritativeNgfExact = new Set(['yr', 'land', 'nlga', 'nward']);
    for (const [key, val] of Object.entries(prefillValues)) {
      const isAuthoritativeNgf =
        authoritativeNgfExact.has(key) ||
        authoritativeNgfPrefixes.some((p) => key.startsWith(p));
      if (isAuthoritativeNgf || merged[key] === undefined || merged[key] === null) {
        merged[key] = val;
      }
    }
    return merged;
  }

  async getOne(user: AuthReqUser, stateParam?: string, yearParam?: number) {
    const state = this.resolveTargetState(user, stateParam);
    const year = yearParam ? Number(yearParam) : new Date().getFullYear();
    const [existing, previousBaseline, docRows] = await Promise.all([
      this.findSubmission(state, year),
      this.getPreviousYearPopulationBaseline(state, year),
      this.prisma.shp_Document.findMany({
        where: {
          state: { equals: state, mode: 'insensitive' },
          year,
        },
        orderBy: { updatedAt: 'desc' },
      }),
    ]);
    const [financeBaseline, generalPrefill] = await Promise.all([
      this.getPreviousYearFinanceBaseline(state, year, previousBaseline.tpop),
      this.getPreviousYearGeneralPrefill(state, year, previousBaseline),
    ]);
    const fullBaseline: PreviousPopulationBaseline = {
      ...previousBaseline,
      scorecardPrev: generalPrefill.scorecardPrev,
      coverageMeta: generalPrefill.coverageMeta,
    };

    const existingDocs = ((existing?.documents as Record<string, any>) ??
      {}) as Record<string, any>;
    const mergedDocuments: Record<string, any> = { ...existingDocs };
    for (const d of docRows) {
      mergedDocuments[d.fieldId] = {
        url: d.url,
        name: d.fileName,
        sectionId: d.sectionId,
        pageId: d.pageId,
        publicId: d.publicId,
        mimeType: d.mimeType,
        bytes: d.bytes,
        uploadedAt: d.updatedAt,
      };
    }

    const baseValues = this.mergeGeneralPrefill(
      this.mergeFinancePrefill(
        this.mergePopulationPrefill(
          ((existing?.values as Record<string, any>) ?? {}) as Record<string, any>,
          fullBaseline,
        ),
        financeBaseline,
      ),
      generalPrefill.values,
    );
    for (const [fId, meta] of Object.entries(mergedDocuments)) {
      if (meta?.url) {
        baseValues[fId] = meta.url;
      }
    }

    if (!existing) {
      return {
        state,
        year,
        status: 'draft',
        values: baseValues,
        documents: mergedDocuments,
        previousBaseline: fullBaseline,
        saved: {},
        approvals: {},
        mdaDone: {},
        rows: generalPrefill.rows,
        seq: null,
        history: [],
        exists: false,
      };
    }
    const existingSaved = ((existing.saved as Record<string, any>) ??
      {}) as Record<string, any>;
    const existingRows = existing.rows as { fl?: any[]; pr?: any[] } | null;
    const resolvedRows = {
      fl:
        existingRows?.fl && (existingRows.fl.length > 0 || existingSaved.p18)
          ? existingRows.fl
          : generalPrefill.rows.fl,
      pr:
        existingRows?.pr && (existingRows.pr.length > 0 || existingSaved.p19)
          ? existingRows.pr
          : generalPrefill.rows.pr,
    };
    return {
      ...existing,
      rows: resolvedRows,
      values: baseValues,
      documents: mergedDocuments,
      previousBaseline: fullBaseline,
      exists: true,
    };
  }

  async uploadDocument(
    user: AuthReqUser,
    params: {
      file: Express.Multer.File;
      state?: string;
      year?: number;
      fieldId: string;
      pageId?: string;
      sectionId?: string;
    },
  ) {
    const role = this.normalizeRole(user.role);
    const isNational = this.isNationalRole(role);
    if (role !== 'dhprs' && role !== 'mda' && !isNational) {
      throw new ForbiddenException(
        'Only State DHPRS, assigned MDA officers, or NGF admins can upload documents.',
      );
    }

    const state = this.resolveTargetState(user, params.state);
    const year = params.year ? Number(params.year) : new Date().getFullYear();
    const fieldId = params.fieldId.trim();
    const pageId = params.pageId?.trim() || null;
    const sectionId = params.sectionId?.trim() || null;

    const existing = await this.findSubmission(state, year);
    if (
      !isNational &&
      existing &&
      (existing.status === 'submitted' ||
        existing.status === 'approved' ||
        existing.status === 'published')
    ) {
      throw new BadRequestException(
        `Form for ${state} (${year}) is currently ${existing.status} and locked from uploads.`,
      );
    }
    if (!isNational && existing?.status === 'mda_review' && role !== 'mda') {
      throw new BadRequestException(
        `Form for ${state} (${year}) is currently under MDA Officer review and locked from DHPRS uploads.`,
      );
    }

    const uploaded = await this.cloudinary.uploadFile({
      buffer: params.file.buffer,
      originalName: params.file.originalname,
      mimeType: params.file.mimetype,
      state,
      year,
      segment: sectionId || pageId || fieldId,
    });

    const docRecord = await this.prisma.shp_Document.upsert({
      where: {
        state_year_fieldId: {
          state,
          year,
          fieldId,
        },
      },
      create: {
        state,
        year,
        sectionId,
        pageId,
        fieldId,
        fileName: params.file.originalname,
        url: uploaded.url,
        publicId: uploaded.publicId,
        resourceType: uploaded.resourceType,
        mimeType: params.file.mimetype || null,
        bytes: uploaded.bytes,
        uploadedBy: user.username,
      },
      update: {
        sectionId,
        pageId,
        fileName: params.file.originalname,
        url: uploaded.url,
        publicId: uploaded.publicId,
        resourceType: uploaded.resourceType,
        mimeType: params.file.mimetype || null,
        bytes: uploaded.bytes,
        uploadedBy: user.username,
      },
    });

    const prevDocs = ((existing?.documents as Record<string, any>) ??
      {}) as Record<string, any>;
    const prevValues = ((existing?.values as Record<string, any>) ?? {}) as Record<
      string,
      any
    >;
    const docEntry = {
      url: docRecord.url,
      name: docRecord.fileName,
      sectionId: docRecord.sectionId,
      pageId: docRecord.pageId,
      publicId: docRecord.publicId,
      mimeType: docRecord.mimeType,
      bytes: docRecord.bytes,
      uploadedAt: docRecord.updatedAt,
    };
    const nextDocuments = {
      ...prevDocs,
      [fieldId]: docEntry,
    };
    const nextValues = {
      ...prevValues,
      [fieldId]: docRecord.url,
    };

    if (existing) {
      await this.prisma.shp_Submission.update({
        where: { id: existing.id },
        data: {
          documents: nextDocuments,
          values: nextValues,
          updatedBy: user.username,
        },
      });
    } else {
      await this.prisma.shp_Submission.create({
        data: {
          state,
          year,
          status: 'draft',
          documents: nextDocuments,
          values: nextValues,
          updatedBy: user.username,
        },
      });
    }

    return {
      url: docRecord.url,
      publicId: docRecord.publicId,
      fileName: docRecord.fileName,
      fieldId: docRecord.fieldId,
      pageId: docRecord.pageId,
      sectionId: docRecord.sectionId,
      documents: nextDocuments,
    };
  }

  async listDocuments(
    user: AuthReqUser,
    stateParam?: string,
    yearParam?: number,
    sectionId?: string,
  ) {
    const state = this.resolveTargetState(user, stateParam);
    const year = yearParam ? Number(yearParam) : new Date().getFullYear();
    const docs = await this.prisma.shp_Document.findMany({
      where: {
        state: { equals: state, mode: 'insensitive' },
        year,
        ...(sectionId ? { sectionId: sectionId.trim() } : {}),
      },
      orderBy: { updatedAt: 'desc' },
    });
    return { state, year, total: docs.length, data: docs };
  }

  async getDocumentFile(
    user: AuthReqUser,
    params: {
      state?: string;
      year?: number;
      fieldId?: string;
      url?: string;
    },
  ) {
    const state = this.resolveTargetState(user, params.state);
    const year = params.year ? Number(params.year) : new Date().getFullYear();

    let docRecord: {
      url: string;
      publicId: string | null;
      resourceType: string | null;
      mimeType: string | null;
      fileName: string;
    } | null = null;

    if (params.fieldId?.trim()) {
      docRecord = await this.prisma.shp_Document.findFirst({
        where: {
          state: { equals: state, mode: 'insensitive' },
          year,
          fieldId: params.fieldId.trim(),
        },
        select: {
          url: true,
          publicId: true,
          resourceType: true,
          mimeType: true,
          fileName: true,
        },
      });
    }

    const targetUrl = docRecord?.url || params.url?.trim() || null;
    if (!targetUrl && !docRecord?.publicId) {
      throw new BadRequestException('No document found to view.');
    }

    return this.cloudinary.fetchDocumentBuffer({
      url: targetUrl,
      publicId: docRecord?.publicId,
      resourceType: docRecord?.resourceType,
      mimeType: docRecord?.mimeType,
      fileName: docRecord?.fileName,
    });
  }

  async listAll(user: AuthReqUser, yearParam?: number) {
    const isNational = this.isNationalRole(user.role);
    const year = yearParam ? Number(yearParam) : new Date().getFullYear();
    const where: Record<string, any> = { year };
    if (!isNational && user.state && user.state !== 'All') {
      where.state = { equals: user.state.trim(), mode: 'insensitive' };
    }
    const data = await this.prisma.shp_Submission.findMany({
      where,
      orderBy: { state: 'asc' },
    });
    return { year, total: data.length, data };
  }

  async saveDraft(user: AuthReqUser, dto: SaveShpDraftDto) {
    const role = this.normalizeRole(user.role);
    if (role !== 'dhprs' && role !== 'mda') {
      throw new ForbiddenException(
        'Only State DHPRS or assigned MDA officers can edit form drafts.',
      );
    }

    const state = this.resolveTargetState(user, dto.state);
    const year = dto.year ? Number(dto.year) : new Date().getFullYear();
    const existing = await this.findSubmission(state, year);

    if (
      existing &&
      (existing.status === 'submitted' ||
        existing.status === 'approved' ||
        existing.status === 'published')
    ) {
      throw new BadRequestException(
        `Form for ${state} (${year}) is currently ${existing.status} and locked from editing.`,
      );
    }

    if (existing?.status === 'mda_review' && role !== 'mda') {
      throw new BadRequestException(
        `Form for ${state} (${year}) is currently under MDA Officer review and locked from DHPRS edits.`,
      );
    }

    const prevValues = ((existing?.values as Record<string, any>) ?? {}) as Record<
      string,
      any
    >;
    const nextValues = dto.values
      ? { ...prevValues, ...dto.values }
      : prevValues;

    const prevSaved = ((existing?.saved as Record<string, string>) ??
      {}) as Record<string, string>;
    const nowStamp = this.stampNow();
    const nextSaved = {
      ...prevSaved,
      ...(dto.saved ?? {}),
      ...(dto.pageId ? { [dto.pageId]: nowStamp } : {}),
    };

    const prevHistory = Array.isArray(existing?.history)
      ? (existing.history as any[])
      : [];
    const nextHistory = dto.pageTitle
      ? [
          ...prevHistory.slice(-49),
          {
            at: nowStamp,
            who: user.username,
            what: `Saved ${dto.pageTitle}`,
          },
        ]
      : prevHistory;

    const savedRecord = existing
      ? await this.prisma.shp_Submission.update({
          where: { id: existing.id },
          data: {
            values: nextValues,
            saved: nextSaved,
            ...(dto.rows ? { rows: dto.rows } : {}),
            ...(typeof dto.seq === 'number' ? { seq: dto.seq } : {}),
            history: nextHistory,
            updatedBy: user.username,
          },
        })
      : await this.prisma.shp_Submission.create({
          data: {
            state,
            year,
            status: 'draft',
            values: nextValues,
            saved: nextSaved,
            approvals: {},
            mdaDone: {},
            rows: dto.rows ?? {},
            seq: typeof dto.seq === 'number' ? dto.seq : 0,
            history: nextHistory,
            updatedBy: user.username,
          },
        });

    return savedRecord;
  }

  private validateForFinalSubmit(
    values: Record<string, any>,
    clientErrors?: Array<{ pid?: string; fid?: string; msg?: string }>,
    previousBaseline?: PreviousPopulationBaseline,
  ): string[] {
    const errors: string[] = [];

    if (Array.isArray(clientErrors) && clientErrors.length > 0) {
      clientErrors.forEach((e) => {
        if (e?.msg) errors.push(e.msg);
      });
    }

    if (
      typeof values.tpop !== 'number' ||
      Number.isNaN(values.tpop) ||
      values.tpop <= 0
    ) {
      errors.push('Total population is required before final submission.');
    } else if (
      previousBaseline &&
      previousBaseline.tpop !== null &&
      values.tpop < previousBaseline.tpop
    ) {
      errors.push(
        `Total population (${values.tpop}) cannot be less than previous year (${previousBaseline.year}: ${previousBaseline.tpop}).`,
      );
    }

    if (previousBaseline) {
      const lgaSource = previousBaseline.lgas?.length
        ? previousBaseline.lgas
        : SHP_LGA_NAMES;
      const lgaNameMap = new Map(lgaSource.map((l) => [l.id, l.name]));
      for (const [lgaId, prevPop] of Object.entries(previousBaseline.lpop)) {
        const curPop = values[`lpop_${lgaId}`];
        if (
          typeof curPop === 'number' &&
          !Number.isNaN(curPop) &&
          curPop < prevPop
        ) {
          const label = lgaNameMap.get(lgaId) || lgaId;
          errors.push(
            `Population for ${label} (${curPop}) cannot be less than previous year (${previousBaseline.year}: ${prevPop}).`,
          );
        }
      }
    }

    for (const [key, rawHtr] of Object.entries(values)) {
      if (!key.startsWith('lhtr_')) continue;
      const lgaKey = key.slice(5);
      const rawWards = values[`lwd_${lgaKey}`];
      if (
        typeof rawHtr === 'number' &&
        !Number.isNaN(rawHtr) &&
        typeof rawWards === 'number' &&
        !Number.isNaN(rawWards) &&
        rawHtr > rawWards
      ) {
        errors.push(
          `Hard-to-reach wards (${rawHtr}) cannot be greater than wards in LGA (${rawWards}) for ${lgaKey}.`,
        );
      }
    }

    const hasAnyFacilityCount = FACILITY_DISTRIBUTION_KEYS.some(
      (k) => typeof values[k] === 'number' && !Number.isNaN(values[k]),
    );
    if (hasAnyFacilityCount) {
      const facTot = FACILITY_DISTRIBUTION_KEYS.reduce(
        (sum, k) =>
          sum +
          (typeof values[k] === 'number' && !Number.isNaN(values[k])
            ? Number(values[k])
            : 0),
        0,
      );
      for (const svc of ESSENTIAL_SERVICE_FIELDS) {
        const val = values[svc.id];
        if (typeof val === 'number' && !Number.isNaN(val) && val > facTot) {
          errors.push(
            `${svc.label} (${val}) cannot exceed Total health facilities (${facTot}).`,
          );
        }
      }
    }

    for (const chk of REVIEW_CHECK_FIELDS) {
      if (values[chk.id] !== true) {
        errors.push(`Confirmation required: ${chk.label}.`);
      }
    }

    return Array.from(new Set(errors));
  }

  async submitProfile(user: AuthReqUser, dto: SubmitShpProfileDto) {
    const role = this.normalizeRole(user.role);
    if (role !== 'dhprs') {
      throw new ForbiddenException(
        'Only the State DHPRS can submit the profile to the Commissioner.',
      );
    }

    const state = this.resolveTargetState(user, dto.state);
    const year = dto.year ? Number(dto.year) : new Date().getFullYear();
    const existing = await this.findSubmission(state, year);

    if (
      existing &&
      ['mda_review', 'submitted', 'approved', 'published'].includes(
        existing.status,
      )
    ) {
      throw new BadRequestException(
        `This submission is already ${existing.status}.`,
      );
    }

    const prevValues = ((existing?.values as Record<string, any>) ?? {}) as Record<
      string,
      any
    >;
    const mergedValues = dto.values
      ? { ...prevValues, ...dto.values }
      : prevValues;

    const previousBaseline = await this.getPreviousYearPopulationBaseline(
      state,
      year,
    );
    const validationIssues = this.validateForFinalSubmit(
      mergedValues,
      dto.validationErrors,
      previousBaseline,
    );
    if (validationIssues.length > 0) {
      throw new BadRequestException({
        message: `Cannot submit: ${validationIssues.length} validation error(s) must be fixed first.`,
        errors: validationIssues,
      });
    }

    const prevApprovals = ((existing?.approvals as Record<string, any>) ??
      {}) as Record<string, any>;
    const nextApprovals: Record<string, any> = { ...prevApprovals };
    Object.keys(nextApprovals).forEach((secId) => {
      if (nextApprovals[secId]?.st === 'returned') {
        delete nextApprovals[secId];
      }
    });

    const first = !existing || existing.status === 'draft';
    const nowStamp = this.stampNow();
    const prevHistory = Array.isArray(existing?.history)
      ? (existing.history as any[])
      : [];
    const nextHistory = [
      ...prevHistory.slice(-49),
      {
        at: nowStamp,
        who: user.username,
        what: first
          ? 'Submitted by DHPRS for MDA Officer approval'
          : 'Resubmitted by DHPRS for MDA Officer approval',
      },
    ];

    const record = existing
      ? await this.prisma.shp_Submission.update({
          where: { id: existing.id },
          data: {
            status: 'mda_review',
            values: mergedValues,
            saved: dto.saved ?? ((existing.saved as any) || {}),
            approvals: nextApprovals,
            mdaDone: {},
            ...(dto.rows ? { rows: dto.rows } : {}),
            ...(typeof dto.seq === 'number' ? { seq: dto.seq } : {}),
            history: nextHistory,
            submittedAt: new Date(),
            submittedBy: user.username,
            updatedBy: user.username,
          },
        })
      : await this.prisma.shp_Submission.create({
          data: {
            state,
            year,
            status: 'mda_review',
            values: mergedValues,
            saved: dto.saved ?? {},
            approvals: nextApprovals,
            mdaDone: {},
            rows: dto.rows ?? {},
            seq: typeof dto.seq === 'number' ? dto.seq : 0,
            history: nextHistory,
            submittedAt: new Date(),
            submittedBy: user.username,
            updatedBy: user.username,
          },
        });

    await Promise.all([
      this.notifyRoleGroup({
        group: 'mda',
        state,
        year,
        excludeUserId: user.id,
        text: `${state} DHPRS has ${first ? 'submitted' : 'resubmitted'} the SHP ${year} form for MDA Officer approval.`,
      }),
      this.notifyRoleGroup({
        group: 'ngf',
        state,
        year,
        excludeUserId: user.id,
        text: `${state} DHPRS ${first ? 'submitted' : 'resubmitted'} the SHP ${year} form for MDA Officer approval.`,
      }),
    ]);

    return record;
  }

  async review(user: AuthReqUser, dto: ReviewShpSubmissionDto) {
    const role = this.normalizeRole(user.role);
    const isNational = this.isNationalRole(role);
    const state = this.resolveTargetState(user, dto.state);
    const year = dto.year ? Number(dto.year) : new Date().getFullYear();
    const nowStamp = this.stampNow();

    let existing = await this.findSubmission(state, year);
    if (!existing) {
      existing = await this.prisma.shp_Submission.create({
        data: {
          state,
          year,
          status: 'draft',
          values: {},
          saved: {},
          approvals: {},
          mdaDone: {},
          rows: {},
          seq: 0,
          history: [],
        },
      });
    }

    const approvals = ((existing.approvals as Record<string, any>) ??
      {}) as Record<string, any>;
    const mdaDone = ((existing.mdaDone as Record<string, boolean>) ??
      {}) as Record<string, boolean>;
    const history = Array.isArray(existing.history)
      ? ([...existing.history] as any[])
      : [];

    if (dto.action === 'approve_section') {
      if (role !== 'hch') {
        throw new ForbiddenException(
          'Only the Commissioner for Health can approve sections.',
        );
      }
      if (existing.status !== 'submitted') {
        throw new BadRequestException(
          'DHPRS submission and MDA Officer approval must be completed before Commissioner review.',
        );
      }
      if (!dto.sectionId) {
        throw new BadRequestException('sectionId is required.');
      }
      const nextApprovals = {
        ...approvals,
        [dto.sectionId]: { st: 'approved' },
      };
      history.push({
        at: nowStamp,
        who: user.username,
        what: `Commissioner approved ${dto.sectionName || dto.sectionId}`,
      });
      return this.prisma.shp_Submission.update({
        where: { id: existing.id },
        data: { approvals: nextApprovals, history, updatedBy: user.username },
      });
    }

    if (dto.action === 'return_section') {
      if (role !== 'hch') {
        throw new ForbiddenException(
          'Only the Commissioner for Health can return sections.',
        );
      }
      if (existing.status !== 'submitted') {
        throw new BadRequestException(
          'Only submissions awaiting Commissioner review can be returned by the Commissioner.',
        );
      }
      if (!dto.sectionId || !dto.note?.trim()) {
        throw new BadRequestException('sectionId and note are required.');
      }
      const secName = dto.sectionName || dto.sectionId;
      const trimmed = dto.note.trim();
      const nextApprovals = {
        ...approvals,
        [dto.sectionId]: { st: 'returned', note: trimmed },
      };
      history.push({
        at: nowStamp,
        who: user.username,
        what: `Commissioner returned ${secName} to the DHPRS with comments`,
      });
      const updated = await this.prisma.shp_Submission.update({
        where: { id: existing.id },
        data: {
          status: 'returned',
          mdaDone: {},
          approvals: nextApprovals,
          history,
          updatedBy: user.username,
        },
      });
      await Promise.all([
        this.notifyRoleGroup({
          group: 'officer',
          state,
          year,
          excludeUserId: user.id,
          text: `The Commissioner returned ${secName}: "${trimmed}"`,
        }),
        this.notifyRoleGroup({
          group: 'ngf',
          state,
          year,
          excludeUserId: user.id,
          text: `${state}: the Commissioner returned ${secName} to the DHPRS.`,
        }),
      ]);
      return updated;
    }

    if (dto.action === 'final_approve') {
      if (role !== 'hch') {
        throw new ForbiddenException(
          'Only the Commissioner for Health can give Commissioner approval.',
        );
      }
      if (existing.status !== 'submitted') {
        throw new BadRequestException(
          'Submission must complete DHPRS and MDA Officer approval before Commissioner approval.',
        );
      }
      const unapproved = SECTION_IDS.filter(
        (id) => approvals[id]?.st !== 'approved',
      );
      if (unapproved.length > 0) {
        throw new BadRequestException(
          'All six sections must be approved before Commissioner sign-off.',
        );
      }
      history.push({
        at: nowStamp,
        who: user.username,
        what: `Commissioner approved SHP ${year} submission for ${state}; awaiting NGF final approval`,
      });
      const updated = await this.prisma.shp_Submission.update({
        where: { id: existing.id },
        data: {
          status: 'approved',
          approvedAt: new Date(),
          approvedBy: user.username,
          history,
          updatedBy: user.username,
        },
      });
      await Promise.all([
        this.notifyRoleGroup({
          group: 'officer',
          state,
          year,
          excludeUserId: user.id,
          text: `Approved by the Commissioner. Forwarded to NGF for final approval & dashboard publication.`,
        }),
        this.notifyRoleGroup({
          group: 'mda',
          state,
          year,
          excludeUserId: user.id,
          text: `${state} SHP ${year} was approved by the Commissioner and sent to NGF for final approval.`,
        }),
        this.notifyRoleGroup({
          group: 'ngf',
          state,
          year,
          excludeUserId: user.id,
          text: `${state} SHP ${year} has been approved by the Commissioner and is ready for NGF final approval & publication.`,
        }),
      ]);
      return updated;
    }

    if (dto.action === 'mda_approve') {
      if (role !== 'mda') {
        throw new ForbiddenException(
          'Only MDA Officers can grant MDA approval.',
        );
      }
      if (existing.status !== 'mda_review') {
        throw new BadRequestException(
          'DHPRS must submit the profile before MDA Officer approval.',
        );
      }

      const actingSections =
        Array.isArray(user.assignedSections) && user.assignedSections.length > 0
          ? user.assignedSections
          : dto.sectionId
            ? [dto.sectionId]
            : ['mda'];

      const nextMdaDone: Record<string, boolean> = { ...mdaDone };
      actingSections.forEach((sid) => {
        nextMdaDone[sid] = true;
      });
      nextMdaDone.__mdaApproved = true;

      const stateMdaUsers = await this.prisma.user.findMany({
        where: {
          role: 'mda',
          isActive: true,
          state: { equals: state, mode: 'insensitive' },
        },
        select: { assignedSections: true },
      });

      const requiredMdaSections = Array.from(
        new Set(
          stateMdaUsers.flatMap((u) =>
            Array.isArray(u.assignedSections) ? u.assignedSections : [],
          ),
        ),
      );
      const allMdaApproved =
        requiredMdaSections.length === 0 ||
        requiredMdaSections.every((sid) => Boolean(nextMdaDone[sid]));

      const secLabel = dto.sectionName || actingSections.join(', ');
      history.push({
        at: nowStamp,
        who: user.username,
        what: allMdaApproved
          ? `MDA Officer approved (${secLabel}); forwarded to Honourable Commissioner`
          : `MDA Officer approved (${secLabel}); awaiting remaining MDA approvals`,
      });

      const updated = await this.prisma.shp_Submission.update({
        where: { id: existing.id },
        data: {
          status: allMdaApproved ? 'submitted' : 'mda_review',
          mdaDone: nextMdaDone,
          history,
          updatedBy: user.username,
        },
      });

      if (allMdaApproved) {
        await Promise.all([
          this.notifyRoleGroup({
            group: 'commissioner',
            state,
            year,
            excludeUserId: user.id,
            text: `${state} MDA Officer approved SHP ${year}. Ready for Commissioner review and approval.`,
          }),
          this.notifyRoleGroup({
            group: 'officer',
            state,
            year,
            excludeUserId: user.id,
            text: `MDA Officer approved your SHP ${year} submission and forwarded it to the Commissioner.`,
          }),
          this.notifyRoleGroup({
            group: 'ngf',
            state,
            year,
            excludeUserId: user.id,
            text: `${state} SHP ${year} completed MDA approval and is now with the Commissioner.`,
          }),
        ]);
      }

      return updated;
    }

    if (dto.action === 'mda_return_to_dhprs') {
      if (role !== 'mda') {
        throw new ForbiddenException(
          'Only MDA Officers can return submissions to the DHPRS.',
        );
      }
      if (existing.status !== 'mda_review') {
        throw new BadRequestException(
          'Submission is not currently awaiting MDA Officer approval.',
        );
      }
      const trimmed = dto.note?.trim();
      if (!trimmed) {
        throw new BadRequestException('A comment/note is required when returning.');
      }
      const secId = dto.sectionId || user.assignedSections?.[0] || 'mda';
      const secName = dto.sectionName || secId;
      const nextApprovals = {
        ...approvals,
        [secId]: { st: 'returned', note: trimmed },
      };
      history.push({
        at: nowStamp,
        who: user.username,
        what: `MDA Officer returned ${secName} to the DHPRS: "${trimmed}"`,
      });
      const updated = await this.prisma.shp_Submission.update({
        where: { id: existing.id },
        data: {
          status: 'returned',
          mdaDone: {},
          approvals: nextApprovals,
          history,
          updatedBy: user.username,
        },
      });
      await Promise.all([
        this.notifyRoleGroup({
          group: 'officer',
          state,
          year,
          excludeUserId: user.id,
          text: `MDA Officer (${user.username}) returned ${secName}: "${trimmed}"`,
        }),
        this.notifyRoleGroup({
          group: 'ngf',
          state,
          year,
          excludeUserId: user.id,
          text: `${state}: MDA Officer returned ${secName} to the DHPRS.`,
        }),
      ]);
      return updated;
    }

    if (dto.action === 'ngf_approve') {
      return this.publishToDashboard(user, state, year);
    }

    if (dto.action === 'reopen_form') {
      if (!isNational) {
        throw new ForbiddenException(
          'Only NGF Secretariat / Admin can reopen a locked submission.',
        );
      }
      history.push({
        at: nowStamp,
        who: user.username,
        what: 'Reopened the form at the state’s request',
      });
      const updated = await this.prisma.shp_Submission.update({
        where: { id: existing.id },
        data: { status: 'draft', history, updatedBy: user.username },
      });
      await this.notifyRoleGroup({
        group: 'officer',
        state,
        year,
        excludeUserId: user.id,
        text: `NGF has reopened the SHP ${year} form for ${state}.`,
      });
      return updated;
    }

    if (dto.action === 'mda_return') {
      if (role !== 'mda') {
        throw new ForbiddenException(
          'Only MDA Officers can return assigned sections.',
        );
      }
      if (!dto.sectionId) {
        throw new BadRequestException('sectionId is required.');
      }
      const secName = dto.sectionName || dto.sectionId;
      const nextMdaDone = { ...mdaDone, [dto.sectionId]: true };
      history.push({
        at: nowStamp,
        who: user.username,
        what: `Returned ${secName} to the DHPRS`,
      });
      const updated = await this.prisma.shp_Submission.update({
        where: { id: existing.id },
        data: { mdaDone: nextMdaDone, history, updatedBy: user.username },
      });
      await this.notifyRoleGroup({
        group: 'officer',
        state,
        year,
        excludeUserId: user.id,
        text: `${user.username} (MDA) has completed ${secName} and returned it to you.`,
      });
      return updated;
    }

    if (dto.action === 'reopen_mda') {
      if (role !== 'dhprs') {
        throw new ForbiddenException(
          'Only the DHPRS can reopen sections for MDA Officers.',
        );
      }
      history.push({
        at: nowStamp,
        who: user.username,
        what: 'Reopened sections for the MDA officer',
      });
      const updated = await this.prisma.shp_Submission.update({
        where: { id: existing.id },
        data: { mdaDone: {}, history, updatedBy: user.username },
      });
      await this.notifyRoleGroup({
        group: 'mda',
        state,
        year,
        excludeUserId: user.id,
        text: `The DHPRS reopened your assigned sections for edits.`,
      });
      return updated;
    }

    throw new BadRequestException('Unsupported review action.');
  }

  async publishToDashboard(
    user: AuthReqUser,
    stateParam?: string,
    yearParam?: number,
  ) {
    const role = this.normalizeRole(user.role);
    const isNational = this.isNationalRole(role);
    if (!isNational) {
      throw new ForbiddenException(
        'Only NGF Secretariat / Admins can give NGF final approval and publish to the dashboard.',
      );
    }

    const state = this.resolveTargetState(user, stateParam);
    const year = yearParam ? Number(yearParam) : new Date().getFullYear();
    const existing = await this.findSubmission(state, year);
    if (!existing) {
      throw new BadRequestException(
        `No SHP submission found for ${state} (${year}).`,
      );
    }

    if (existing.status !== 'approved' && existing.status !== 'published') {
      const stageReasons: Record<string, string> = {
        draft:
          'DHPRS must submit, MDA Officer must approve, and Commissioner must approve before NGF final approval & publishing.',
        mda_review:
          'MDA Officer and Commissioner must approve before NGF final approval & publishing.',
        submitted:
          'Honourable Commissioner for Health must approve before NGF final approval & publishing.',
        returned:
          'Submission was returned for corrections and must complete DHPRS resubmission, MDA Officer approval, and Commissioner approval before NGF final approval & publishing.',
      };
      throw new BadRequestException(
        stageReasons[existing.status] ||
          `Cannot publish while status is "${existing.status}". Approval chain: DHPRS -> MDA Officer -> Commissioner -> NGF.`,
      );
    }

    const result = await this.analyticsSync.syncSubmissionToDashboard({
      state,
      year,
      values: ((existing.values as Record<string, any>) ?? {}) as Record<
        string,
        any
      >,
      rows: (existing.rows as any) ?? null,
      documents: ((existing.documents as Record<string, any>) ?? {}) as Record<
        string,
        any
      >,
    });

    const nowStamp = this.stampNow();
    const history = Array.isArray(existing.history)
      ? ([...existing.history] as any[])
      : [];
    history.push({
      at: nowStamp,
      who: user.username,
      what: `NGF final approval given & published SHP ${year} data for ${state} to Analytics Dashboard`,
    });

    const updated = await this.prisma.shp_Submission.update({
      where: { id: existing.id },
      data: {
        status: 'published',
        history,
        updatedBy: user.username,
      },
    });

    await Promise.all([
      this.notifyRoleGroup({
        group: 'officer',
        state,
        year,
        excludeUserId: user.id,
        text: `NGF gave final approval and published ${state} SHP ${year} data to the Analytics Dashboard.`,
      }),
      this.notifyRoleGroup({
        group: 'mda',
        state,
        year,
        excludeUserId: user.id,
        text: `NGF gave final approval and published ${state} SHP ${year} data to the Analytics Dashboard.`,
      }),
      this.notifyRoleGroup({
        group: 'commissioner',
        state,
        year,
        excludeUserId: user.id,
        text: `NGF gave final approval and published ${state} SHP ${year} data to the Analytics Dashboard.`,
      }),
    ]);

    return { ok: true, submission: updated, ...result };
  }
}
