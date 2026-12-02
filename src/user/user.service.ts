import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { CreateUserDto } from './create-user.dto';
import { UpdateUserDto } from './update-user.dto';
import { JwtService } from '@nestjs/jwt';
import * as XLSX from 'xlsx';
import { Observable, Subject } from 'rxjs';

function parseNumericValue(val: any, isFloat = false): number | null {
  if (val === null || val === undefined) return null;
  if (typeof val === 'number') {
    return isNaN(val) ? null : isFloat ? val : Math.round(val);
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (
      !trimmed ||
      trimmed === '-' ||
      trimmed === 'N/A' ||
      trimmed.toLowerCase() === 'null' ||
      trimmed.toLowerCase() === 'no data'
    ) {
      return null;
    }
    const num = parseFloat(trimmed);
    return isNaN(num) ? null : isFloat ? num : Math.round(num);
  }
  return null;
}

function getPrismaModel(prisma: any, name: string): any {
  const norm = name.trim().replace(/\s+/g, '_').toLowerCase();
  if (norm === 'demography_lga') {
    return prisma.demography_LGA;
  }
  if (norm === 'hfcilities' || norm === 'health_facilities') {
    return prisma.health_Facilities;
  }
  if (
    norm === 'health_fac_service_provision' ||
    norm === 'health_facilities_service_provision'
  ) {
    return prisma.health_Fac_Service_Provision;
  }
  if (norm === 'health_training_institutions') {
    return prisma.health_Training_Institutions;
  }
  if (norm === 'health_fin') {
    return prisma.health_Fin;
  }
  if (
    norm === 'threat_vulnerability_assessment' ||
    norm === 'threat_assessment' ||
    norm === 'threat_vulnerability'
  ) {
    return prisma.threat_Vulnerability_Assessment;
  }
  if (norm === 'threat_vulnerability_lga' || norm === 'threat_lga') {
    return prisma.threat_Vulnerability_LGA;
  }
  const proto = Object.getPrototypeOf(prisma);
  const keys = [...Object.keys(prisma), ...Object.getOwnPropertyNames(proto)];
  for (const k of keys) {
    if (k.toLowerCase() === norm) return prisma[k];
  }
  return prisma[norm] || prisma[name];
}

function parseYearCreated(val: any): number | null {
  if (val === null || val === undefined || val === '') return null;
  if (typeof val === 'number') {
    if (val > 10000) {
      const date = new Date((val - 25569) * 86400 * 1000);
      return date.getFullYear();
    }
    return val;
  }
  const str = String(val).trim();
  const match = str.match(/\b(19\d\d|20\d\d)\b/);
  if (match) {
    return parseInt(match[1], 10);
  }
  const num = parseInt(str, 10);
  return isNaN(num) ? null : num;
}

function excelDateToYear(excelDate: number): number {
  const date = new Date((excelDate - 25569) * 86400 * 1000);
  return date.getFullYear();
}
@Injectable()
export class UserService {
  constructor(
    private readonly prisma: PrismaService,
    private jwtService: JwtService,
  ) { }

  private progress$ = new Subject<{ message: string; percent: number }>();

