import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcrypt';

const prisma = new PrismaClient();

const STARTER_ACCOUNTS = [
  {
    email: 'dhprs@abia.example',
    username: 'Abia DHPRS',
    role: 'dhprs',
    state: 'Abia',
    organization: 'Abia State Ministry of Health',
    assignedSections: [],
  },
  {
    email: 'officer@sphcb.example',
    username: 'Abia MDA Officer',
    role: 'mda',
    state: 'Abia',
    organization: 'State Primary Health Care Board (SPHCB)',
    assignedSections: ['cap'],
  },
  {
    email: 'commissioner@abia.example',
    username: 'Hon. Commissioner for Health',
    role: 'hch',
    state: 'Abia',
    organization: 'Abia State Ministry of Health',
    assignedSections: [],
  },
  {
    email: 'health@ngf.example',
    username: 'NGF Health Team',
    role: 'ngf',
    state: 'All',
    organization: 'NGF Secretariat',
    assignedSections: [],
  },
  {
    email: 'hadmin@ngf.example',
    username: 'NGF Health Admin',
    role: 'h-admin',
    state: 'All',
    organization: 'NGF Health Desk',
    assignedSections: [],
  },
  {
    email: 'sadmin@ngf.example',
    username: 'NGF Super Admin',
    role: 's-admin',
    state: 'All',
    organization: 'NGF Secretariat IT & Admin',
    assignedSections: [],
  },
];

async function main() {
  const defaultPassword = process.env.SHP_SEED_PASSWORD || 'demo1234';
  const hashedPassword = await bcrypt.hash(defaultPassword, 10);

  for (const account of STARTER_ACCOUNTS) {
    await prisma.user.upsert({
      where: { email: account.email },
      update: {
        username: account.username,
        role: account.role,
        state: account.state,
        organization: account.organization,
        assignedSections: account.assignedSections,
        isActive: true,
      },
      create: {
        email: account.email,
        username: account.username,
        password: hashedPassword,
        role: account.role,
        state: account.state,
        organization: account.organization,
        assignedSections: account.assignedSections,
        isActive: true,
      },
    });
    console.log(`Seeded ${account.role}: ${account.email}`);
  }
}

main()
  .catch((err) => {
    console.error('Failed to seed official users:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
