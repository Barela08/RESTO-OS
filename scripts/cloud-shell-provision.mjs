#!/usr/bin/env node
// ==============================================================================
// RESTO OS - Keyless Firebase Admin SDK Provisioning Script (Google Cloud Shell)
// ==============================================================================
// Target Project  : resto-os-99a43
// Firestore DB    : ai-studio-restoos-252c6a24-de0f-4718-9c4e-97d3f9e95e00
// Region          : asia-southeast1
//
// Security guarantees:
// - Uses Application Default Credentials (ADC) only; rejects SA JSON key files.
// - Never hardcodes passwords or writes plaintext passwords to Firestore/files.
// - Idempotent: re-running reconciles claims & missing docs without duplicates
//   and without resetting passwords of already-existing accounts.
// - Never modifies firestore.rules or creates a new Firebase project.
// ==============================================================================

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const TARGET_PROJECT_ID = process.env.RESTO_FIREBASE_PROJECT_ID || 'resto-os-99a43';
const TARGET_DATABASE_ID =
  process.env.RESTO_FIRESTORE_DATABASE_ID ||
  'ai-studio-restoos-252c6a24-de0f-4718-9c4e-97d3f9e95e00';
const TARGET_REGION = process.env.RESTO_FIRESTORE_REGION || 'asia-southeast1';
const RESTAURANT_ID = process.env.RESTO_RESTAURANT_ID || 'rest-001-main';
const ROLE_EMAIL_DOMAIN = (process.env.ROLE_EMAIL_DOMAIN || 'thegrandbistro.in').trim().toLowerCase();
const MASTER_ADMIN_EMAIL = (process.env.MASTER_ADMIN_EMAIL || 'hackifypro@gmail.com').trim().toLowerCase();

if (process.env.GOOGLE_APPLICATION_CREDENTIALS) {
  console.error(
    'ERROR: GOOGLE_APPLICATION_CREDENTIALS is set. Unset it and authenticate via keyless ADC (gcloud auth application-default login).'
  );
  process.exit(1);
}

// Resolve firebase-admin via Node package exports from isolated temp dir (set by cloud-shell-provision.sh)
const depsDir = process.env.RESTO_FIREBASE_ADMIN_DEPS_DIR;
const requireFromDeps =
  depsDir && fs.existsSync(path.join(depsDir, 'package.json'))
    ? createRequire(path.join(depsDir, 'package.json'))
    : createRequire(import.meta.url);

const { initializeApp, applicationDefault, getApps, getApp } = requireFromDeps('firebase-admin/app');
const { getAuth } = requireFromDeps('firebase-admin/auth');
const { getFirestore, FieldValue } = requireFromDeps('firebase-admin/firestore');

const ROLE_PERMISSIONS = {
  master_admin: [
    '*',
    'platform:manage',
    'restaurants:manage',
    'tenants:manage',
    'staff:manage',
    'system:configure',
    'subscriptions:manage',
    'audit:read',
  ],
  owner: ['restaurant:*', 'staff:*', 'menu:*', 'tables:*', 'orders:*', 'billing:*', 'audit:read'],
  waiter: ['orders:read', 'orders:update', 'waiter_calls:*', 'tables:read', 'tables:update'],
  kitchen: ['orders:read', 'kitchen_tickets:*'],
  counter: ['orders:read', 'orders:update', 'billing:*', 'tables:read', 'tables:update'],
  customer: ['menu:read', 'orders:create', 'orders:read_own', 'waiter_calls:create'],
};

