// ====================================================================
// RESTO OS - Vercel Serverless Function: Secure Server-Side FCM Push Dispatcher
// Dispatches Firebase Cloud Messaging (FCM HTTP v1) notifications to background devices
// Spark ₹0 Safe: Runs on Vercel Free Serverless compute without Firebase Blaze billing.
// Security: Google Service Account credentials are kept strictly server-side in Vercel env.
// ====================================================================

import crypto from 'node:crypto';

interface NotifyRequestBody {
  restaurantId: string;
  targetRole: 'waiter' | 'kitchen' | 'counter' | 'admin' | 'owner';
  title: string;
  body: string;
  eventType: string;
  tableNumber?: string;
  orderId?: string;
  callId?: string;
  clickAction?: string;
  spokenText?: string;
  tokens?: string[];
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id: string;
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input)
    .toString('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

async function getGoogleAccessToken(sa: ServiceAccount): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = base64UrlEncode(
    JSON.stringify({
      iss: sa.client_email,
      scope: 'https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: now,
      exp: now + 3600,
    })
  );

  const signingInput = `${header}.${claim}`;
  const signer = crypto.createSign('RSA-SHA256');
  signer.update(signingInput);
  signer.end();
  const signature = base64UrlEncode(signer.sign(sa.private_key));
  const jwt = `${signingInput}.${signature}`;

  const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: jwt,
    }),
  });

  if (!tokenResp.ok) {
    const errText = await tokenResp.text();
    throw new Error(`OAuth token exchange failed (${tokenResp.status}): ${errText}`);
  }

  const data = (await tokenResp.json()) as { access_token?: string };
  if (!data.access_token) {
    throw new Error('OAuth response did not include an access_token');
  }
  return data.access_token;
}

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Credentials', 'true');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,OPTIONS,POST');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method Not Allowed. Use POST.' });
  }

  try {
    const payload: NotifyRequestBody = req.body || {};

    if (!payload.restaurantId || !payload.targetRole || !payload.title || !payload.body) {
      return res.status(400).json({
        success: false,
        status: 'INVALID_REQUEST',
        error: 'Missing required parameters: restaurantId, targetRole, title, body.',
      });
    }

    const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_KEY;

    // Never return a fake "DISPATCHED" status if server credentials are unconfigured
    if (!serviceAccountJson) {
      return res.status(200).json({
        success: false,
        status: 'FCM_SERVER_SECRET_PENDING',
        message:
          'Background web push requires FIREBASE_SERVICE_ACCOUNT_KEY configured on the server. Foreground devices continue receiving updates via Firestore onSnapshot.',
        dispatchedCount: 0,
        targetRole: payload.targetRole,
      });
    }

    let serviceAccount: ServiceAccount;
    try {
      serviceAccount = JSON.parse(serviceAccountJson);
      if (!serviceAccount.client_email || !serviceAccount.private_key || !serviceAccount.project_id) {
        throw new Error('Incomplete service account keys');
      }
    } catch {
      return res.status(500).json({
        success: false,
        status: 'INVALID_SERVICE_ACCOUNT',
        error: 'Invalid FIREBASE_SERVICE_ACCOUNT_KEY JSON format in server environment.',
      });
    }

    const tokens = Array.isArray(payload.tokens)
      ? [...new Set(payload.tokens.filter((t) => typeof t === 'string' && t.trim().length > 20))]
      : [];

    if (tokens.length === 0) {
      return res.status(200).json({
        success: false,
        status: 'NO_TARGET_TOKENS',
        message: `No registered FCM tokens provided for role "${payload.targetRole}".`,
        dispatchedCount: 0,
        targetRole: payload.targetRole,
      });
    }

    const accessToken = await getGoogleAccessToken(serviceAccount);
    const fcmEndpoint = `https://fcm.googleapis.com/v1/projects/${serviceAccount.project_id}/messages:send`;

    let dispatchedCount = 0;
    const invalidTokens: string[] = [];
    const errors: string[] = [];

    await Promise.all(
      tokens.map(async (token) => {
        const messageBody = {
          message: {
            token,
            notification: {
              title: payload.title,
              body: payload.body,
            },
            data: {
              eventType: String(payload.eventType || ''),
              restaurantId: String(payload.restaurantId),
              targetRole: String(payload.targetRole),
              tableNumber: String(payload.tableNumber || ''),
              orderId: String(payload.orderId || ''),
              callId: String(payload.callId || ''),
              clickAction: String(payload.clickAction || '/'),
              spokenText: String(payload.spokenText || ''),
            },
            webpush: {
              fcm_options: {
                link: payload.clickAction || '/',
              },
            },
          },
        };

        const fcmResp = await fetch(fcmEndpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(messageBody),
        });

        if (fcmResp.ok) {
          dispatchedCount += 1;
        } else {
          const errJson: any = await fcmResp.json().catch(() => ({}));
          const fcmErrCode =
            errJson?.error?.details?.[0]?.errorCode || errJson?.error?.status || `HTTP_${fcmResp.status}`;
          if (fcmErrCode === 'UNREGISTERED' || fcmErrCode === 'INVALID_ARGUMENT') {
            invalidTokens.push(token);
          }
          errors.push(`${fcmErrCode}: ${errJson?.error?.message || fcmResp.statusText}`);
        }
      })
    );

    const status =
      dispatchedCount === tokens.length
        ? 'DISPATCHED'
        : dispatchedCount > 0
        ? 'PARTIAL_FAILURE'
        : 'DISPATCH_FAILED';

    return res.status(dispatchedCount > 0 ? 200 : 502).json({
      success: dispatchedCount > 0,
      status,
      projectId: serviceAccount.project_id,
      targetRole: payload.targetRole,
      dispatchedCount,
      failedCount: tokens.length - dispatchedCount,
      invalidTokens,
      errors: errors.slice(0, 5),
      timestamp: new Date().toISOString(),
    });
  } catch (error: any) {
    console.error('[API /api/notify] Exception:', error);
    return res.status(500).json({
      success: false,
      status: 'INTERNAL_ERROR',
      error: error?.message || 'Internal notification sender error',
    });
  }
}