  private uniqueKeys: Record<string, string[]> = {
    Demography: ['state', 'year', 'indicator', 'category_1', 'category_2'],
    Demography_LGA: ['state', 'lga', 'year'],
    Access_Service_Utilization: [
      'state',
      'calendar_year',
      'data_year',
      'indicator',
    ],
    Health_Fin: [
      'state',
      'year',
      'category',
      'indicator',
      'expenditure_type',
      'program_classification',
    ],
    LGA_Fin: ['state', 'lga', 'year', 'indicator', 'exp_type', 'status'],
    LGA_PCap: ['state', 'lga', 'year'],
    Scorecards: ['state', 'name', 'year', 'indicator', 'round'],
    Partners_Mapping: [
      'state',
      'year',
      'partner',
      'intervention_area',
      'coverage_area',
    ],
    HFcilities: ['state', 'year', 'indicator', 'level', 'ownership'],
    Health_Facilities: ['state', 'year', 'indicator', 'level', 'ownership'],
    Health_Fac_Service_Provision: ['state', 'year', 'service_provision'],
    Health_Facilities_Service_Provision: ['state', 'year', 'service_provision'],
    HRH: ['state', 'year', 'indicator'],
    Health_Training_Institutions: ['state', 'year', 'institution', 'ownership'],
    Insurance_Coverage: ['state', 'year', 'indicator', 'enrollee_type'],
    Health_Outcomes: [
      'state',
      'calendar_year',
      'data_year',
      'indicator',
    ],
    NDHS: ['state', 'year', 'category', 'indicator'],
    Per_Capita: ['state', 'year'],

    Admission_Quota: ['state', 'year', 'indicator', 'faculty'],
    Flagship_Project: ['state', 'year', 'project'], // only one per state/year
    Presidential_Indicators: ['state', 'year', 'indicator'], // only one per state/year
    LGA_Population: ['state', 'year', 'lga'], // only one per state/year
    Threat_Vulnerability_Assessment: ['state', 'year'],
    Threat_Assessment: ['state', 'year'],
    Threat_Vulnerability_LGA: ['state', 'lga', 'year'],
    Threat_LGA: ['state', 'lga', 'year'],
  };

  private readonly officialRoleMeta: Record<
    string,
    { roleLabel: string; portalView: string; defaultPage: string }
  > = {
      dhprs: {
        roleLabel: 'Director of Health Planning, Research & Statistics',
        portalView: 'dhprs',
        defaultPage: 'p1',
      },
      mda: {
        roleLabel: 'MDA Officer (Guest Login)',
        portalView: 'mda',
        defaultPage: 'assigned',
      },
      hch: {
        roleLabel: 'Honourable Commissioner for Health',
        portalView: 'hch',
        defaultPage: 'review',
      },
      ngf: {
        roleLabel: 'NGF Health Team',
        portalView: 'ngf',
        defaultPage: 'dash',
      },
      'h-admin': {
        roleLabel: 'Health Administrator',
        portalView: 'h-admin',
        defaultPage: 'dash',
      },
      's-admin': {
        roleLabel: 'Super Administrator',
        portalView: 's-admin',
        defaultPage: 'admin',
      },
    };

  private normalizeRole(role?: string): string {
    const clean = (role ?? '').trim().toLowerCase();
    if (clean === 'admin' || clean === 'administrator') {
      return 's-admin';
    }
    return clean;
  }

  private buildAuthUser(user: any) {
    const normalizedRole = this.normalizeRole(user.role);
    const meta = this.officialRoleMeta[normalizedRole] ?? {
      roleLabel: user.role,
      portalView: normalizedRole || 'user',
      defaultPage: 'dashboard',
    };

    return {
      sub: user.id,
      id: user.id,
      email: user.email,
      username: user.username,
      role: normalizedRole,
      roleLabel: meta.roleLabel,
      portalView: meta.portalView,
      defaultPage: meta.defaultPage,
      state: user.state,
      organization: user.organization ?? null,
      assignedSections: Array.isArray(user.assignedSections)
        ? user.assignedSections
        : [],
      isActive: user.isActive ?? true,
      lastLoginAt: user.lastLoginAt ?? null,
    };
  }

  assertAdminRole(reqUser: any) {
    const role = this.normalizeRole(reqUser?.role);
    if (!['ngf', 'h-admin', 's-admin'].includes(role)) {
      throw new ForbiddenException(
        'Only NGF, Health Admin, or Super Admin can manage user accounts.',
      );
    }
  }

  async findAll() {
    const users = await this.prisma.user.findMany({
      orderBy: { id: 'asc' },
    });
    return { users: users.map(({ password, ...rest }) => rest) };
  }

  async create(data: CreateUserDto) {
    const normalizedEmail = data.email.trim().toLowerCase();
    const existingUser = await this.findByEmail(normalizedEmail);

    if (existingUser) {
      throw new ConflictException('A user with this email already exists');
    }
    const hashedPassword = await bcrypt.hash(data.password, 10);
    const normalizedRole = this.normalizeRole(data.role);
    const user = await this.prisma.user.create({
      data: {
        ...data,
        username: data.username.trim(),
        email: normalizedEmail,
        role: normalizedRole,
        state: data.state.trim(),
        organization: data.organization?.trim() || null,
        assignedSections: Array.isArray(data.assignedSections)
          ? data.assignedSections
          : [],
        isActive: data.isActive ?? true,
        password: hashedPassword,
      },
    });
    const { password, ...result } = user;
    return result;
  }

