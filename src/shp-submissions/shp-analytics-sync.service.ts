import { BadRequestException, Injectable } from '@nestjs/common';
import { PrismaService } from 'src/prisma/prisma.service';

const STATE_ZONE_MAP: Record<string, string> = {
  abia: 'South-East',
  adamawa: 'North-East',
  'akwa ibom': 'South-South',
  anambra: 'South-East',
  bauchi: 'North-East',
  bayelsa: 'South-South',
  benue: 'North-Central',
  borno: 'North-East',
  'cross river': 'South-South',
  delta: 'South-South',
  ebonyi: 'South-East',
  edo: 'South-South',
  ekiti: 'South-West',
  enugu: 'South-East',
  fct: 'North-Central',
  'federal capital territory': 'North-Central',
  gombe: 'North-East',
  imo: 'South-East',
  jigawa: 'North-West',
  kaduna: 'North-West',
  kano: 'North-West',
  katsina: 'North-West',
  kebbi: 'North-West',
  kogi: 'North-Central',
  kwara: 'North-Central',
  lagos: 'South-West',
  nasarawa: 'North-Central',
  niger: 'North-Central',
  ogun: 'South-West',
  ondo: 'South-West',
  osun: 'South-West',
  oyo: 'South-West',
  plateau: 'North-Central',
  rivers: 'South-South',
  sokoto: 'North-West',
  taraba: 'North-East',
  yobe: 'North-East',
  zamfara: 'North-West',
};

export const SHP_LGA_NAMES: Array<{ id: string; name: string }> = [
  { id: 'l01', name: 'Aba North' },
  { id: 'l02', name: 'Aba South' },
  { id: 'l03', name: 'Arochukwu' },
  { id: 'l04', name: 'Bende' },
  { id: 'l05', name: 'Ikwuano' },
  { id: 'l06', name: 'Isiala-Ngwa North' },
  { id: 'l07', name: 'Isiala-Ngwa South' },
  { id: 'l08', name: 'Isuikwuato' },
  { id: 'l09', name: 'Obingwa' },
  { id: 'l10', name: 'Ohafia' },
  { id: 'l11', name: 'Osisioma Ngwa' },
  { id: 'l12', name: 'Ugwunagbo' },
  { id: 'l13', name: 'Ukwa East' },
  { id: 'l14', name: 'Ukwa West' },
  { id: 'l15', name: 'Umuahia North' },
  { id: 'l16', name: 'Umuahia South' },
  { id: 'l17', name: 'Umu-Nneochi' },
];

const SHP_SERVICES_META: Array<{ id: string; label: string }> = [
  { id: 'anc', label: 'Facilities providing ANC services' },
  { id: 'del', label: 'Facilities providing delivery services' },
  { id: 'imm', label: 'Facilities providing immunisation services' },
  { id: 'fp', label: 'Facilities providing family planning services' },
  {
    id: 'gmp',
    label: 'Facilities providing growth monitoring and promotion services',
  },
  { id: 'atm', label: 'Facilities providing ATM services' },
  { id: 'bem', label: 'Facilities providing BEmONC services' },
  { id: 'cem', label: 'Facilities providing CEmONC services' },
  { id: 'acchi', label: 'Facilities accredited for health insurance' },
  { id: 'accbh', label: 'Facilities accredited for BHCPF' },
  { id: 'accdh', label: 'Facilities accredited on DHIS2' },
];

const SHP_CADRES_META: Array<{ id: string; name: string }> = [
  { id: 'c01', name: 'Medical Doctors' },
  { id: 'c02', name: 'Nurses/Midwives' },
  { id: 'c03', name: 'Community Health Extension Workers' },
  { id: 'c04', name: 'Junior Community Health Extension Workers' },
  { id: 'c05', name: 'Pharmacists' },
  { id: 'c06', name: 'Physiotherapists' },
  { id: 'c07', name: 'Pharmacy Technicians' },
  { id: 'c08', name: 'Lab Scientists' },
  { id: 'c09', name: 'Lab Technicians' },
  { id: 'c10', name: 'Medical Record Officers' },
  { id: 'c11', name: 'Other Health Professionals' },
];

const SHP_TRAINING_META = [
  'College(s) of Medicine',
  'School(s) of Nursing & Midwifery',
  'School(s) of Health Technology',
  'School of Pharmacy',
];

