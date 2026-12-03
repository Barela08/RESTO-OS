#!/usr/bin/env bash
# ==============================================================================
# RESTO OS - Keyless Google Cloud Shell Firebase Admin SDK Provisioning Runner
# ==============================================================================
# Runs ONLY under your own authorized Google identity in Google Cloud Shell
# (e.g., nbgamer126-org) using Application Default Credentials (ADC).
# - NEVER creates or uses service-account JSON keys.
# - NEVER uses the shared AI Studio preview service account.
# - NEVER modifies firestore.rules or creates another Firebase project.
# - Checks IAM permissions first and asks for explicit confirmation before writing.
# ==============================================================================

set -euo pipefail

PROJECT_ID="resto-os-99a43"
DATABASE_ID="ai-studio-restoos-252c6a24-de0f-4718-9c4e-97d3f9e95e00"
REGION="asia-southeast1"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
NODE_SCRIPT="${SCRIPT_DIR}/cloud-shell-provision.mjs"

echo "========================================================================"
echo " RESTO OS - Keyless Firebase Admin SDK Provisioning (Google Cloud Shell)"
echo "========================================================================"
echo " Target Project : ${PROJECT_ID}"
echo " Firestore DB   : ${DATABASE_ID}"
echo " Region         : ${REGION}"
echo "========================================================================"
echo ""

# 0. Guard: Never allow service-account key files
if [[ -n "${GOOGLE_APPLICATION_CREDENTIALS:-}" ]]; then
  echo "ERROR: GOOGLE_APPLICATION_CREDENTIALS is set (${GOOGLE_APPLICATION_CREDENTIALS})."
  echo "This script requires keyless Application Default Credentials (ADC)."
  echo "Unset GOOGLE_APPLICATION_CREDENTIALS and rerun:"
  echo "  unset GOOGLE_APPLICATION_CREDENTIALS"
  exit 1
fi

if ! command -v gcloud >/dev/null 2>&1; then
  echo "ERROR: gcloud CLI not found. Please run this script inside Google Cloud Shell."
  exit 1
fi

if ! command -v node >/dev/null 2>&1; then
  echo "ERROR: Node.js not found. Please install Node.js 18+ or use Google Cloud Shell."
  exit 1
fi

# 1. Verify active Google Cloud identity (reject AI Studio preview sandbox SA)
ACTIVE_ACCOUNT="$(gcloud auth list --filter=status:ACTIVE --format='value(account)' | head -n 1 || true)"
if [[ -z "${ACTIVE_ACCOUNT}" ]]; then
  echo "ERROR: No active gcloud account found. Run 'gcloud auth login' first."
  exit 1
fi

if [[ "${ACTIVE_ACCOUNT}" == ais-sandbox@* ]]; then
  echo "ERROR: Refusing to run as shared AI Studio preview service account (${ACTIVE_ACCOUNT})."
  echo "Run this script in Google Cloud Shell using your own authorized Google account."
  exit 1
fi

echo "[1/5] Active Google Cloud Identity : ${ACTIVE_ACCOUNT}"

# Verify target project exists and is accessible (NEVER create a new project)
PROJECT_CHECK="$(gcloud projects describe "${PROJECT_ID}" --format='value(projectId,projectNumber,lifecycleState)' 2>&1 || true)"
if [[ "${PROJECT_CHECK}" != "${PROJECT_ID}"* ]]; then
  echo "ERROR: Cannot access existing Firebase project '${PROJECT_ID}' as ${ACTIVE_ACCOUNT}."
  echo "Details: ${PROJECT_CHECK}"
  exit 1
fi

gcloud config set project "${PROJECT_ID}" >/dev/null
echo "[1/5] Verified Existing Project    : ${PROJECT_CHECK}"

# 2. Ensure keyless Application Default Credentials (ADC) are configured for this project
echo ""
echo "[2/5] Checking keyless Application Default Credentials (ADC)..."
if ! gcloud auth application-default print-access-token >/dev/null 2>&1; then
  echo "ADC credentials not initialized yet. Launching keyless browser consent flow..."
  gcloud auth application-default login --no-launch-browser
fi
gcloud auth application-default set-quota-project "${PROJECT_ID}" >/dev/null 2>&1 || true
echo "[2/5] Keyless ADC ready (quota project: ${PROJECT_ID})."

# 3. Inspect minimum required IAM permissions BEFORE making any changes
echo ""
echo "[3/5] Inspecting IAM permissions on project '${PROJECT_ID}'..."
echo ""
echo "Minimum Required IAM Permissions & Least-Privilege Roles:"
echo "  - Firebase Auth user management & custom claims -> roles/firebaseauth.admin"
echo "      * firebaseauth.users.get"
echo "      * firebaseauth.users.create"
echo "      * firebaseauth.users.update"
echo "  - Firestore document reads, creates & updates   -> roles/datastore.user"
echo "      * datastore.entities.get"
echo "      * datastore.entities.create"
echo "      * datastore.entities.update"
echo "  - Quota/API usage on target project             -> roles/serviceusage.serviceUsageConsumer"
echo "      * serviceusage.services.use"
echo ""