  async update(id: string, data: UpdateUserDto) {
    const numericId = Number(id);
    const current = await this.prisma.user.findUnique({
      where: { id: numericId },
    });
    if (!current) {
      throw new NotFoundException('User account not found');
    }

    const updateData: any = { ...data };
    if (data.username !== undefined) {
      updateData.username = data.username.trim();
    }
    if (data.email !== undefined) {
      const normalizedEmail = data.email.trim().toLowerCase();
      if (normalizedEmail !== current.email.toLowerCase()) {
        const conflict = await this.findByEmail(normalizedEmail);
        if (conflict && conflict.id !== numericId) {
          throw new ConflictException('Another user already uses this email');
        }
      }
      updateData.email = normalizedEmail;
    }
    if (data.role !== undefined) {
      updateData.role = this.normalizeRole(data.role);
    }
    if (data.state !== undefined) {
      updateData.state = data.state.trim();
    }
    if (data.organization !== undefined) {
      updateData.organization = data.organization.trim() || null;
    }
    if (data.password && data.password.trim()) {
      updateData.password = await bcrypt.hash(data.password.trim(), 10);
    } else {
      delete updateData.password;
    }
    const updated = await this.prisma.user.update({
      where: { id: numericId },
      data: updateData,
    });
    const { password, ...result } = updated;
    return result;
  }

  async remove(id: string, currentUserId?: number) {
    const numericId = Number(id);
    if (currentUserId && numericId === Number(currentUserId)) {
      throw new BadRequestException(
        'You cannot delete your own account while signed in.',
      );
    }
    return this.prisma.user.delete({
      where: { id: numericId },
    });
  }

  async findByEmail(email: string) {
    const trimmed = email.trim();
    const exactMatch = await this.prisma.user.findUnique({
      where: { email: trimmed },
    });
    if (exactMatch || typeof this.prisma.user.findFirst !== 'function') {
      return exactMatch;
    }
    return await this.prisma.user.findFirst({
      where: {
        email: {
          equals: trimmed,
          mode: 'insensitive',
        },
      },
    });
  }

  async getProfile(userId: number) {
    const user = await this.prisma.user.findUnique({
      where: { id: Number(userId) },
    });
    if (!user) {
      throw new NotFoundException('User account not found');
    }
    if (user.isActive === false) {
      throw new ForbiddenException('Your account has been deactivated');
    }
    return this.buildAuthUser(user);
  }

  async getOfficialTeam(reqUser: any, requestedState?: string) {
    const callerRole = this.normalizeRole(reqUser?.role);
    const isNational = ['ngf', 'h-admin', 's-admin'].includes(callerRole);
    const targetState =
      isNational && requestedState && requestedState !== 'All'
        ? requestedState.trim()
        : reqUser?.state && reqUser.state !== 'All'
          ? String(reqUser.state).trim()
          : 'Abia';

    const users = await this.prisma.user.findMany({
      where: {
        role: { in: ['mda', 'dhprs', 'hch'] },
        state: { equals: targetState, mode: 'insensitive' },
      },
      orderBy: { createdAt: 'desc' },
    });

    return {
      state: targetState,
      team: users.map((u) => ({
        id: u.id,
        name: u.username,
        email: u.email,
        role: u.role,
        mda: u.organization || `${targetState} State Ministry of Health`,
        sections: u.assignedSections || [],
        state: u.state,
        isActive: u.isActive,
        at: u.createdAt.toLocaleString('en-GB', {
          day: 'numeric',
          month: 'short',
          hour: '2-digit',
          minute: '2-digit',
        }),
      })),
    };
  }

