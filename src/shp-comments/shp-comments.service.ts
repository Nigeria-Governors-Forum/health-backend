import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { CreateShpCommentDto } from './dto/create-shp-comment.dto';

export interface AuthReqUser {
  id: number;
  email: string;
  username: string;
  role: string;
  state: string;
}

export type CommentRecipientRole = 'officer' | 'mda' | 'commissioner' | 'ngf';

const NATIONAL_ROLES = new Set([
  'ngf',
  'h-admin',
  's-admin',
  'admin',
  'administrator',
]);

const RECIPIENT_LABELS: Record<CommentRecipientRole, string> = {
  officer: 'Officer (DHPRS)',
  mda: 'MDA Officer',
  commissioner: 'Commissioner',
  ngf: 'NGF',
};

@Injectable()
export class ShpCommentsService {
  constructor(private readonly prisma: PrismaService) {}

  private isNationalRole(role?: string): boolean {
    return NATIONAL_ROLES.has((role ?? '').trim().toLowerCase());
  }

  private resolveStakeholderGroup(role?: string): CommentRecipientRole | null {
    const r = (role ?? '').trim().toLowerCase();
    if (r === 'dhprs') return 'officer';
    if (r === 'mda') return 'mda';
    if (r === 'hch') return 'commissioner';
    if (NATIONAL_ROLES.has(r)) return 'ngf';
    return null;
  }

  private getRolesForGroup(group: CommentRecipientRole): string[] {
    if (group === 'officer') return ['dhprs'];
    if (group === 'mda') return ['mda'];
    if (group === 'commissioner') return ['hch'];
    return Array.from(NATIONAL_ROLES);
  }

