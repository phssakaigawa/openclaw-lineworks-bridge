import jwt from 'jsonwebtoken';
import { config } from '../config.js';

/**
 * LINE WORKS OAuth 2.0 token manager.
 * Uses service account JWT assertion to obtain access tokens.
 */

let cachedToken = null;
let tokenExpiresAt = 0;

/**
 * Get a valid LINE WORKS access token, refreshing if needed.
 */
export async function getAccessToken() {
  // Return cached token if still valid (with 60s buffer)
  if (cachedToken && Date.now() < tokenExpiresAt - 60_000) {
    return cachedToken;
  }

  console.log('[oauth] Requesting new LINE WORKS access token...');

  // Build JWT assertion
  const now = Math.floor(Date.now() / 1000);
  const assertion = jwt.sign(
    {
      iss: config.lineworks.clientId,
      sub: config.lineworks.serviceAccountId,
      iat: now,
      exp: now + 3600, // 1 hour
    },
    config.lineworks.privateKey,
    { algorithm: 'RS256' },
  );

  // Exchange JWT for access token
  const params = new URLSearchParams({
    assertion,
    grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
    client_id: config.lineworks.clientId,
    client_secret: config.lineworks.clientSecret,
    scope: 'bot,directory.read',
  });

  const res = await fetch('https://auth.worksmobile.com/oauth2/v2.0/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`[oauth] Token request failed: ${res.status} ${errText}`);
  }

  const data = await res.json();
  cachedToken = data.access_token;
  tokenExpiresAt = Date.now() + (data.expires_in || 3600) * 1000;

  console.log(`[oauth] Got access token (expires in ${data.expires_in}s)`);
  return cachedToken;
}