ADC_TOKEN="$(gcloud auth application-default print-access-token)"
PERM_RESPONSE="$(curl -sS -X POST \
  -H "Authorization: Bearer ${ADC_TOKEN}" \
  -H "x-goog-user-project: ${PROJECT_ID}" \
  -H "Content-Type: application/json" \
  -d '{
    "permissions": [
      "firebaseauth.users.get",
      "firebaseauth.users.create",
      "firebaseauth.users.update",
      "datastore.entities.get",
      "datastore.entities.create",
      "datastore.entities.update",
      "serviceusage.services.use"
    ]
  }' \
  "https://cloudresourcemanager.googleapis.com/v1/projects/${PROJECT_ID}:testIamPermissions")"

MISSING_PERMS="$(node -e '
  const required = [
    "firebaseauth.users.get",
    "firebaseauth.users.create",
    "firebaseauth.users.update",
    "datastore.entities.get",
    "datastore.entities.create",
    "datastore.entities.update",
    "serviceusage.services.use"
  ];
  const resp = JSON.parse(process.argv[1] || "{}");
  if (resp.error) {
    console.error("IAM_API_ERROR:" + (resp.error.message || JSON.stringify(resp.error)));
    process.exit(2);
  }
  const granted = new Set(resp.permissions || []);
  const missing = required.filter(p => !granted.has(p));
  if (missing.length > 0) {
    console.log(missing.join("\n"));
  }
' "${PERM_RESPONSE}")" || {
  echo "ERROR: Failed to verify IAM permissions via Cloud Resource Manager."
  echo "Ensure Cloud Resource Manager API is enabled and your account has permission to inspect '${PROJECT_ID}'."
  exit 1
}

if [[ -n "${MISSING_PERMS}" ]]; then
  echo "STOPPED: Your account (${ACTIVE_ACCOUNT}) is missing required IAM permissions on '${PROJECT_ID}':"
  while IFS= read -r perm; do
    [[ -n "${perm}" ]] && echo "  [MISSING] ${perm}"
  done <<< "${MISSING_PERMS}"
  echo ""
  echo "Required Administrator Action (grant least-privilege roles on ${PROJECT_ID}):"
  echo "  gcloud projects add-iam-policy-binding ${PROJECT_ID} \\"
  echo "    --member=\"user:${ACTIVE_ACCOUNT}\" --role=\"roles/firebaseauth.admin\""
  echo "  gcloud projects add-iam-policy-binding ${PROJECT_ID} \\"
  echo "    --member=\"user:${ACTIVE_ACCOUNT}\" --role=\"roles/datastore.user\""
  echo "  gcloud projects add-iam-policy-binding ${PROJECT_ID} \\"
  echo "    --member=\"user:${ACTIVE_ACCOUNT}\" --role=\"roles/serviceusage.serviceUsageConsumer\""
  exit 1
fi

echo "[3/5] All minimum required IAM permissions verified for ${ACTIVE_ACCOUNT}."

# 4. Ask for explicit confirmation before executing any provisioning writes
echo ""
echo "[4/5] Ready to execute idempotent provisioning:"
echo "  - Project        : ${PROJECT_ID}"
echo "  - Firestore DB   : ${DATABASE_ID} (${REGION})"
echo "  - Auth Accounts  : 6 (master_admin, owner, waiter, kitchen, counter, customer)"
echo "  - Custom Claims  : Assigned per role (only hackifypro@gmail.com gets master_admin)"
echo "  - Firestore Data : Idempotent users/{uid}, staff/{staffId}, customers/{uid}, baseline restaurant/menu/tables"
echo "  - Untouched      : Existing firestore.rules, existing orders/billing data, existing user passwords"
echo ""
read -r -p "Type YES to confirm and run provisioning on ${PROJECT_ID}: " CONFIRM
if [[ "${CONFIRM}" != "YES" ]]; then
  echo "Aborted by user. No changes were made."
  exit 0
fi

# 5. Install firebase-admin in isolated /tmp directory (never mutates repo package.json)
TEMP_DEPS_DIR="/tmp/resto-os-cloudshell-admin-deps"
if [[ ! -d "${TEMP_DEPS_DIR}/node_modules/firebase-admin" ]]; then
  echo ""
  echo "[5/5] Installing firebase-admin into temporary folder (${TEMP_DEPS_DIR})..."
  mkdir -p "${TEMP_DEPS_DIR}"
  (cd "${TEMP_DEPS_DIR}" && npm init -y >/dev/null 2>&1 && npm install --no-audit --no-fund firebase-admin@^13.0.0 >/dev/null)
fi

echo "[5/5] Launching RESTO OS Firebase Admin SDK provisioner..."
echo ""
export GOOGLE_CLOUD_PROJECT="${PROJECT_ID}"
export RESTO_FIREBASE_PROJECT_ID="${PROJECT_ID}"
export RESTO_FIRESTORE_DATABASE_ID="${DATABASE_ID}"
export RESTO_FIRESTORE_REGION="${REGION}"
export RESTO_FIREBASE_ADMIN_DEPS_DIR="${TEMP_DEPS_DIR}"

node "${NODE_SCRIPT}" "$@"