const SHP_QUOTAS_META: Array<[string, string]> = [
  ['College(s) of Medicine', 'Medicine'],
  ['College(s) of Medicine', 'Dentistry'],
  ['School(s) of Nursing & Midwifery', 'Nursing'],
  ['School(s) of Nursing & Midwifery', 'Midwifery'],
  ['School(s) of Nursing & Midwifery', 'Nursing University Graduates'],
  ['School(s) of Health Technology', 'Community Health Extension Workers'],
  [
    'School(s) of Health Technology',
    'Junior Community Health Extension Workers',
  ],
  ['School(s) of Health Technology', 'Pharm Tech'],
  ['School(s) of Health Technology', 'Dental Technician'],
  ['School(s) of Health Technology', 'Lab Tech'],
  ['School(s) of Health Technology', 'Medical Record Officers'],
  ['School(s) of Health Technology', 'Public Health'],
  ['School of Pharmacy', 'Pharmacy'],
];

export const SHP_PROGRAMMES_META = [
  'Health Governance',
  'Community Engagement',
  'Essential Package of Health',
  'HRH',
  'Health Infrastructure',
  'Supply Chain',
  'Health Information System',
  'Health Security',
  'UHC Financial Protection',
  'Unclassified Health Sector',
];

const SHP_INSURANCE_TYPES = [
  'Formal',
  'Informal',
  'TISHIP',
  'BHCPF',
  'Equity',
  'Others',
];

const SHP_SCORECARD_META: Array<{
  id: string;
  dashboardName: string;
  items: string[];
}> = [
  {
    id: 'hi',
    dashboardName: 'Health Insurance Scorecard',
    items: [
      'Existence of a State Social Health Insurance Agency',
      'Health Insurance Made Mandatory',
      'At least 67% Equity Funds Release',
      'Government Contribution for Formal Sector Released',
      'Employee Contribution for Formal Sector',
    ],
  },
  {
    id: 'nu',
    dashboardName: 'Nutrition Scorecard',
    items: [
      'Existence of State Committee on Food and Nutrition',
      'Presence of Nutrition Departments in Relevant MDAs',
      'Existence of State Council on Nutrition',
      'Existence of Local Government Committee on Food and Nutrition',
      'Availability of Multi-Sectoral Action Plan for Nutrition',
      'Approved Six Months Paid Maternity Leave',
      'Availability of Government-Owned Creche',
      'Budget Line for Nutrition in Key MDAs',
      'Release of Funds for Nutrition',
    ],
  },
  {
    id: 'ds',
    dashboardName: 'SDSS Scorecard (Sustainable Drug Supply Scheme)',
    items: [
      'State Has Established an Autonomous DMA Backed by Law',
      'Drug Management Agency is Capitalised',
      'At least 60% of the Focal Ward PHCs is Capitalised',
      'State Has a Single Supply Chain System',
      'DMA Has Pharma-grade Warehouse with Adequate Capacity',
      'State Manages Last Mile Delivery',
    ],
  },
  {
    id: 'ph',
    dashboardName:
      'PHC Systems Scorecard (Primary Health Care Leadership Challenge)',
    items: [
      'PHC Performance Review Conducted and Presented at SEC Meeting',
      'State Health Budget Informed by AOP and Linked to SSHDP',
      'Availability of Adequate and Equitably Distributed Essential Health Workers',
      'Availability of Core Set of Essential Health Commodities in Ward Focal Facilities',
      'Coverage of Essential Health Services in Ward Focal PHCs',
    ],
  },
  {
    id: 'hm',
    dashboardName: 'Health Information Scorecard (HMIS)',
    items: [
      'At least 80% of Facilities on DHIS2',
      'Quarterly Performance Review Conducted',
      'Functionality of Health Data Consultative Committee',
      'Availability of Data Centre with at least Three Computers, a Central Screen and Staff Capacity',
      'NHMIS Reporting Rate of at least 80%',
    ],
  },
  {
    id: 'hs',
    dashboardName: 'Health Security',
    items: [
      'State JEE and five-year SAPHS',
      'Annual assessment and Annual Operational Plan',
      'Functional multisectoral PHEMC',
      'NCDC-recognised public health laboratory',
      'Epidemiology Unit with dedicated funding',
      'At least 50% of outbreaks meeting 7-1-7',
      'Intra-state specimen referral and transport',
      'Functional PHEOC',
      'Functional infectious disease treatment facility',
    ],
  },
];

