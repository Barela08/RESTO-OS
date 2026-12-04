#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const errors = [];
const warnings = [];

function stripJsonComments(input) {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];
    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
    } else if (ch === '/' && next === '/') {
      while (i < input.length && input[i] !== '\n') i++;
      out += '\n';
    } else if (ch === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) i++;
      i += 1;
    } else {
      out += ch;
    }
  }
  return out;
}

function readJson(relPath, allowComments = false) {
  const fullPath = path.join(root, relPath);
  if (!fs.existsSync(fullPath)) {
    errors.push(`Missing required file: ${relPath}`);
    return null;
  }
  try {
    const raw = fs.readFileSync(fullPath, 'utf8');
    return JSON.parse(allowComments ? stripJsonComments(raw) : raw);
  } catch (err) {
    errors.push(`Invalid JSON in ${relPath}: ${err.message}`);
    return null;
  }
}

function isPlaceholder(val) {
  if (!val || typeof val !== 'string') return true;
  const lower = val.trim().toLowerCase();
  return (
    !lower ||
    lower.includes('placeholder') ||
    lower.includes('your-') ||
    lower.includes('remixed-')
  );
}

// 1. Validate Node.js version compatibility with pinned engines
const pkg = readJson('package.json');
if (pkg) {
  const expectedEngine = pkg.engines?.node || '';
  if (!expectedEngine.includes('22')) {
    errors.push(`package.json engines.node must be pinned to 22.x (found: "${expectedEngine}")`);
  }
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (nodeMajor !== 22) {
    warnings.push(`Running Node.js v${process.versions.node}; CI and Vercel target Node.js 22.x`);
  }

  for (const scriptName of ['typecheck', 'build', 'lint', 'test']) {
    if (!pkg.scripts?.[scriptName]) {
      errors.push(`Missing required npm script in package.json: "${scriptName}"`);
    }
  }
  if (pkg.scripts?.build && !pkg.scripts.build.includes('tsc')) {
    errors.push(`package.json "build" script must execute TypeScript checks before bundling (found: "${pkg.scripts.build}")`);
  }
}

// 2. Validate TypeScript configs
readJson('tsconfig.json', true);
const tsconfigApp = readJson('tsconfig.app.json', true);
const tsconfigNode = readJson('tsconfig.node.json', true);
if (tsconfigApp && !Array.isArray(tsconfigApp.include)) {
  errors.push('tsconfig.app.json must define an "include" array');
}
if (tsconfigNode && (!Array.isArray(tsconfigNode.include) || !tsconfigNode.include.includes('api/**/*.ts'))) {
  errors.push('tsconfig.node.json must include "api/**/*.ts" so serverless functions are typechecked');
}

// 3. Validate Vercel deployment configuration
const vercel = readJson('vercel.json');
if (vercel) {
  if (vercel.framework !== 'vite') {
    errors.push(`vercel.json "framework" must be "vite" (found: "${vercel.framework}")`);
  }
  if (vercel.installCommand !== 'npm ci') {
    errors.push(`vercel.json "installCommand" must be "npm ci" (found: "${vercel.installCommand}")`);
  }
  if (vercel.buildCommand !== 'npm run build') {
    errors.push(`vercel.json "buildCommand" must be "npm run build" (found: "${vercel.buildCommand}")`);
  }
  if (vercel.outputDirectory !== 'dist') {
    errors.push(`vercel.json "outputDirectory" must be "dist" (found: "${vercel.outputDirectory}")`);
  }
  if (vercel.git?.deploymentEnabled?.main !== false) {
    errors.push('vercel.json must set git.deploymentEnabled.main = false so production deploys only after CI passes');
  }
}

// 4. Validate Firebase config (either env vars or firebase-applet-config.json)
const fbEnvKey = process.env.VITE_FIREBASE_API_KEY;
const fbEnvProject = process.env.VITE_FIREBASE_PROJECT_ID;
const fbEnvApp = process.env.VITE_FIREBASE_APP_ID;
const hasLiveEnv = !isPlaceholder(fbEnvKey) && !isPlaceholder(fbEnvProject) && !isPlaceholder(fbEnvApp);

const fbFile = readJson('firebase-applet-config.json');
if (!hasLiveEnv) {
  if (!fbFile) {
    errors.push('Neither VITE_FIREBASE_* env vars nor firebase-applet-config.json are configured');
  } else {
    for (const key of ['projectId', 'appId', 'apiKey', 'authDomain']) {
      if (isPlaceholder(fbFile[key])) {
        errors.push(`firebase-applet-config.json has missing or placeholder "${key}"`);
      }
    }
  }
}

// 5. Validate .env.example completeness against src/ and api/
const envExamplePath = path.join(root, '.env.example');
if (!fs.existsSync(envExamplePath)) {
  errors.push('Missing .env.example file');
} else {
  const envExample = fs.readFileSync(envExamplePath, 'utf8');
  const definedKeys = new Set(
    envExample
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#') && line.includes('='))
      .map((line) => line.split('=')[0].trim())
  );

  const requiredEnvDocs = [
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_APP_ID',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_FIRESTORE_DATABASE_ID',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_SUPABASE_URL',
    'VITE_SUPABASE_ANON_KEY',
    'FIREBASE_SERVICE_ACCOUNT_KEY',
  ];

  for (const key of requiredEnvDocs) {
    if (!definedKeys.has(key)) {
      errors.push(`.env.example is missing required variable documentation: ${key}`);
    }
  }
}

// 6. Lockfile consistency check in CI
if (process.env.CI === 'true' && !fs.existsSync(path.join(root, 'package-lock.json'))) {
  errors.push('CI requires committed package-lock.json for reproducible npm ci installs');
}

// 7. Scan frontend source for accidentally embedded server secrets
function walkFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const results = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) {
      results.push(full);
    }
  }
  return results;
}

const secretPatterns = [
  /-----BEGIN (?:RSA )?PRIVATE KEY-----/,
  /FIREBASE_SERVICE_ACCOUNT_KEY/,
];

for (const filePath of [...walkFiles(path.join(root, 'src')), ...walkFiles(path.join(root, 'public'))]) {
  const content = fs.readFileSync(filePath, 'utf8');
  for (const pattern of secretPatterns) {
    if (pattern.test(content)) {
      errors.push(`Potential server secret reference found in client file ${path.relative(root, filePath)}: ${pattern}`);
    }
  }
}

for (const w of warnings) {
  console.warn(`[validate-ci-config] WARN: ${w}`);
}

if (errors.length > 0) {
  console.error('[validate-ci-config] FAILED:');
  for (const err of errors) {
    console.error(`  - ${err}`);
  }
  process.exit(1);
}

console.log('[validate-ci-config] OK: All Node, TypeScript, Vercel, Firebase, env, and security checks passed.');