const ACCOUNT_SPECS = [
  {
    key: 'master_admin',
    role: 'master_admin',
    email: MASTER_ADMIN_EMAIL,
    username: 'master_admin',
    displayName: 'Master Administrator',
    employeeId: 'EMP-MADMIN-001',
    staffId: null,
    designation: 'Platform Master Administrator',
    phone: '',
    promptPasswordIfNew: true,
    mustChangePassword: false,
  },
  {
    key: 'owner',
    role: 'owner',
    email: `owner@${ROLE_EMAIL_DOMAIN}`,
    username: 'owner',
    displayName: 'Vikramaditya Singhania',
    employeeId: 'EMP-OWN-001',
    staffId: 'st-own-01',
    designation: 'Restaurant Proprietor',
    shiftPreference: 'morning',
    phone: '+91 98000 00001',
    promptPasswordIfNew: false,
    mustChangePassword: true,
  },
  {
    key: 'waiter',
    role: 'waiter',
    email: `waiter@${ROLE_EMAIL_DOMAIN}`,
    username: 'waiter',
    displayName: 'Rahul Deshmukh',
    employeeId: 'EMP-WTR-004',
    staffId: 'st-wtr-01',
    designation: 'Senior Floor Captain',
    shiftPreference: 'evening',
    phone: '+91 98000 00004',
    promptPasswordIfNew: false,
    mustChangePassword: true,
  },
  {
    key: 'kitchen',
    role: 'kitchen',
    email: `kitchen@${ROLE_EMAIL_DOMAIN}`,
    username: 'kitchen',
    displayName: 'Chef Sanjeev Kumar',
    employeeId: 'EMP-KIT-005',
    staffId: 'st-kit-01',
    designation: 'Executive Head Chef',
    shiftPreference: 'evening',
    assignedStations: ['sta-curry', 'sta-tandoor', 'sta-beverage', 'sta-dessert'],
    phone: '+91 98000 00005',
    promptPasswordIfNew: false,
    mustChangePassword: true,
  },
  {
    key: 'counter',
    role: 'counter',
    email: `counter@${ROLE_EMAIL_DOMAIN}`,
    username: 'counter',
    displayName: 'Amit Verma',
    employeeId: 'EMP-CTR-003',
    staffId: 'st-ctr-01',
    designation: 'Cashier & Counter Manager',
    shiftPreference: 'morning',
    phone: '+91 98000 00003',
    promptPasswordIfNew: false,
    mustChangePassword: true,
  },
  {
    key: 'customer',
    role: 'customer',
    email: `customer@${ROLE_EMAIL_DOMAIN}`,
    username: 'customer',
    displayName: 'Diner Guest Account',
    employeeId: null,
    staffId: null,
    designation: null,
    phone: '+91 98000 00009',
    promptPasswordIfNew: false,
    mustChangePassword: true,
  },
];

function generateSecurePassword(length = 18) {
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@#$%^&*()-_=+';
  const all = upper + lower + digits + symbols;

  const pick = (charset) => charset[crypto.randomInt(0, charset.length)];
  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < length) {
    chars.push(pick(all));
  }
  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join('');
}

function promptHidden(question) {
  return new Promise((resolve) => {
    if (!process.stdin.isTTY) {
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      rl.question(question, (ans) => {
        rl.close();
        resolve(ans.trim());
      });
      return;
    }

    process.stdout.write(question);
    const stdin = process.stdin;
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    const onData = (ch) => {
      if (ch === '\r' || ch === '\n' || ch === '\u0004') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(value.trim());
      } else if (ch === '\u0003') {
        stdin.setRawMode(false);
        process.stdout.write('\nAborted.\n');
        process.exit(1);
      } else if (ch === '\u007f' || ch === '\b') {
        if (value.length > 0) {
          value = value.slice(0, -1);
          process.stdout.write('\b \b');
        }
      } else {
        value += ch;
        process.stdout.write('*');
      }
    };
    stdin.on('data', onData);
  });
}

function readTemplateJson(filename) {
  const fullPath = path.join(REPO_ROOT, 'firestore-import-template', filename);
  if (!fs.existsSync(fullPath)) return [];
  return JSON.parse(fs.readFileSync(fullPath, 'utf8'));
}