const SHP_COVERAGE_META: Array<{
  id: string;
  label: string;
  dashboardLabel?: string;
  unit: '%' | 'count';
  target?: number;
  src: string;
}> = [
  { id: 'ancs', label: 'ANC from skilled provider', unit: '%', target: 90, src: 'DHIS2' },
  { id: 'anc4', label: 'ANC 4 visits', dashboardLabel: '4th ANC Visit', unit: '%', target: 90, src: 'DHIS2' },
  { id: 'sba', label: 'Delivery by skilled provider', unit: '%', target: 90, src: 'DHIS2' },
  { id: 'fdel', label: 'Delivery in health facility', unit: '%', target: 85, src: 'DHIS2' },
  { id: 'p1', label: 'Penta 1', unit: '%', target: 90, src: 'DHIS2' },
  { id: 'p3', label: 'Penta 3', unit: '%', target: 80, src: 'DHIS2' },
  { id: 'mcpr', label: 'Contraceptive prevalence rate (modern)', unit: '%', target: 27, src: 'DHIS2' },
  { id: 'unmet', label: 'Unmet need for family planning', unit: '%', target: 5, src: 'Survey' },
  { id: 'ebf', label: 'Exclusive breastfeeding rate', unit: '%', target: 65, src: 'Survey' },
  { id: 'mal', label: 'Malaria prevalence', unit: '%', target: 60, src: 'DHIS2' },
  { id: 'ipt3', label: 'IPT3 coverage', unit: '%', target: 38, src: 'DHIS2' },
  { id: 'dm', label: 'New cases of diabetes mellitus', unit: 'count', src: 'DHIS2' },
  { id: 'htn', label: 'New cases of hypertension', unit: 'count', src: 'DHIS2' },
];

const SHP_OUTCOMES_META: Array<{
  id: string;
  label: string;
  dashboardLabel?: string;
  src: string;
}> = [
  { id: 'zd', label: 'Zero dose children (12 to 23 months)', dashboardLabel: 'Zero Dose', src: 'DHIS2' },
  { id: 'stunt', label: 'Children with stunting', dashboardLabel: 'Children with Stunting', src: 'Survey' },
  { id: 'waste', label: 'Children with wasting', src: 'Survey' },
  { id: 'imr', label: 'Infant mortality', src: 'Survey' },
  { id: 'u5mr', label: 'Under 5 mortality', src: 'Survey' },
];

function numOrNull(v: unknown): number | null {
  if (typeof v === 'number' && !Number.isNaN(v)) return v;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isNaN(n) ? null : n;
  }
  return null;
}

function intOrNull(v: unknown): number | null {
  const n = numOrNull(v);
  return n === null ? null : Math.round(n);
}

@Injectable()
export class ShpAnalyticsSyncService {
  constructor(private readonly prisma: PrismaService) {}

