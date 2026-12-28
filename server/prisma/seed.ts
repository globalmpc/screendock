import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'crypto';

const prisma = new PrismaClient();

async function main() {
  console.log('--- ScreenDock Seed ---\n');

  // Everything below can be set from env; nothing company-specific is built in
  const workspaceName = process.env.SEED_WORKSPACE_NAME?.trim() || 'My Workspace';
  const workspaceSlug =
    workspaceName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'workspace';
  // With COMPANY_EMAIL_DOMAINS set, password sign-in only accepts those
  // domains, so default the admin to the first of them
  const firstDomain = (process.env.COMPANY_EMAIL_DOMAINS ?? '')
    .split(',')
    .map((d) => d.trim().toLowerCase())
    .find(Boolean);
  const adminEmail =
    process.env.SEED_ADMIN_EMAIL?.trim() || `admin@${firstDomain || 'example.com'}`;
  // No built-in default password: use SEED_ADMIN_PASSWORD or a random one
  const plainPassword = process.env.SEED_ADMIN_PASSWORD || randomBytes(12).toString('base64url');

  // Re-running the seed never changes an existing admin's password
  const existing = await prisma.user.findUnique({ where: { email: adminEmail } });
  if (existing) {
    console.log(`  Admin ${adminEmail} already exists; nothing changed.`);
    return;
  }

  // Create default workspace
  const workspace = await prisma.workspace.upsert({
    where: { slug: workspaceSlug },
    update: {},
    create: {
      name: workspaceName,
      slug: workspaceSlug,
    },
  });
  console.log(`  Workspace: ${workspace.name} (${workspace.id})`);

  // Create super admin
  const password = await bcrypt.hash(plainPassword, 12);

  const admin = await prisma.user.upsert({
    where: { email: adminEmail },
    update: {},
    create: {
      name: 'Admin',
      email: adminEmail,
      password,
      // A generated password was printed to the console: replace it on first sign-in
      mustChangePassword: !process.env.SEED_ADMIN_PASSWORD,
      role: 'ADMIN',
      workspaceId: workspace.id,
    },
  });
  console.log(`  Super Admin: ${admin.name} (${admin.email})`);

  console.log('\n========================================');
  console.log('  Seed completed!');
  console.log('========================================');
  console.log(`  Email:    ${adminEmail}`);
  if (process.env.SEED_ADMIN_PASSWORD) {
    console.log('  Password: (from SEED_ADMIN_PASSWORD)');
  } else {
    console.log(`  Password: ${plainPassword}  (generated, shown only once)`);
  }
  console.log('  ** CHANGE THIS PASSWORD AFTER FIRST LOGIN **');
  console.log('========================================\n');
}

main()
  .catch((e) => {
    console.error('Seed failed:', e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