async function seedCollectionIfMissing(db, collectionName, records, idFieldName) {
  let created = 0;
  let skipped = 0;

  for (const raw of records) {
    const { _id, _comment, ...rest } = raw;
    const docId = String(_id || rest[idFieldName] || '');
    if (!docId) continue;

    const docRef = db.collection(collectionName).doc(docId);
    const snap = await docRef.get();
    if (snap.exists) {
      skipped++;
      continue;
    }

    const payload = {
      ...rest,
      ...(idFieldName ? { [idFieldName]: docId } : {}),
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    await docRef.set(payload);
    created++;
  }

  return { collectionName, created, skipped };
}

async function main() {
  // Initialize Firebase Admin SDK once via keyless Application Default Credentials
  const app = getApps().length
    ? getApp()
    : initializeApp({
        credential: applicationDefault(),
        projectId: TARGET_PROJECT_ID,
      });

  const auth = getAuth(app);
  const db = getFirestore(app, TARGET_DATABASE_ID);

  // Pre-flight live API check
  console.log(`Verifying Admin SDK access to project '${TARGET_PROJECT_ID}' and DB '${TARGET_DATABASE_ID}'...`);
  try {
    await auth.listUsers(1);
    await db.collection('restaurants').limit(1).get();
  } catch (err) {
    console.error('PRE-FLIGHT FAILED: Admin SDK could not access Auth or Firestore.');
    console.error(err?.message || err);
    process.exit(1);
  }
  console.log('Pre-flight Auth + Firestore Admin SDK access verified.\n');

  const provisionedAccounts = [];
  let ownerUid = null;

  // 1. Reconcile all 6 Firebase Authentication users, custom claims, and Firestore user/staff/customer docs
  for (const spec of ACCOUNT_SPECS) {
    let userRecord = null;
    let action = 'RECONCILED_EXISTING';
    let generatedPassword = null;

    try {
      userRecord = await auth.getUserByEmail(spec.email);
    } catch (err) {
      if (err?.code !== 'auth/user-not-found') {
        throw err;
      }
    }

    if (!userRecord) {
      let initialPassword = null;
      if (spec.promptPasswordIfNew) {
        initialPassword = (process.env.MASTER_ADMIN_PASSWORD || '').trim();
        if (!initialPassword) {
          initialPassword = await promptHidden(
            `Enter initial password for new Master Admin (${spec.email}) [min 8 chars]: `
          );
        }
        if (initialPassword.length < 8) {
          throw new Error('Master Admin password must be at least 8 characters.');
        }
      } else {
        initialPassword = generateSecurePassword(18);
        generatedPassword = initialPassword;
      }

      userRecord = await auth.createUser({
        email: spec.email,
        password: initialPassword,
        displayName: spec.displayName,
        disabled: false,
        emailVerified: false, // Preserve actual email verification state
      });
      action = 'CREATED_NEW';
    } else if (userRecord.disabled) {
      await auth.updateUser(userRecord.uid, { disabled: false });
    }

    const uid = userRecord.uid;
    if (spec.role === 'owner') {
      ownerUid = uid;
    }

    // Assign authoritative custom claims (strictly ONLY master_admin gets master_admin role)
    const permissions = ROLE_PERMISSIONS[spec.role];
    const claims = {
      role: spec.role,
      restaurantId: RESTAURANT_ID,
      status: 'active',
      permissions,
    };
    await auth.setCustomUserClaims(uid, claims);

    // Upsert users/{uid} without overwriting createdAt and NEVER storing passwords
    const userRef = db.collection('users').doc(uid);
    const existingUserSnap = await userRef.get();
    const userDocPayload = {
      uid,
      userId: uid,
      restaurantId: RESTAURANT_ID,
      email: spec.email,
      username: spec.username,
      fullName: spec.displayName,
      displayName: spec.displayName,
      role: spec.role,
      status: 'active',
      isActive: true,
      permissions,
      ...(spec.phone ? { phone: spec.phone } : {}),
      ...(spec.employeeId ? { employeeId: spec.employeeId } : {}),
      ...(action === 'CREATED_NEW' ? { mustChangePassword: spec.mustChangePassword } : {}),
      updatedAt: FieldValue.serverTimestamp(),
      ...(existingUserSnap.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
    };
    await userRef.set(userDocPayload, { merge: true });

    // Upsert linked staff/{staffId} doc for restaurant staff roles
    let linkedDocPath = `users/${uid}`;
    if (spec.staffId) {
      const staffRef = db.collection('staff').doc(spec.staffId);
      const existingStaffSnap = await staffRef.get();
      await staffRef.set(
        {
          staffId: spec.staffId,
          restaurantId: RESTAURANT_ID,
          userId: uid,
          name: spec.displayName,
          role: spec.role,
          employeeCode: spec.employeeId,
          designation: spec.designation,
          shiftPreference: spec.shiftPreference || 'morning',
          ...(spec.assignedStations ? { assignedStations: spec.assignedStations } : {}),
          isOnDuty: true,
          updatedAt: FieldValue.serverTimestamp(),
          ...(existingStaffSnap.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
        },
        { merge: true }
      );
      linkedDocPath += `, staff/${spec.staffId}`;
    } else if (spec.role === 'customer') {
      const custRef = db.collection('customers').doc(uid);
      const existingCustSnap = await custRef.get();
      if (!existingCustSnap.exists) {
        await custRef.set({
          customerId: uid,
          restaurantId: RESTAURANT_ID,
          phone: spec.phone || '+91 98000 00009',
          fullName: spec.displayName,
          email: spec.email,
          totalVisits: 0,
          totalSpend: 0,
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });
      }
      linkedDocPath += `, customers/${uid}`;
    }

    provisionedAccounts.push({
      role: spec.role,
      email: spec.email,
      username: spec.username,
      uid,
      action,
      generatedPassword,
      linkedDocPath,
    });
  }

  // 2. Idempotent Firestore baseline records (no fake orders, revenue, or ratings)
  const seedResults = [];

  // Restaurant profile with ownerUserId binding
  const restaurantsTemplate = readTemplateJson('restaurants.json');
  const baseRestaurant = restaurantsTemplate[0] || {
    _id: RESTAURANT_ID,
    name: 'The Grand Bistro & Craft Kitchen',
    tagline: 'Artisanal Flavors, Smart Dining Experience',
    address: '108 Platinum Tower, Ring Road, Indiranagar',
    city: 'Bengaluru',
    state: 'Karnataka',
    postalCode: '560038',
    country: 'India',
    phone: '+91 98765 43210',
    email: `contact@${ROLE_EMAIL_DOMAIN}`,
    currency: 'INR',
    currencySymbol: '₹',
    timezone: 'Asia/Kolkata',
    isActive: true,
  };
  const { _id: _restId, ...restFields } = baseRestaurant;
  const restRef = db.collection('restaurants').doc(RESTAURANT_ID);
  const restSnap = await restRef.get();
  await restRef.set(
    {
      ...restFields,
      restaurantId: RESTAURANT_ID,
      ownerUserId: ownerUid,
      paymentSettings: restSnap.data()?.paymentSettings || {
        upiEnabled: true,
        cashEnabled: true,
        cardEnabled: true,
        upiMerchantName: restFields.name || 'RESTO OS',
      },
      updatedAt: FieldValue.serverTimestamp(),
      ...(restSnap.exists ? {} : { createdAt: FieldValue.serverTimestamp() }),
    },
    { merge: true }
  );
  seedResults.push({
    collectionName: 'restaurants',
    created: restSnap.exists ? 0 : 1,
    skipped: restSnap.exists ? 1 : 0,
  });

  // Seed missing baseline collections from firestore-import-template
  seedResults.push(
    await seedCollectionIfMissing(db, 'staffRoles', readTemplateJson('staffRoles.json'), 'roleId')
  );
  seedResults.push(
    await seedCollectionIfMissing(
      db,
      'rolePermissions',
      readTemplateJson('rolePermissions.json'),
      'permissionId'
    )
  );
  seedResults.push(
    await seedCollectionIfMissing(
      db,
      'kitchenStations',
      readTemplateJson('kitchenStations.json'),
      'stationId'
    )
  );
  seedResults.push(
    await seedCollectionIfMissing(
      db,
      'menuCategories',
      readTemplateJson('menuCategories.json'),
      'categoryId'
    )
  );
  seedResults.push(
    await seedCollectionIfMissing(db, 'menuItems', readTemplateJson('menuItems.json'), 'itemId')
  );
  seedResults.push(
    await seedCollectionIfMissing(db, 'menuAddons', readTemplateJson('menuAddons.json'), 'addonId')
  );

  const tablesTemplate = readTemplateJson('restaurantTables.json');
  seedResults.push(await seedCollectionIfMissing(db, 'restaurantTables', tablesTemplate, 'tableId'));

  // Deterministic permanent QR tokens for tables missing a token
  let qrCreated = 0;
  let qrSkipped = 0;
  for (const tbl of tablesTemplate) {
    const tableId = tbl._id;
    const tokenId = `qr-${tableId}`;
    const qrRef = db.collection('qrTokens').doc(tokenId);
    const qrSnap = await qrRef.get();
    if (qrSnap.exists) {
      qrSkipped++;
      continue;
    }
    const rawSecret = `${RESTAURANT_ID}:${tableId}:${crypto.randomBytes(24).toString('hex')}`;
    const tokenHash = crypto.createHash('sha256').update(rawSecret).digest('hex');
    await qrRef.set({
      tokenId,
      restaurantId: RESTAURANT_ID,
      tableId,
      tableNumber: tbl.tableNumber,
      tokenHash,
      isPermanent: true,
      isRevoked: false,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    });
    qrCreated++;
  }
  seedResults.push({ collectionName: 'qrTokens', created: qrCreated, skipped: qrSkipped });

  // 3. Post-provisioning validation of every account, claim, and Firestore profile
  console.log('Validating all 6 accounts, custom claims, and Firestore documents...');
  let masterAdminCount = 0;
  const validations = [];

  for (const acc of provisionedAccounts) {
    const liveAuth = await auth.getUser(acc.uid);
    const liveDocSnap = await db.collection('users').doc(acc.uid).get();
    const liveDoc = liveDocSnap.data() || {};
    const claims = liveAuth.customClaims || {};

    if (claims.role === 'master_admin' || liveDoc.role === 'master_admin') {
      masterAdminCount++;
    }

    const hasNoPlaintextPassword =
      !('password' in liveDoc) && !('passwordHash' in liveDoc) && !('password_hash' in liveDoc);

    const passed =
      !liveAuth.disabled &&
      claims.role === acc.role &&
      claims.restaurantId === RESTAURANT_ID &&
      liveDocSnap.exists &&
      liveDoc.role === acc.role &&
      liveDoc.isActive === true &&
      liveDoc.restaurantId === RESTAURANT_ID &&
      hasNoPlaintextPassword;

    validations.push({
      ...acc,
      claimsRole: claims.role || 'MISSING',
      firestoreRole: liveDoc.role || 'MISSING',
      emailVerified: liveAuth.emailVerified,
      passed,
    });
  }

  const allPassed = validations.every((v) => v.passed) && masterAdminCount === 1;

  // 4. Print Secure Provisioning Report
  console.log('\n========================================================================');
  console.log(' RESTO OS - SECURE PROVISIONING REPORT');
  console.log('========================================================================');
  console.log(` Project ID      : ${TARGET_PROJECT_ID}`);
  console.log(` Firestore DB    : ${TARGET_DATABASE_ID} (${TARGET_REGION})`);
  console.log(` Restaurant ID   : ${RESTAURANT_ID}`);
  console.log(` Master Admins   : ${masterAdminCount} (expected: 1)`);
  console.log(` Overall Status  : ${allPassed ? 'PASSED' : 'FAILED - CHECK DETAILS BELOW'}`);
  console.log('------------------------------------------------------------------------');
  console.log(' ACCOUNTS & VALIDATION:');
  for (const v of validations) {
    console.log(
      `  [${v.passed ? 'PASS' : 'FAIL'}] ${v.role.padEnd(12)} | ${v.email.padEnd(28)} | uid=${v.uid} | ${v.action} | docs=${v.linkedDocPath}`
    );
  }
  console.log('------------------------------------------------------------------------');
  console.log(' BASELINE FIRESTORE COLLECTIONS (IDEMPOTENT):');
  for (const s of seedResults) {
    console.log(`  - ${s.collectionName.padEnd(18)} created=${s.created}, existing_preserved=${s.skipped}`);
  }

  const newlyGenerated = validations.filter((v) => v.generatedPassword);
  if (newlyGenerated.length > 0) {
    console.log('------------------------------------------------------------------------');
    console.log(' ONE-TIME INITIAL PASSWORDS (DISPLAYED ONCE IN THIS TERMINAL ONLY):');
    console.log(' Store these in a password manager immediately and clear terminal scrollback.');
    console.log(' Passwords are NOT stored in Firestore, GitHub, or any log file.');
    for (const v of newlyGenerated) {
      console.log(`  - ${v.role.padEnd(12)} | ${v.email.padEnd(28)} | ${v.generatedPassword}`);
    }
  } else {
    console.log('------------------------------------------------------------------------');
    console.log(' No new generated passwords were created (existing users preserved).');
  }
  console.log('========================================================================\n');

  if (!allPassed) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('\nPROVISIONING ERROR:', err?.message || err);
  process.exit(1);
});