  private async notifyStakeholderGroups(params: {
    groups: CommentRecipientRole[];
    state: string;
    year: number;
    commentId: number;
    text: string;
    excludeUserId?: number;
  }) {
    const uniqueGroups = Array.from(new Set(params.groups));
    if (uniqueGroups.length === 0) return;

    const notificationsData: Array<{
      recipientGroup: string;
      userId: number | null;
      state: string;
      year: number;
      commentId: number;
      text: string;
      read: boolean;
    }> = [];

    for (const group of uniqueGroups) {
      const roleMatches = this.getRolesForGroup(group);
      const stateScoped = group !== 'ngf';

      const targetUsers = await this.prisma.user.findMany({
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

      if (targetUsers.length > 0) {
        for (const u of targetUsers) {
          notificationsData.push({
            recipientGroup: group,
            userId: u.id,
            state: params.state,
            year: params.year,
            commentId: params.commentId,
            text: params.text,
            read: false,
          });
        }
      } else {
        notificationsData.push({
          recipientGroup: group,
          userId: null,
          state: params.state,
          year: params.year,
          commentId: params.commentId,
          text: params.text,
          read: false,
        });
      }
    }

    if (notificationsData.length > 0) {
      await this.prisma.shp_Notification.createMany({
        data: notificationsData,
      });
    }
  }

  private buildNotificationFilter(user: AuthReqUser, year?: number) {
    const selfGroup = this.resolveStakeholderGroup(user.role);
    const isNational = this.isNationalRole(user.role);
    const orClauses: Record<string, any>[] = [{ userId: user.id }];

    if (selfGroup) {
      orClauses.push({
        userId: null,
        recipientGroup: selfGroup,
        ...(isNational || !user.state || user.state === 'All'
          ? {}
          : { state: { equals: user.state.trim(), mode: 'insensitive' } }),
      });
    }

    return {
      ...(year ? { year: Number(year) } : {}),
      OR: orClauses,
    };
  }

  async findAll(
    user: AuthReqUser,
    filters: {
      year?: number;
      state?: string;
      status?: string;
      kind?: string;
      recipientRole?: string;
      target?: string;
    },
  ) {
    const isNational = this.isNationalRole(user.role);
    const selfGroup = this.resolveStakeholderGroup(user.role);
    const baseAnd: Record<string, any>[] = [];

    if (filters.year) {
      baseAnd.push({ year: Number(filters.year) });
    }

    if (isNational) {
      if (filters.state && filters.state !== 'All') {
        baseAnd.push({
          state: { equals: filters.state.trim(), mode: 'insensitive' },
        });
      }
    } else {
      if (user.state && user.state !== 'All') {
        baseAnd.push({
          state: { equals: user.state.trim(), mode: 'insensitive' },
        });
      }
      // State-level users only see comments directed to them or authored by their role/user;
      // NGF/National roles see all comments and questions across all states and recipients.
      if (selfGroup) {
        baseAnd.push({
          OR: [
            { recipientRoles: { has: selfGroup } },
            { recipientRole: selfGroup },
            { authorId: user.id },
            { authorRole: { in: this.getRolesForGroup(selfGroup) } },
          ],
        });
      }
    }

    const baseWhere = baseAnd.length > 0 ? { AND: baseAnd } : {};
    const queryAnd: Record<string, any>[] = [...baseAnd];

    if (filters.status && filters.status !== 'all') {
      queryAnd.push({ status: filters.status.trim().toLowerCase() });
    }
    if (filters.kind && filters.kind !== 'all') {
      queryAnd.push({ kind: filters.kind.trim().toLowerCase() });
    }
    if (filters.recipientRole && filters.recipientRole !== 'all') {
      const targetRole = filters.recipientRole.trim().toLowerCase();
      queryAnd.push({
        OR: [
          { recipientRoles: { has: targetRole } },
          { recipientRole: targetRole },
        ],
      });
    }
    if (filters.target) {
      queryAnd.push({ target: filters.target.trim() });
    }

    const queryWhere = queryAnd.length > 0 ? { AND: queryAnd } : {};

    const [data, openCount, resolvedCount] = await Promise.all([
      this.prisma.shp_Comment.findMany({
        where: queryWhere,
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
      }),
      this.prisma.shp_Comment.count({
        where: { AND: [...baseAnd, { status: 'open' }] },
      }),
      this.prisma.shp_Comment.count({
        where: { AND: [...baseAnd, { status: 'resolved' }] },
      }),
    ]);

    return {
      total: openCount + resolvedCount,
      openCount,
      resolvedCount,
      data,
    };
  }

  async create(user: AuthReqUser, dto: CreateShpCommentDto) {
    const senderGroup = this.resolveStakeholderGroup(user.role);
    if (!senderGroup) {
      throw new ForbiddenException(
        'Your account role is not authorized to send SHP comments.',
      );
    }

    const rawRecipients: CommentRecipientRole[] = [
      ...(Array.isArray(dto.recipientRoles) ? dto.recipientRoles : []),
      ...(dto.recipientRole ? [dto.recipientRole] : []),
    ];
    const recipientRoles = Array.from(new Set(rawRecipients));

    if (recipientRoles.length === 0) {
      throw new BadRequestException(
        'Select at least one recipient group (Officer, MDA Officer, Commissioner, or NGF).',
      );
    }
    if (recipientRoles.includes(senderGroup)) {
      throw new BadRequestException(
        'You cannot send a comment to your own role.',
      );
    }

    const isNational = this.isNationalRole(user.role);
    const resolvedState =
      isNational && dto.state && dto.state !== 'All'
        ? dto.state.trim()
        : user.state && user.state !== 'All'
          ? user.state.trim()
          : 'Abia';

    const year = dto.year ? Number(dto.year) : new Date().getFullYear();
    const kind = dto.kind ?? 'comment';
    const trimmedText = dto.text.trim();
    const snippet =
      trimmedText.length > 90 ? `${trimmedText.slice(0, 87)}...` : trimmedText;

    const target = dto.target.trim();
    const pageId = dto.pageId?.trim() || null;
    if (
      pageId === 'p8' ||
      pageId === 'p9' ||
      target === 'p:p8' ||
      target === 'p:p9' ||
      target.startsWith('f:fin_') ||
      target.startsWith('f:pg')
    ) {
      throw new BadRequestException(
        'Comments are not allowed on Health Finance and Spending by Programme pages.',
      );
    }

    const created = await this.prisma.shp_Comment.create({
      data: {
        state: resolvedState,
        year,
        target,
        pageId,
        sectionId: dto.sectionId?.trim() || null,
        label: dto.label.trim(),
        text: trimmedText,
        kind,
        recipientRole: recipientRoles[0],
        recipientRoles,
        status: 'open',
        authorId: user.id,
        authorName: user.username,
        authorRole: (user.role ?? '').trim().toLowerCase(),
      },
    });

    const recipientSummary = recipientRoles
      .map((r) => RECIPIENT_LABELS[r])
      .join(' & ');
    await this.notifyStakeholderGroups({
      groups: recipientRoles,
      state: resolvedState,
      year,
      commentId: created.id,
      excludeUserId: user.id,
      text: `${user.username} (${resolvedState}) sent a ${kind} to ${recipientSummary} on "${created.label}": "${snippet}"`,
    });

    return created;
  }

  async updateStatus(
    user: AuthReqUser,
    id: number,
    status: 'open' | 'resolved',
    resolutionNote?: string,
  ) {
    const existing = await this.prisma.shp_Comment.findUnique({
      where: { id },
    });
    if (!existing) {
      throw new NotFoundException(`Comment #${id} not found`);
    }

    const isNational = this.isNationalRole(user.role);
    const selfGroup = this.resolveStakeholderGroup(user.role);
    if (
      !isNational &&
      user.state &&
      user.state !== 'All' &&
      existing.state.toLowerCase() !== user.state.trim().toLowerCase()
    ) {
      throw new ForbiddenException(
        'You can only update comments belonging to your state.',
      );
    }

    const existingRecipients = (
      existing.recipientRoles?.length
        ? existing.recipientRoles
        : existing.recipientRole
          ? [existing.recipientRole]
          : []
    ) as CommentRecipientRole[];
    const authorGroup = this.resolveStakeholderGroup(existing.authorRole);

    if (
      !isNational &&
      selfGroup &&
      !existingRecipients.includes(selfGroup) &&
      existing.authorId !== user.id &&
      authorGroup !== selfGroup
    ) {
      throw new ForbiddenException(
        'You can only update comments addressed to or created by your role.',
      );
    }

    const cleanedNote = resolutionNote?.trim() || null;

    const updated = await this.prisma.shp_Comment.update({
      where: { id },
      data:
        status === 'resolved'
          ? {
              status: 'resolved',
              resolvedById: user.id,
              resolvedBy: user.username,
              resolvedAt: new Date(),
              resolutionNote: cleanedNote,
            }
          : {
              status: 'open',
              resolvedById: null,
              resolvedBy: null,
              resolvedAt: null,
              resolutionNote: null,
            },
    });

    const notifyGroups = Array.from(
      new Set([
        ...(authorGroup ? [authorGroup] : []),
        ...existingRecipients,
      ]),
    ).filter((g) => g !== selfGroup);

    if (notifyGroups.length > 0) {
      const noteText =
        status === 'resolved' && cleanedNote ? ` — Note: "${cleanedNote}"` : '';
      await this.notifyStakeholderGroups({
        groups: notifyGroups,
        state: existing.state,
        year: existing.year,
        commentId: existing.id,
        excludeUserId: user.id,
        text: `${user.username} marked "${existing.label}" comment as ${status}${noteText}.`,
      });
    }

    if (status === 'resolved') {
      await this.prisma.shp_Notification.updateMany({
        where: {
          commentId: existing.id,
          read: false,
          userId: user.id,
        },
        data: { read: true },
      });
    }

    return updated;
  }

  async getNotifications(user: AuthReqUser, year?: number) {
    const where = this.buildNotificationFilter(user, year);
    const data = await this.prisma.shp_Notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    const unreadCount = data.filter((n) => !n.read).length;
    return { unreadCount, data };
  }

  async markNotificationsRead(user: AuthReqUser, year?: number) {
    const where = {
      ...this.buildNotificationFilter(user, year),
      read: false,
    };
    await this.prisma.shp_Notification.updateMany({
      where,
      data: { read: true },
    });
    return { ok: true };
  }
}