  async inviteOfficialMda(
    reqUser: any,
    body: {
      name: string;
      email: string;
      organization: string;
      sections: string[];
      state?: string;
    },
  ) {
    const callerRole = this.normalizeRole(reqUser?.role);
    const isNational = ['ngf', 'h-admin', 's-admin'].includes(callerRole);
    if (callerRole !== 'dhprs' && !isNational) {
      throw new ForbiddenException(
        'Only State DHPRS or NGF Admins can invite MDA officers.',
      );
    }

    const email = (body.email || '').trim().toLowerCase();
    const name = (body.name || '').trim();
    const org = (body.organization || '').trim();
    const sections = Array.isArray(body.sections)
      ? Array.from(new Set(body.sections.filter(Boolean)))
      : [];

    if (!email || !name || !org || sections.length === 0) {
      throw new BadRequestException(
        'Name, email, MDA organization, and at least one assigned section are required.',
      );
    }

    const targetState =
      isNational && body.state && body.state !== 'All'
        ? body.state.trim()
        : reqUser?.state && reqUser.state !== 'All'
          ? String(reqUser.state).trim()
          : 'Abia';

    const existing = await this.findByEmail(email);
    const defaultPassword = process.env.SHP_SEED_PASSWORD || 'demo1234';
    const hashedPassword = await bcrypt.hash(defaultPassword, 10);

    const saved = existing
      ? await this.prisma.user.update({
        where: { id: existing.id },
        data: {
          username: name,
          role: 'mda',
          state: targetState,
          organization: org,
          assignedSections: sections,
          invitedById: reqUser.id,
          isActive: true,
        },
      })
      : await this.prisma.user.create({
        data: {
          email,
          username: name,
          password: hashedPassword,
          role: 'mda',
          state: targetState,
          organization: org,
          assignedSections: sections,
          invitedById: reqUser.id,
          isActive: true,
        },
      });

    return {
      id: saved.id,
      name: saved.username,
      email: saved.email,
      mda: saved.organization || org,
      sections: saved.assignedSections,
      state: saved.state,
      at: saved.createdAt.toLocaleString('en-GB', {
        day: 'numeric',
        month: 'short',
        hour: '2-digit',
        minute: '2-digit',
      }),
    };
  }

  async resetPassword(email: string, newPassword: string) {
    const user = await this.findByEmail(email);
    if (!user) {
      throw new BadRequestException('User with this email does not exist');
    }
    const hashedPassword = await bcrypt.hash(newPassword, 10);
    await this.prisma.user.update({
      where: { id: user.id },
      data: { password: hashedPassword },
    });
    return { message: 'Password reset successfully' };
  }