  async syncSubmissionToDashboard(params: {
    state: string;
    year: number;
    values: Record<string, any>;
    rows?: { fl?: Array<{ k: string }>; pr?: Array<{ k: string }> } | null;
    documents?: Record<string, { url?: string; name?: string }> | null;
  }) {
    const state = params.state.trim();
    const year = Number(params.year);

    if (year < 2026) {
      throw new BadRequestException(
        'Analytics sync from Official Portal applies only to 2026 and future years so prior Excel data remains intact.',
      );
    }

    const v = params.values || {};
    const zone = STATE_ZONE_MAP[state.toLowerCase()] || null;
    const tpop = intOrNull(v.tpop);
    const male = tpop !== null ? Math.round(tpop * 0.506) : null;
    const female = tpop !== null && male !== null ? tpop - male : null;
    const wcba = tpop !== null ? Math.round(tpop * 0.22) : null;
    const preg = tpop !== null ? Math.round(tpop * 0.05) : null;
    const u1 = tpop !== null ? Math.round(tpop * 0.04) : null;
    const u5 = tpop !== null ? Math.round(tpop * 0.2) : null;

    // 1. Demography rows
    const demographyRows = [
      { indicator: 'Year Created', value: intOrNull(v.yr) ?? 1991 },
      { indicator: 'Land Mass', value: intOrNull(v.land) ?? 6320 },
      { indicator: 'LGAs', value: intOrNull(v.nlga) ?? 17 },
      { indicator: 'Political Wards', value: intOrNull(v.nward) ?? 292 },
      { indicator: 'Total Population', value: tpop },
      { indicator: 'Male Population', value: male },
      { indicator: 'Female Population', value: female },
      { indicator: 'Women of Child Bearing Age', value: wcba },
      { indicator: 'Pregnant Women', value: preg },
      { indicator: 'Under 1 Population', value: u1 },
      { indicator: 'Under 5 Population', value: u5 },
    ]
      .filter((r) => r.value !== null)
      .map((r) => ({
        zone,
        state,
        year,
        page: 'Demography',
        indicator: r.indicator,
        value: r.value,
      }));

    // 2. Demography LGA + LGA facilities
    const lgaNameMap = new Map(SHP_LGA_NAMES.map((l) => [l.id, l.name]));
    const lgaRows = SHP_LGA_NAMES.map((l) => {
      const pop = numOrNull(v[`lpop_${l.id}`]);
      const htr = intOrNull(v[`lhtr_${l.id}`]);
      const wards = intOrNull(v[`lwd_${l.id}`]);
      const lfacPub = intOrNull(v[`lfac_${l.id}_pub`]) ?? 0;
      const lfacPvt = intOrNull(v[`lfac_${l.id}_pvt`]) ?? 0;
      const totFac =
        v[`lfac_${l.id}_pub`] !== undefined || v[`lfac_${l.id}_pvt`] !== undefined
          ? lfacPub + lfacPvt
          : null;
      return {
        zone,
        state,
        year,
        page: 'Demography LGA',
        lga: l.name,
        lga_population: pop,
        number_of_wards: wards,
        hard_to_reach_wards: htr,
        hard_to_reach_colour: htr !== null ? String(htr) : null,
        health_facilities: totFac,
        density:
          pop && pop > 0 && totFac !== null
            ? Math.round((totFac / pop) * 10000)
            : null,
      };
    }).filter(
      (r) =>
        r.lga_population !== null ||
        r.hard_to_reach_wards !== null ||
        r.health_facilities !== null,
    );

    // 3. Health Facilities distribution
    const facDefs: Array<{ id: string; level: string; ownership: string }> = [
      { id: 'fac_pri_pub', level: 'Primary', ownership: 'Public' },
      { id: 'fac_pri_pvt', level: 'Primary', ownership: 'Private' },
      { id: 'fac_sec_pub', level: 'Secondary', ownership: 'Public' },
      { id: 'fac_sec_pvt', level: 'Secondary', ownership: 'Private' },
      { id: 'fac_ter_pub', level: 'Tertiary', ownership: 'Public' },
      { id: 'fac_ter_pvt', level: 'Tertiary', ownership: 'Private' },
    ];
    const facilityRows = facDefs
      .map((d) => ({
        zone,
        state,
        year,
        page: 'Health Facilities',
        indicator: `${d.level} (${d.ownership})`,
        level: d.level,
        ownership: d.ownership,
        value: intOrNull(v[d.id]),
        state_population: tpop,
      }))
      .filter((r) => r.value !== null);

    const totalFacilities = facilityRows.reduce(
      (sum, r) => sum + (r.value ?? 0),
      0,
    );

    // 4. Facility Service Provision
    const serviceProvisionRows = SHP_SERVICES_META.map((s) => {
      const count = intOrNull(v[`svc_${s.id}`]);
      return {
        zone,
        state,
        year,
        page: 'Service Provision',
        service_provision: s.label,
        number: count,
        percentage:
          count !== null && totalFacilities > 0
            ? Number(((count / totalFacilities) * 100).toFixed(2))
            : null,
      };
    }).filter((r) => r.number !== null);

    // 5. HRH
    const hrhRows = SHP_CADRES_META.map((c) => {
      const count = intOrNull(v[`hrh_${c.id}`]);
      return {
        zone,
        state,
        year,
        page: 'HRH',
        indicator: c.name,
        values: count,
        density:
          count !== null && tpop && tpop > 0
            ? Number(((count / tpop) * 10000).toFixed(2))
            : null,
        target: null,
      };
    }).filter((r) => r.values !== null);

    // 6. Health Training Institutions & Admission Quota
    const trainingRows: any[] = [];
    SHP_TRAINING_META.forEach((inst, i) => {
      const pubVal = intOrNull(v[`tr_${i}_pub`]);
      const pvtVal = intOrNull(v[`tr_${i}_pvt`]);
      if (pubVal !== null) {
        trainingRows.push({
          zone,
          state,
          year,
          page: 'Training Institutions',
          institution: inst,
          ownership: 'Public',
          value: pubVal,
        });
      }
      if (pvtVal !== null) {
        trainingRows.push({
          zone,
          state,
          year,
          page: 'Training Institutions',
          institution: inst,
          ownership: 'Private',
          value: pvtVal,
        });
      }
    });

    const quotaRows = SHP_QUOTAS_META.map(([school, prog], i) => ({
      zone,
      state,
      year,
      page: 'Admission Quota',
      indicator: school,
      faculty: prog,
      value: intOrNull(v[`qt_${i}`]),
    })).filter((r) => r.value !== null);

    // 7. Health Finance
    const sbCap = numOrNull(v.fin_sbc ?? v.sb_cap);
    const sbRec = numOrNull(v.fin_sbr ?? v.sb_rec);
    const hbCap = numOrNull(v.fin_hbc ?? v.hb_cap);
    const hbRec = numOrNull(v.fin_hbr ?? v.hb_rec);
    const spCap = numOrNull(v.fin_spc ?? v.sp_cap);
    const spRec = numOrNull(v.fin_spr ?? v.sp_rec);
    const hpCap = numOrNull(v.fin_hpc ?? v.hp_cap);
    const hpRec = numOrNull(v.fin_hpr ?? v.hp_rec);

    const financeRows: any[] = [];
    const pushFin = (
      category: string,
      indicator: string,
      expenditureType: string,
      val: number | null,
      programClass?: string,
    ) => {
      if (val === null) return;
      financeRows.push({
        zone,
        state,
        year,
        page: 'Health Finance',
        category,
        indicator,
        expenditure_type: expenditureType,
        program_classification: programClass ?? null,
        value: val,
      });
    };

    pushFin('Budgeted', 'State Budget', 'Capital', sbCap);
    pushFin('Budgeted', 'State Budget', 'Overhead', sbRec);
    pushFin('Budgeted', 'Health Budget', 'Capital', hbCap);
    pushFin('Budgeted', 'Health Budget', 'Overhead', hbRec);
    pushFin('Actual', 'State Budget', 'Capital', spCap);
    pushFin('Actual', 'State Budget', 'Overhead', spRec);
    pushFin('Actual', 'Health Budget', 'Capital', hpCap);
    pushFin('Actual', 'Health Budget', 'Overhead', hpRec);

    const sbTot = (sbCap ?? 0) + (sbRec ?? 0);
    const hbTot = (hbCap ?? 0) + (hbRec ?? 0);
    if (sbTot > 0 && (hbCap !== null || hbRec !== null)) {
      pushFin(
        'Indicator',
        'Health Allocation (%)',
        'Total',
        Number(((hbTot / sbTot) * 100).toFixed(2)),
      );
    }
    SHP_PROGRAMMES_META.forEach((prog, i) => {
      pushFin('Budgeted', prog, 'Programme', numOrNull(v[`pg${i}_b`]), prog);
      pushFin('Actual', prog, 'Programme', numOrNull(v[`pg${i}_a`]), prog);
    });

    const perCapitaVal = numOrNull(v.fin_pc ?? v.perCapita);
    const lgaPerCapitaRows = SHP_LGA_NAMES.map((l) => {
      const lPop = numOrNull(v[`lpop_${l.id}`]);
      if (lPop === null || (hbTot <= 0 && perCapitaVal === null)) return null;
      const computedPerCapita =
        perCapitaVal !== null
          ? Math.round(perCapitaVal)
          : tpop && tpop > 0 && hbTot > 0
            ? Math.round((hbTot * 1_000_000_000) / tpop)
            : null;
      if (computedPerCapita === null) return null;
      return {
        zone,
        state,
        year,
        lga: l.name,
        population: lPop,
        per_capita: computedPerCapita,
        indicator: 'Health Expenditure Per Capita',
        budget:
          tpop && tpop > 0 && hbTot > 0
            ? Number(((hbTot * lPop) / tpop).toFixed(2))
            : null,
      };
    }).filter((x): x is NonNullable<typeof x> => x !== null);

    // 8. Insurance Coverage
    const insuranceRows = SHP_INSURANCE_TYPES.map((t, i) => ({
      zone,
      state,
      year,
      page: 'Health Insurance',
      indicator: 'Enrollees',
      enrollee_type: t,
      value: intOrNull(v[`ins${i}`]),
    })).filter((r) => r.value !== null);

    // 9. Scorecards
    const scorecardRows: any[] = [];
    SHP_SCORECARD_META.forEach((sc) => {
      sc.items.forEach((label, i) => {
        const raw = v[`sc_${sc.id}_${i}`];
        if (raw === 'Met' || raw === 'Not met') {
          const evKey = `ev_${sc.id}_${i}`;
          const docMeta = params.documents?.[evKey];
          const rawEv = v[evKey];
          const docUrl =
            docMeta?.url ||
            (typeof rawEv === 'string' && /^https?:\/\//i.test(rawEv)
              ? rawEv
              : null);
          const docName =
            docMeta?.name ||
            (typeof rawEv === 'string' && rawEv.trim() ? rawEv.trim() : null);
          scorecardRows.push({
            zone,
            state,
            year,
            page: 'Scorecard',
            name: sc.dashboardName,
            indicator: label,
            value: raw === 'Met' ? '1' : '0',
            round: `Round 1 (${year})`,
            documentUrl: docUrl,
            documentName: docName,
          });
        }
      });
    });

    // 10. Access & Service Utilization + Health Outcomes
    const coverageRows = SHP_COVERAGE_META.map((c) => {
      const raw = numOrNull(v[`cov_${c.id}`]);
      if (raw === null) return null;
      const val = c.unit === '%' ? Number((raw / 100).toFixed(4)) : raw;
      const target =
        c.target !== undefined ? Number((c.target / 100).toFixed(4)) : null;
      return {
        zone,
        state,
        calendar_year: year,
        data_year: String(year),
        page: 'Service Coverage',
        indicator: c.dashboardLabel || c.label,
        source: c.src,
        value: val,
        target,
      };
    }).filter((x): x is NonNullable<typeof x> => x !== null);

    const outcomeRows = SHP_OUTCOMES_META.map((o) => {
      const raw = numOrNull(v[`out_${o.id}`]);
      if (raw === null) return null;
      return {
        zone,
        state,
        calendar_year: year,
        data_year: String(year),
        page: 'Health Outcomes',
        indicator: o.dashboardLabel || o.label,
        source: o.src,
        value: raw,
        target: null,
      };
    }).filter((x): x is NonNullable<typeof x> => x !== null);

    // 11. Flagship Projects & Partners Mapping
    const flList = Array.isArray(params.rows?.fl) ? params.rows!.fl! : [];
    const flagshipRows = flList
      .map((r) => {
        const name = String(v[`fl_${r.k}_name`] ?? '').trim();
        if (!name) return null;
        const desc = String(v[`fl_${r.k}_desc`] ?? '').trim();
        const imp = String(v[`fl_${r.k}_imp`] ?? '').trim();
        const stat = String(v[`fl_${r.k}_stat`] ?? '').trim();
        const yrStarted = String(v[`fl_${r.k}_year`] ?? '').trim();
        const fullDesc = [
          desc,
          imp ? `Impact: ${imp}` : '',
          stat || yrStarted
            ? `(${[stat, yrStarted ? `Started ${yrStarted}` : ''].filter(Boolean).join(' · ')})`
            : '',
        ]
          .filter(Boolean)
          .join(' ');
        return {
          zone,
          state,
          year,
          page: 'Flagship Projects',
          project: name,
          description: fullDesc || null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const prList = Array.isArray(params.rows?.pr) ? params.rows!.pr! : [];
    const partnerRows = prList
      .map((r) => {
        const partner = String(v[`pr_${r.k}_name`] ?? '').trim();
        if (!partner) return null;
        const rawArea = String(v[`pr_${r.k}_area`] ?? '').trim();
        const otherArea = String(v[`pr_${r.k}_other`] ?? '').trim();
        const area =
          rawArea === 'Other, specify' && otherArea ? otherArea : rawArea;
        const lgas = Array.isArray(v[`pr_${r.k}_lgas`])
          ? (v[`pr_${r.k}_lgas`] as string[])
          : [];
        const coverage =
          lgas.length === SHP_LGA_NAMES.length
            ? `All ${SHP_LGA_NAMES.length} LGAs`
            : lgas.map((id) => lgaNameMap.get(id) || id).join(', ');
        return {
          zone,
          state,
          year,
          page: 'Partners Mapping',
          partner,
          intervention_area: area || null,
          coverage_area: coverage || null,
        };
      })
      .filter((x): x is NonNullable<typeof x> => x !== null);

    const stateMatch = { equals: state, mode: 'insensitive' as const };

    const ops: any[] = [
      this.prisma.demography.deleteMany({ where: { state: stateMatch, year } }),
      ...(demographyRows.length
        ? [this.prisma.demography.createMany({ data: demographyRows })]
        : []),
      this.prisma.demography_LGA.deleteMany({
        where: { state: stateMatch, year },
      }),
      ...(lgaRows.length
        ? [this.prisma.demography_LGA.createMany({ data: lgaRows })]
        : []),
      this.prisma.health_Facilities.deleteMany({
        where: { state: stateMatch, year },
      }),
      ...(facilityRows.length
        ? [this.prisma.health_Facilities.createMany({ data: facilityRows })]
        : []),
      this.prisma.health_Fac_Service_Provision.deleteMany({
        where: { state: stateMatch, year },
      }),
      ...(serviceProvisionRows.length
        ? [
            this.prisma.health_Fac_Service_Provision.createMany({
              data: serviceProvisionRows,
            }),
          ]
        : []),
      this.prisma.hRH.deleteMany({ where: { state: stateMatch, year } }),
      ...(hrhRows.length
        ? [this.prisma.hRH.createMany({ data: hrhRows })]
        : []),
      this.prisma.health_Training_Institutions.deleteMany({
        where: { state: stateMatch, year },
      }),
      ...(trainingRows.length
        ? [
            this.prisma.health_Training_Institutions.createMany({
              data: trainingRows,
            }),
          ]
        : []),
      this.prisma.admission_Quota.deleteMany({
        where: { state: stateMatch, year },
      }),
      ...(quotaRows.length
        ? [this.prisma.admission_Quota.createMany({ data: quotaRows })]
        : []),
      this.prisma.health_Fin.deleteMany({ where: { state: stateMatch, year } }),
      ...(financeRows.length
        ? [this.prisma.health_Fin.createMany({ data: financeRows })]
        : []),
      this.prisma.lGA_Per_Capita.deleteMany({
        where: { state: stateMatch, year },
      }),
      ...(lgaPerCapitaRows.length
        ? [this.prisma.lGA_Per_Capita.createMany({ data: lgaPerCapitaRows })]
        : []),
      this.prisma.insurance_Coverage.deleteMany({
        where: { state: stateMatch, year },
      }),
      ...(insuranceRows.length
        ? [this.prisma.insurance_Coverage.createMany({ data: insuranceRows })]
        : []),
      this.prisma.scorecards.deleteMany({ where: { state: stateMatch, year } }),
      ...(scorecardRows.length
        ? [this.prisma.scorecards.createMany({ data: scorecardRows })]
        : []),
      this.prisma.access_Service_Utilization.deleteMany({
        where: { state: stateMatch, calendar_year: year },
      }),
      ...(coverageRows.length
        ? [
            this.prisma.access_Service_Utilization.createMany({
              data: coverageRows,
            }),
          ]
        : []),
      this.prisma.health_Outcomes.deleteMany({
        where: { state: stateMatch, calendar_year: year },
      }),
      ...(outcomeRows.length
        ? [this.prisma.health_Outcomes.createMany({ data: outcomeRows })]
        : []),
      this.prisma.flagship_Project.deleteMany({
        where: { state: stateMatch, year },
      }),
      ...(flagshipRows.length
        ? [this.prisma.flagship_Project.createMany({ data: flagshipRows })]
        : []),
      this.prisma.partners_Mapping.deleteMany({
        where: { state: stateMatch, year },
      }),
      ...(partnerRows.length
        ? [this.prisma.partners_Mapping.createMany({ data: partnerRows })]
        : []),
    ];

    await this.prisma.$transaction(ops);

    return {
      state,
      year,
      syncedCounts: {
        demography: demographyRows.length,
        lga: lgaRows.length,
        facilities: facilityRows.length,
        services: serviceProvisionRows.length,
        hrh: hrhRows.length,
        training: trainingRows.length,
        quotas: quotaRows.length,
        finance: financeRows.length,
        lgaPerCapita: lgaPerCapitaRows.length,
        insurance: insuranceRows.length,
        scorecards: scorecardRows.length,
        coverage: coverageRows.length,
        outcomes: outcomeRows.length,
        flagship: flagshipRows.length,
        partners: partnerRows.length,
      },
    };
  }
}
