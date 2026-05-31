import { readFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(__dirname, '..');

// Load .env file manually (no dotenv dependency)
function loadEnv() {
  const envPath = resolve(projectRoot, '.env');
  if (!existsSync(envPath)) {
    console.error('[config] .env file not found at', envPath);
    console.error('[config] Copy .env.example to .env and fill in your credentials');
    process.exit(1);
  }
  const lines = readFileSync(envPath, 'utf8').split('\n');
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const key = trimmed.slice(0, eqIdx).trim();
    const val = trimmed.slice(eqIdx + 1).trim();
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnv();

function requireEnv(key) {
  const val = process.env[key];
  if (!val) {
    console.error(`[config] Missing required env var: ${key}`);
    process.exit(1);
  }
  return val;
}

// Load private key for JWT signing
function loadPrivateKey() {
  const keyPath = resolve(projectRoot, process.env.LINEWORKS_PRIVATE_KEY_PATH || './private_key.pem');
  if (!existsSync(keyPath)) {
    console.error('[config] Private key not found at', keyPath);
    console.error('[config] Download the private key from LINE WORKS Developer Console');
    process.exit(1);
  }
  return readFileSync(keyPath, 'utf8');
}

// Allowed titles/positions (comma-separated). Empty = allow all.
const allowedTitles = (process.env.ALLOWED_TITLES || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

// Allowed user IDs (comma-separated). Empty = no ID-based filter.
const allowedUserIds = (process.env.ALLOWED_USER_IDS || '')
  .split(',')
  .map(s => s.trim())
  .filter(Boolean);

export const config = {
  lineworks: {
    clientId: requireEnv('LINEWORKS_CLIENT_ID'),
    clientSecret: requireEnv('LINEWORKS_CLIENT_SECRET'),
    serviceAccountId: requireEnv('LINEWORKS_SERVICE_ACCOUNT_ID'),
    privateKey: loadPrivateKey(),
    botId: requireEnv('LINEWORKS_BOT_ID'),
    botSecret: requireEnv('LINEWORKS_BOT_SECRET'),
  },
  lineChannelSecret: requireEnv('LINE_CHANNEL_SECRET'),
  openclawGatewayUrl: process.env.OPENCLAW_GATEWAY_URL || 'http://127.0.0.1:18789',
  // Max time to wait for the OpenClaw gateway to respond to a forwarded webhook.
  // Prevents the inbound handler from hanging indefinitely when the gateway
  // stalls. Override with GATEWAY_FORWARD_TIMEOUT_MS.
  gatewayForwardTimeoutMs: parseInt(process.env.GATEWAY_FORWARD_TIMEOUT_MS || '45000', 10),
  ports: {
    inbound: parseInt(process.env.INBOUND_PORT || '18800', 10),
    outbound: parseInt(process.env.OUTBOUND_PORT || '18801', 10),
    dataApi: parseInt(process.env.DATA_API_PORT || '18802', 10),
  },
  accessControl: {
    allowedTitles,   // e.g. ["管理職", "役員", "部長", "課長"]
    allowedUserIds,  // e.g. ["e3062f05-..."]
    enabled: allowedTitles.length > 0 || allowedUserIds.length > 0,
  },
};
