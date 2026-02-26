import { getAccessToken } from '../auth/oauth.js';
import { config } from '../config.js';
import { mkdirSync, writeFileSync, existsSync } from 'fs';
import { join } from 'path';

const MEDIA_DIR = '/tmp/lineworks-media';
const LW_API_BASE = 'https://www.worksapis.com/v1.0';

// Ensure media directory exists
if (!existsSync(MEDIA_DIR)) {
  mkdirSync(MEDIA_DIR, { recursive: true });
}

/**
 * Download media content from LINE WORKS Bot API.
 * 
 * LINE WORKS image webhook content:
 * { "type": "image", "fileId": "..." }
 * 
 * Download API: GET /v1.0/bots/{botId}/attachments/{fileId}
 * 
 * @param {string} fileId - LINE WORKS file ID from webhook
 * @param {string} messageId - Message ID for local storage
 * @returns {string|null} Local file path, or null on failure
 */
export async function downloadMedia(fileId, messageId) {
  if (!fileId) {
    console.warn('[media] No fileId provided');
    return null;
  }

  const localPath = join(MEDIA_DIR, `${messageId}`);

  // Skip if already downloaded
  if (existsSync(localPath)) {
    console.log(`[media] Already cached: ${localPath}`);
    return localPath;
  }

  try {
    const token = await getAccessToken();
    const botId = config.lineworks.botId;

    // Step 1: Get redirect URL (302) from attachments API
    const url = `${LW_API_BASE}/bots/${botId}/attachments/${fileId}`;
    console.log(`[media] Requesting download URL: ${url}`);

    const redirectRes = await fetch(url, {
      headers: {
        'Authorization': `Bearer ${token}`,
      },
      redirect: 'manual',  // Don't auto-follow redirect
    });

    console.log(`[media] Response status: ${redirectRes.status}`);

    let res;
    if (redirectRes.status === 302 || redirectRes.status === 301) {
      // Follow redirect WITH Authorization header
      const downloadUrl = redirectRes.headers.get('location');
      console.log(`[media] Redirect to: ${downloadUrl?.slice(0, 100)}...`);
      // Redirect URL also requires Authorization header
      res = await fetch(downloadUrl, {
        headers: { 'Authorization': `Bearer ${token}` },
      });
    } else if (redirectRes.ok) {
      // Direct response with content
      res = redirectRes;
    } else {
      const errText = await redirectRes.text();
      console.error(`[media] API failed (${redirectRes.status}): ${errText.slice(0, 500)}`);
      return null;
    }

    if (!res.ok) {
      const errText = await res.text();
      console.error(`[media] Download failed (${res.status}): ${errText.slice(0, 200)}`);
      return null;
    }

    const contentType = res.headers.get('content-type') || 'application/octet-stream';
    const buffer = Buffer.from(await res.arrayBuffer());

    // Determine extension from content-type
    let ext = 'bin';
    if (contentType.includes('jpeg') || contentType.includes('jpg')) ext = 'jpg';
    else if (contentType.includes('png')) ext = 'png';
    else if (contentType.includes('gif')) ext = 'gif';
    else if (contentType.includes('webp')) ext = 'webp';
    else if (contentType.includes('mp4')) ext = 'mp4';
    else if (contentType.includes('pdf')) ext = 'pdf';

    const finalPath = `${localPath}.${ext}`;
    writeFileSync(finalPath, buffer);
    console.log(`[media] Saved: ${finalPath} (${buffer.length} bytes, ${contentType})`);

    return finalPath;
  } catch (err) {
    console.error(`[media] Download error:`, err.message);
    return null;
  }
}

/**
 * Get the local path for a message's media content.
 * @param {string} messageId
 * @returns {string|null} Local file path or null
 */
export function getMediaPath(messageId) {
  // Check common extensions
  for (const ext of ['jpg', 'png', 'gif', 'webp', 'mp4', 'pdf', 'bin']) {
    const p = join(MEDIA_DIR, `${messageId}.${ext}`);
    if (existsSync(p)) return p;
  }
  return null;
}

export { MEDIA_DIR };
