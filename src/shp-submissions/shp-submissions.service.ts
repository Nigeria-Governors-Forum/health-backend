import {
  BadRequestException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { ReviewShpSubmissionDto } from './dto/review-shp-submission.dto';
import { SaveShpDraftDto } from './dto/save-shp-draft.dto';
import { SubmitShpProfileDto } from './dto/submit-shp-profile.dto';
import { ShpAnalyticsSyncService } from './shp-analytics-sync.service';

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

  async getOne(user: AuthReqUser, stateParam?: string, yearParam?: number) {
    const state = this.resolveTargetState(user, stateParam);
    const year = yearParam ? Number(yearParam) : new Date().getFullYear();
    const existing = await this.findSubmission(state, year);
    if (!existing) {
      return {
        state,
        year,
        status: 'draft',
        values: {},
        saved: {},
        approvals: {},
        mdaDone: {},
        rows: null,
        seq: null,
        history: [],
        exists: false,
      };
    }
    return { ...existing, exists: true };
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
      (existing.status === 'submitted' || existing.status === 'approved')
    ) {
      throw new BadRequestException(
        `Form for ${state} (${year}) is currently ${existing.status} and locked from editing.`,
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

    if (year >= 2026) {
      await this.analyticsSync.syncSubmissionToDashboard({
        state,
        year,
        values: nextValues,
        rows: (savedRecord.rows as any) ?? dto.rows ?? null,
      });
    }

    return savedRecord;
  }

  private validateForFinalSubmit(
    values: Record<string, any>,
    clientErrors?: Array<{ pid?: string; fid?: string; msg?: string }>,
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
      (existing.status === 'submitted' || existing.status === 'approved')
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

    const validationIssues = this.validateForFinalSubmit(
      mergedValues,
      dto.validationErrors,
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
          ? 'Submitted the form to the Commissioner'
          : 'Resubmitted the form to the Commissioner',
      },
    ];

    const record = existing
      ? await this.prisma.shp_Submission.update({
          where: { id: existing.id },
          data: {
            status: 'submitted',
            values: mergedValues,
            saved: dto.saved ?? ((existing.saved as any) || {}),
            approvals: nextApprovals,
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
            status: 'submitted',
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

    if (year >= 2026) {
      await this.analyticsSync.syncSubmissionToDashboard({
        state,
        year,
        values: mergedValues,
        rows: (record.rows as any) ?? dto.rows ?? null,
      });
    }

    await Promise.all([
      this.notifyRoleGroup({
        group: 'commissioner',
        state,
        year,
        excludeUserId: user.id,
        text: `${state} DHPRS has ${first ? 'submitted' : 'resubmitted'} the SHP ${year} form for your approval.`,
      }),
      this.notifyRoleGroup({
        group: 'ngf',
        state,
        year,
        excludeUserId: user.id,
        text: `${state} has ${first ? 'submitted' : 'resubmitted'} the SHP ${year} form to the Commissioner.`,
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
        what: `Approved ${dto.sectionName || dto.sectionId}`,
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
        what: `Returned ${secName} to the DHPRS with comments`,
      });
      const updated = await this.prisma.shp_Submission.update({
        where: { id: existing.id },
        data: {
          status: 'returned',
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
          'Only the Commissioner for Health can give final approval.',
        );
      }
      const unapproved = SECTION_IDS.filter(
        (id) => approvals[id]?.st !== 'approved',
      );
      if (unapproved.length > 0) {
        throw new BadRequestException(
          'All six sections must be approved before final sign-off.',
        );
      }
      history.push({
        at: nowStamp,
        who: user.username,
        what: `Approved the SHP ${year} submission for ${state}`,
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
      let syncResult: any = null;
      if (year >= 2026) {
        syncResult = await this.analyticsSync.syncSubmissionToDashboard({
          state,
          year,
          values: ((updated.values as Record<string, any>) ?? {}) as Record<
            string,
            any
          >,
          rows: (updated.rows as any) ?? null,
        });
        history.push({
          at: nowStamp,
          who: 'System',
          what: `Published SHP ${year} data for ${state} to Analytics Dashboard`,
        });
        await this.prisma.shp_Submission.update({
          where: { id: existing.id },
          data: { history },
        });
      }
      await Promise.all([
        this.notifyRoleGroup({
          group: 'officer',
          state,
          year,
          excludeUserId: user.id,
          text: `Approved by the Commissioner. SHP ${year} data is published to the Analytics Dashboard.`,
        }),
        this.notifyRoleGroup({
          group: 'ngf',
          state,
          year,
          excludeUserId: user.id,
          text: `${state} State Health Profile ${year} has been approved by the Commissioner and published to the dashboard.`,
        }),
      ]);
      return { ...updated, history, syncResult };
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
    if (!isNational && role !== 'hch') {
      throw new ForbiddenException(
        'Only NGF Secretariat / Admins or the State Commissioner can publish data to the dashboard.',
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
      what: `Published SHP ${year} data for ${state} to Analytics Dashboard`,
    });

    await this.prisma.shp_Submission.update({
      where: { id: existing.id },
      data: { history, updatedBy: user.username },
    });

    return { ok: true, ...result };
  }
}
