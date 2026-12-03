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
  ShpAnalyticsSyncService,
} from './shp-analytics-sync.service';

export interface PreviousPopulationBaseline {
  year: number;
  tpop: number | null;
  lpop: Record<string, number>;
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

  private async getPreviousYearPopulationBaseline(
    state: string,
    year: number,
  ): Promise<PreviousPopulationBaseline> {
    const prevYear = year - 1;
    const [prevSub, demRows, lgaRows] = await Promise.all([
      this.findSubmission(state, prevYear),
      this.prisma.demography.findMany({
        where: {
          state: { equals: state, mode: 'insensitive' },
          year: prevYear,
        },
        select: { indicator: true, value: true },
      }),
      this.prisma.demography_LGA.findMany({
        where: {
          state: { equals: state, mode: 'insensitive' },
          year: prevYear,
        },
        select: { lga: true, lga_population: true },
      }),
    ]);

    const prevSubValues = ((prevSub?.values as Record<string, any>) ??
      {}) as Record<string, any>;

    const lgaPopByName = new Map<string, number>();
    for (const row of lgaRows) {
      const key = this.normalizeNameKey(row.lga);
      if (
        key &&
        typeof row.lga_population === 'number' &&
        Number.isFinite(row.lga_population) &&
        row.lga_population > 0 &&
        !lgaPopByName.has(key)
      ) {
        lgaPopByName.set(key, Math.round(row.lga_population));
      }
    }

    const lpop: Record<string, number> = {};
    for (const l of SHP_LGA_NAMES) {
      const fromSub = prevSubValues[`lpop_${l.id}`];
      if (
        typeof fromSub === 'number' &&
        Number.isFinite(fromSub) &&
        fromSub > 0
      ) {
        lpop[l.id] = Math.round(fromSub);
        continue;
      }
      const fromDb = lgaPopByName.get(this.normalizeNameKey(l.name));
      if (typeof fromDb === 'number') {
        lpop[l.id] = fromDb;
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

    return { year: prevYear, tpop, lpop };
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
    return merged;
  }

  async getOne(user: AuthReqUser, stateParam?: string, yearParam?: number) {
    const state = this.resolveTargetState(user, stateParam);
    const year = yearParam ? Number(yearParam) : new Date().getFullYear();
    const [existing, previousBaseline] = await Promise.all([
      this.findSubmission(state, year),
      this.getPreviousYearPopulationBaseline(state, year),
    ]);
    if (!existing) {
      return {
        state,
        year,
        status: 'draft',
        values: this.mergePopulationPrefill({}, previousBaseline),
        previousBaseline,
        saved: {},
        approvals: {},
        mdaDone: {},
        rows: null,
        seq: null,
        history: [],
        exists: false,
      };
    }
    const existingValues = ((existing.values as Record<string, any>) ??
      {}) as Record<string, any>;
    return {
      ...existing,
      values: this.mergePopulationPrefill(existingValues, previousBaseline),
      previousBaseline,
      exists: true,
    };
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
      const lgaNameMap = new Map(SHP_LGA_NAMES.map((l) => [l.id, l.name]));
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
