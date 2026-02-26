import { createHmac } from 'crypto';

/**
 * Verify LINE WORKS webhook signature.
 * LINE WORKS signs the body with HMAC-SHA256 using the Bot Secret.
 */
export function verifyLineworksSignature(body, signature, botSecret) {
  const hmac = createHmac('sha256', botSecret);
  hmac.update(body);
  const expected = hmac.digest('base64');
  return expected === signature;
}

/**
 * Compute LINE Messaging API compatible signature.
 * OpenClaw's LINE handler expects X-Line-Signature = HMAC-SHA256(channelSecret, body).
 */
export function computeLineSignature(body, channelSecret) {
  const hmac = createHmac('sha256', channelSecret);
  hmac.update(body);
  return hmac.digest('base64');
}