  async validateUser(email: string, password: string) {
    const user = await this.findByEmail(email);
    if (!user) throw new UnauthorizedException('User not found with email');
    if (user.isActive === false) {
      throw new ForbiddenException('Your account has been deactivated');
    }
    const isPasswordValid = await bcrypt.compare(password, user.password);
    if (!isPasswordValid)
      throw new UnauthorizedException('Invalid credentials');
    return await this.prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() },
    });
  }

  async login(user: any) {
    const payload = this.buildAuthUser(user);
    return {
      access_token: this.jwtService.sign(payload),
      user: payload,
    };
  }

  async officialLogin(email: string, password: string) {
    const user = await this.validateUser(email, password);
    const normalizedRole = this.normalizeRole(user.role);
    if (!this.officialRoleMeta[normalizedRole]) {
      throw new ForbiddenException(
        'This account does not have access to the Official SHP 2027 Portal.',
      );
    }
    return this.login(user);
  }

  async uploadFromWorkbook(workbook: XLSX.WorkBook, defaultYear?: number) {
    const totalSheets = workbook.SheetNames.length;
    let processedSheets = 0;
    const sheetReports: Array<{
      sheetName: string;
      canonicalKey: string;
      status: 'SUCCESS' | 'WARNING' | 'FAILED' | 'SKIPPED';
      totalRows: number;
      createdRows: number;
      updatedRows: number;
      skippedRows: number;
      issues: string[];
    }> = [];

    for (const sheetName of workbook.SheetNames) {
      processedSheets++;
      const percent = Math.round((processedSheets / totalSheets) * 100);

      this.progress$.next({
        message: `📂 Processing ${sheetName} out of ${totalSheets} ...`,
        percent,
      });

      const sheetData = XLSX.utils.sheet_to_json<Record<string, any>>(
        workbook.Sheets[sheetName],
      );

      let canonicalSheetKey = sheetName.trim().replace(/\s+/g, '_');
      const normLower = canonicalSheetKey.toLowerCase();
      if (normLower === 'demography_lga') canonicalSheetKey = 'Demography_LGA';
      else if (normLower === 'health_fin')
        canonicalSheetKey = 'Health_Fin';
      else if (normLower === 'health_facilities')
        canonicalSheetKey = 'Health_Facilities';
      else if (
        normLower === 'health_fac_service_provision' ||
        normLower === 'health_facilities_service_provision'
      )
        canonicalSheetKey = 'Health_Fac_Service_Provision';
      else if (
        normLower === 'health_training_institutions'
      )
        canonicalSheetKey = 'Health_Training_Institutions';
      else if (
        normLower === 'threat_vulnerability_assessment' ||
        normLower === 'threat_assessment' ||
        normLower === 'threat_vulnerability' ||
        normLower === 'threat'
      )
        canonicalSheetKey = 'Threat_Vulnerability_Assessment';
      else if (
        normLower === 'threat_vulnerability_lga' ||
        normLower === 'threat_lga'
      )
        canonicalSheetKey = 'Threat_Vulnerability_LGA';

      const usesCalendarYear =
        canonicalSheetKey === 'Access_Service_Utilization' ||
        canonicalSheetKey === 'Health_Outcomes';

      if (!sheetData.length) {
        sheetReports.push({
          sheetName,
          canonicalKey: canonicalSheetKey,
          status: 'SKIPPED',
          totalRows: 0,
          createdRows: 0,
          updatedRows: 0,
          skippedRows: 0,
          issues: ['Sheet is empty'],
        });
        continue;
      }

      const prismaModel = getPrismaModel(this.prisma, canonicalSheetKey);
      if (!prismaModel) {
        console.warn(`⚠️ Skipping ${sheetName} — not found in Prisma client`);
        sheetReports.push({
          sheetName,
          canonicalKey: canonicalSheetKey,
          status: 'SKIPPED',
          totalRows: sheetData.length,
          createdRows: 0,
          updatedRows: 0,
          skippedRows: sheetData.length,
          issues: [`No matching Prisma database model found for sheet: ${sheetName}`],
        });
        continue;
      }

      const modelFields = (Prisma as any).dmmf?.datamodel?.models?.find(
        (m: any) => m.name.toLowerCase() === canonicalSheetKey.toLowerCase(),
      )?.fields.map((f: any) => f.name);
      const validFieldsSet = modelFields ? new Set(modelFields) : null;

      let successCount = 0;
      let skippedCount = 0;
      const issues: string[] = [];

      try {
        const uniqueFields =
          this.uniqueKeys[canonicalSheetKey] || this.uniqueKeys[sheetName];
        if (!uniqueFields) {
          throw new Error(`No unique keys defined for sheet: ${sheetName}`);
        }

        // 1. Fetch existing records to build in-memory lookup map
        const existingRecords = await prismaModel.findMany();
        const existingMap = new Map<string, any>();
        for (const rec of existingRecords) {
          const compositeKey = uniqueFields
            .map((f) =>
              String(rec[f] ?? '')
                .toLowerCase()
                .trim(),
            )
            .join('|');
          existingMap.set(compositeKey, rec);
        }

        const toCreate: any[] = [];
        const toUpdate: { where: any; data: any }[] = [];

        // 2. Process rows in-memory
        for (const row of sheetData) {
          const sanitized: Record<string, any> = {};
          for (const key of Object.keys(row)) {
            let fieldName = key.trim().replace(/\s+/g, '_').toLowerCase();
            let value = row[key];

            // Normalize state strings
            if (fieldName === 'state' && value !== undefined && value !== null) {
              value = String(value).trim();
              if (
                value === 'FCT-Abuja' ||
                value === 'Federal Capital Territory'
              ) {
                value = 'FCT';
              }
            }

            // Normalize year numbers
            if (fieldName === 'year' && value !== undefined && value !== null) {
              const parsedYr = parseInt(String(value), 10);
              value = isNaN(parsedYr) ? null : parsedYr;
            }

            if (
              usesCalendarYear &&
              fieldName === 'calendar_year' &&
              value !== undefined &&
              value !== null
            ) {
              const parsedYr = parseInt(String(value), 10);
              value = isNaN(parsedYr) ? null : parsedYr;
            }

            if (
              usesCalendarYear &&
              fieldName === 'data_year' &&
              value !== undefined &&
              value !== null
            ) {
              value = String(value).trim();
            }

            // Date handling
            if (fieldName === 'period' && value) {
              sanitized.year = excelDateToYear(value);
              continue;
            }

            if (
              canonicalSheetKey === 'Scorecards' &&
              fieldName === 'value' &&
              value !== undefined &&
              value !== null
            ) {
              value = String(value).trim();
            }

            if (
              canonicalSheetKey === 'Partners_Mapping' &&
              fieldName === 'coverage_area' &&
              value !== undefined &&
              value !== null
            ) {
              value = String(value).trim();
            }

            // Parse numeric fields safely for integers and floats across all models
            if (
              fieldName === 'lga_population' ||
              fieldName === 'number_of_wards' ||
              fieldName === 'hard_to_reach_wards' ||
              fieldName === 'health_facilities' ||
              fieldName === 'density' ||
              (fieldName === 'value' && canonicalSheetKey !== 'Scorecards') ||
              fieldName === 'values' ||
              fieldName === 'state_population' ||
              fieldName === 'target' ||
              fieldName === 'number' ||
              fieldName === 'percentage'
            ) {
              const ind = row['Indicator'] || row['indicator'];
              if (ind === 'Year Created') {
                value = parseYearCreated(value);
              } else {
                const isFloat =
                  fieldName === 'lga_population' ||
                  fieldName === 'percentage' ||
                  fieldName === 'target' ||
                  ((canonicalSheetKey === 'Health_Fin') && fieldName === 'value') ||
                  (usesCalendarYear && fieldName === 'value') ||
                  (canonicalSheetKey === 'HRH' && fieldName === 'density');
                value = parseNumericValue(value, isFloat);
              }
            }

            // Map section column to page field
            if (fieldName === 'section') fieldName = 'page';

            if (canonicalSheetKey === 'Health_Fin') {
              if (fieldName === 'type') fieldName = 'category';
              if (fieldName === 'page') fieldName = 'Page';
              if (fieldName === 'exp_type') fieldName = 'expenditure_type';
            }

            // Map Demography_LGA column variants
            if (canonicalSheetKey === 'Demography_LGA') {
              if (
                fieldName === 'hard_to_reach_lga' ||
                fieldName === 'hard_to_reach_lgas' ||
                fieldName === 'hard_to_reach'
              ) {
                fieldName = 'hard_to_reach_colour';
              }
            }

            // Map Health_Fac_Service_Provision fallback when indicator is placed in Page column
            if (canonicalSheetKey === 'Health_Fac_Service_Provision') {
              if (!sanitized.service_provision && (row['Page'] || row['page'] || row['Section'] || row['section'])) {
                sanitized.service_provision = String(row['Page'] || row['page'] || row['Section'] || row['section']).trim();
              }
            }

            // Map Health_Training_Institutions indicator column to institution
            if (canonicalSheetKey === 'Health_Training_Institutions') {
              if (
                !sanitized.institution &&
                (row['Indicator'] || row['indicator'] || row['Institution'] || row['institution'])
              ) {
                sanitized.institution = String(
                  row['Indicator'] || row['indicator'] || row['Institution'] || row['institution']
                ).trim();
              }
            }

            // Map LGA_Population mixed-case schema columns
            if (sheetName === 'LGA_Population') {
              if (fieldName === 'hard_to_reach_wards')
                fieldName = 'hard_To_Reach_Wards';
              if (fieldName === 'hard_to_reach') fieldName = 'hard_To_Reach';
              if (fieldName === 'health_facilities')
                fieldName = 'health_Facilities';
            }

            // Map Threat_Vulnerability_Assessment column variants
            if (
              canonicalSheetKey === 'Threat_Vulnerability_Assessment' ||
              canonicalSheetKey === 'Threat_Vulnerability_LGA'
            ) {
              const cleanField = fieldName
                .replace(/[^a-z0-9]/g, '_')
                .replace(/_+/g, '_')
                .replace(/^_|_$/g, '');
              if (
                cleanField === 'hotspots' ||
                cleanField === 'hotspots_lga' ||
                cleanField === 'hotspot_lga' ||
                cleanField === 'hotspot' ||
                cleanField === 'hotspots_or_lga' ||
                cleanField === 'lga_hotspots' ||
                cleanField === 'lgas'
              ) {
                fieldName = 'hotspots_lga';
              }
              if (
                cleanField === 'primary_threats' ||
                cleanField === 'primary_threat' ||
                cleanField === 'threats' ||
                cleanField === 'threat' ||
                cleanField === 'issues' ||
                cleanField === 'issue'
              ) {
                fieldName = 'primary_threats';
              }
              if (
                cleanField === 'threat_level' ||
                cleanField === 'risk_level' ||
                cleanField === 'risk' ||
                cleanField === 'level'
              ) {
                fieldName = 'risk';
              }
              if (
                cleanField === 'geopolitical_zone' ||
                cleanField === 'geo_zone'
              ) {
                fieldName = 'zone';
              }
              if (cleanField === 'state_name') {
                fieldName = 'state';
              }
            }

            if (fieldName === 'risk' && value !== undefined && value !== null) {
              value = String(value).trim().toUpperCase();
              if (value === 'LOW MODERATE') value = 'LOW-MODERATE';
            }

            sanitized[fieldName] = value;
          }

          if (canonicalSheetKey === 'Partners_Mapping') {
            const geopoliticalZones = new Set([
              'north central',
              'north east',
              'north west',
              'south east',
              'south south',
              'south west',
            ]);
            const zone = String(sanitized.zone ?? '').trim();
            const state = String(sanitized.state ?? '').trim();
            const normalizedZone = zone.toLowerCase();
            const normalizedState = state.toLowerCase();
            const zoneIsGeopoliticalZone =
              geopoliticalZones.has(normalizedZone) ||
              normalizedZone === 'nortth central';
            const stateIsGeopoliticalZone =
              geopoliticalZones.has(normalizedState) ||
              normalizedState === 'nortth central';

            if (
              !zoneIsGeopoliticalZone &&
              stateIsGeopoliticalZone
            ) {
              sanitized.zone = state;
              sanitized.state = zone;
            }

            if (
              String(sanitized.zone ?? '').trim().toLowerCase() ===
              'nortth central'
            ) {
              sanitized.zone = 'North Central';
            }
            if (
              String(sanitized.state ?? '').trim().toLowerCase() ===
              'nortth central'
            ) {
              sanitized.state = 'North Central';
            }
          }

          if (usesCalendarYear) {
            if (
              sanitized.calendar_year === undefined ||
              sanitized.calendar_year === null
            ) {
              sanitized.calendar_year = null;
            }
          } else if (sanitized.year === undefined || sanitized.year === null) {
            sanitized.year = defaultYear;
          }

          if (validFieldsSet) {
            for (const key of Object.keys(sanitized)) {
              if (!validFieldsSet.has(key)) {
                delete sanitized[key];
              }
            }
          }

          const yearToValidate = usesCalendarYear
            ? sanitized.calendar_year ??
            Number(sanitized.data_year ?? defaultYear)
            : sanitized.year;
          if (
            yearToValidate === null ||
            yearToValidate === undefined ||
            isNaN(yearToValidate) ||
            yearToValidate < 1900 ||
            yearToValidate > 2100
          ) {
            skippedCount++;
            continue;
          }

          const compositeKey = uniqueFields
            .map((f) =>
              String(sanitized[f] ?? '')
                .toLowerCase()
                .trim(),
            )
            .join('|');
          const existing = existingMap.get(compositeKey);

          if (!existing) {
            toCreate.push(sanitized);
          } else {
            // Compare properties safely (ignoring empty vs null mismatches)
            const isSame = Object.keys(sanitized).every((key) => {
              const sVal = sanitized[key];
              const eVal = existing[key];
              if (
                (sVal === undefined || sVal === null || sVal === '') &&
                (eVal === undefined || eVal === null || eVal === '')
              ) {
                return true;
              }
              return String(sVal ?? '').trim() === String(eVal ?? '').trim();
            });

            if (!isSame) {
              toUpdate.push({ where: { id: existing.id }, data: sanitized });
            }
          }
          successCount++;
        }

        // 3. Batch insert new entries
        if (toCreate.length > 0) {
          await prismaModel.createMany({ data: toCreate });
          console.log(`   ➡️ Bulk created ${toCreate.length} rows`);
        }

        // 4. Batch update modified entries safely in chunks of 10
        if (toUpdate.length > 0) {
          const chunkSize = 10;
          for (let i = 0; i < toUpdate.length; i += chunkSize) {
            const chunk = toUpdate.slice(i, i + chunkSize);
            await Promise.all(
              chunk.map((item) =>
                prismaModel.update({
                  where: item.where,
                  data: item.data,
                }),
              ),
            );
          }
          console.log(`   ➡️ Bulk updated ${toUpdate.length} rows`);
        }

        // Sync Threat_Vulnerability_LGA records if Threat_Vulnerability_Assessment was uploaded
        if (canonicalSheetKey === 'Threat_Vulnerability_Assessment') {
          const allProcessed = [...toCreate, ...toUpdate.map((u) => u.data)];
          for (const item of allProcessed) {
            if (item.hotspots_lga && item.state) {
              const lgas = String(item.hotspots_lga)
                .replace(/\.+$/, '')
                .split(/[,;.]|\band\s+some\s+|\band\b/i)
                .map((s) => s.trim())
                .filter(
                  (s) => s.length > 0 && !s.toLowerCase().startsWith('and'),
                )
                .map((s) => s.charAt(0).toUpperCase() + s.slice(1));

              const itemYear = item.year ?? defaultYear;
              try {
                await this.prisma.threat_Vulnerability_LGA.deleteMany({
                  where: {
                    state: {
                      equals: String(item.state).trim(),
                      mode: 'insensitive',
                    },
                    ...(itemYear ? { year: Number(itemYear) } : {}),
                  },
                });
                if (lgas.length > 0) {
                  await this.prisma.threat_Vulnerability_LGA.createMany({
                    data: lgas.map((lga) => ({
                      zone: item.zone ? String(item.zone).trim() : null,
                      state: String(item.state).trim(),
                      lga,
                      risk: item.risk
                        ? String(item.risk).trim().toUpperCase()
                        : null,
                      primary_threats: item.primary_threats
                        ? String(item.primary_threats).trim()
                        : null,
                      year: itemYear ? Number(itemYear) : null,
                    })),
                  });
                }
              } catch (lgaErr) {
                console.warn('Threat_Vulnerability_LGA sync warning:', lgaErr);
              }
            }
          }
        }

        if (skippedCount > 0) {
          issues.push(`${skippedCount} rows skipped due to invalid/missing year`);
        }

        console.log(`✅ ${sheetName}: ${successCount} rows processed`);
        sheetReports.push({
          sheetName,
          canonicalKey: canonicalSheetKey,
          status: issues.length > 0 ? 'WARNING' : 'SUCCESS',
          totalRows: sheetData.length,
          createdRows: toCreate.length,
          updatedRows: toUpdate.length,
          skippedRows: skippedCount,
          issues,
        });
      } catch (err: any) {
        console.error(`❌ Error processing ${sheetName}: ${err.message}`);
        issues.push(`Error: ${err.message}`);
        sheetReports.push({
          sheetName,
          canonicalKey: canonicalSheetKey,
          status: 'FAILED',
          totalRows: sheetData.length,
          createdRows: 0,
          updatedRows: 0,
          skippedRows: sheetData.length,
          issues,
        });
        this.progress$.next({
          message: `❌ Upload issue in ${sheetName}: ${err.message}`,
          percent,
        });
      }
    }

    this.progress$.next({
      message: `✅ Upload completed successfully`,
      percent: 100,
    });

    this.progress$.complete();

    return {
      success: true,
      message: 'Upload completed successfully',
      sheetReports,
    };
  }

  getProgressStream(): Observable<{ message: string; percent: number }> {
    return this.progress$.asObservable();
  }
}
