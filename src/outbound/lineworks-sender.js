import { getAccessToken } from '../auth/oauth.js';
import { config } from '../config.js';
import { readFileSync, existsSync } from 'fs';
import { basename } from 'path';

const LW_API_BASE = 'https://www.worksapis.com/v1.0';

/**
 * Upload a file to LINE WORKS Bot Attachments API.
 * @param {string} filePath - Local path to file
 * @returns {string} fileId from LINE WORKS
 */
export async function uploadFile(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}`);
  }

  const token = await getAccessToken();
  const botId = config.lineworks.botId;
  const url = `${LW_API_BASE}/bots/${botId}/attachments`;
  const fileName = basename(filePath);
  const fileBuffer = readFileSync(filePath);

  // Build multipart/form-data manually using FormData
  const formData = new FormData();
  formData.append('file', new Blob([fileBuffer]), fileName);

  console.log(`[lw-sender] Uploading file: ${fileName} (${fileBuffer.length} bytes)`);

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
    },
    body: formData,
  });

  if (!res.ok) {
    const errText = await res.text();
    console.error(`[lw-sender] Upload failed: ${res.status} ${errText}`);
    throw new Error(`File upload failed: ${res.status} ${errText}`);
  }

  const data = await res.json();
  console.log(`[lw-sender] File uploaded: fileId=${data.fileId}`);
  return data.fileId;
}

/**
 * Send a message to a LINE WORKS user via the Bot Messaging API.
 * @param {string} userId - LINE WORKS user ID
 * @param {object} content - LINE WORKS message content object
 */
export async function sendMessage(userId, content) {
  const token = await getAccessToken();
  const botId = config.lineworks.botId;
  const url = `${LW_API_BASE}/bots/${botId}/users/${userId}/messages`;

  console.log(`[lw-sender] Sending to user ${userId}:`, JSON.stringify(content).slice(0, 200));

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(content),
  });

  if (!res.ok) {
    const errText = await res.text();
    console.error(`[lw-sender] Send failed: ${res.status} ${errText}`);
    throw new Error(`LINE WORKS send failed: ${res.status} ${errText}`);
  }

  console.log(`[lw-sender] Message sent successfully to ${userId}`);
  return res.status;
}

/**
 * Send a message to a LINE WORKS channel (group/room) via the Bot Messaging API.
 * @param {string} channelId - LINE WORKS channel ID
 * @param {object} content - LINE WORKS message content object
 */
export async function sendChannelMessage(channelId, content) {
  const token = await getAccessToken();
  const botId = config.lineworks.botId;
  const url = `${LW_API_BASE}/bots/${botId}/channels/${channelId}/messages`;

  console.log(`[lw-sender] Sending to channel ${channelId}:`, JSON.stringify(content).slice(0, 200));

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(content),
  });

  if (!res.ok) {
    const errText = await res.text();
    console.error(`[lw-sender] Channel send failed: ${res.status} ${errText}`);
    throw new Error(`LINE WORKS channel send failed: ${res.status} ${errText}`);
  }

  console.log(`[lw-sender] Message sent successfully to channel ${channelId}`);
  return res.status;
}

/**
 * Translate a LINE Messaging API message object to LINE WORKS format
 * and send it to a user.
 * @param {string} userId - LINE WORKS user ID
 * @param {Array} messages - Array of LINE Messaging API message objects
 */
export async function sendLineMessages(userId, messages) {
  for (const msg of messages) {
    const lwContent = await translateLineToLineworks(msg);
    if (lwContent) {
      await sendMessage(userId, lwContent);
    }
  }
}

/**
 * Translate a LINE Messaging API message object to LINE WORKS format
 * and send it to a channel (group).
 * @param {string} channelId - LINE WORKS channel ID
 * @param {Array} messages - Array of LINE Messaging API message objects
 */
export async function sendChannelMessages(channelId, messages) {
  for (const msg of messages) {
    const lwContent = await translateLineToLineworks(msg);
    if (lwContent) {
      await sendChannelMessage(channelId, lwContent);
    }
  }
}

/**
 * Convert markdown code blocks and tables to plain text for LINE WORKS.
 * LINE WORKS splits code blocks into separate unreadable messages.
 */
function convertMarkdownForLineWorks(text) {
  if (!text) return text;

  // Convert fenced code blocks to readable format with language label and indent
  text = text.replace(/```(\w*)\n([\s\S]*?)```/g, (match, lang, code) => {
    const label = lang ? `━━ ${lang} ━━` : '━━━━━━';
    const indented = code.trimEnd().split('\n').map(l => '  ' + l).join('\n');
    return `${label}\n${indented}\n━━━━━━`;
  });

  // Convert inline code `code` to 【code】
  text = text.replace(/`([^`]+)`/g, '【$1】');

  // Convert markdown tables to bullet lists
  // Detect table: lines starting with | and containing |
  const lines = text.split('\n');
  const result = [];
  let inTable = false;
  let headers = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();

    // Check if line is a table row
    if (line.startsWith('|') && line.endsWith('|')) {
      const cells = line.split('|').filter(c => c.trim() !== '').map(c => c.trim());

      // Skip separator rows (|---|---|)
      if (cells.every(c => /^[-:]+$/.test(c))) {
        continue;
      }

      if (!inTable) {
        // First row = headers
        inTable = true;
        headers = cells;
        continue;
      }

      // Data row: format as bullet list with headers
      if (headers.length > 0) {
        const parts = cells.map((cell, idx) => {
          const header = headers[idx] || '';
          return header ? `${header}: ${cell}` : cell;
        });
        result.push('・ ' + parts.join(' / '));
      } else {
        result.push('・ ' + cells.join(' / '));
      }
    } else {
      // Not a table row
      if (inTable) {
        inTable = false;
        headers = [];
      }
      result.push(lines[i]);
    }
  }

  return result.join('\n');
}

/**
 * Translate a single LINE Messaging API message to LINE WORKS format.
 */
async function translateLineToLineworks(lineMsg) {
  switch (lineMsg.type) {
    case 'text':
      return {
        content: {
          type: 'text',
          text: convertMarkdownForLineWorks(lineMsg.text || ''),
        },
      };

    case 'image':
      return {
        content: {
          type: 'image',
          originalContentUrl: lineMsg.originalContentUrl || '',
          previewImageUrl: lineMsg.previewImageUrl || lineMsg.originalContentUrl || '',
        },
      };

    case 'sticker':
      // LINE WORKS doesn't support LINE stickers directly; send as text
      return {
        content: {
          type: 'text',
          text: `[Sticker: packageId=${lineMsg.packageId}, stickerId=${lineMsg.stickerId}]`,
        },
      };

    case 'flex':
      // LINE WORKS doesn't support Flex messages; extract alt text
      return {
        content: {
          type: 'text',
          text: lineMsg.altText || '[Flex Message]',
        },
      };

    case 'template':
      // Simplify template to text
      return {
        content: {
          type: 'text',
          text: lineMsg.altText || '[Template Message]',
        },
      };

    case 'file': {
      // File message: upload to LINE WORKS then send fileId
      // The filePath is set by the outbound handler before calling translate
      const filePath = lineMsg._localFilePath;
      if (!filePath) {
        console.warn('[lw-sender] File message without _localFilePath');
        return { content: { type: 'text', text: `[File: ${lineMsg.fileName || 'unknown'}]` } };
      }
      try {
        const fileId = await uploadFile(filePath);
        return { content: { type: 'file', fileId } };
      } catch (err) {
        console.error(`[lw-sender] File upload error:`, err.message);
        return { content: { type: 'text', text: `[File send failed: ${err.message}]` } };
      }
    }

    case 'location':
      return {
        content: {
          type: 'location',
          title: lineMsg.title || 'Location',
          address: lineMsg.address || '',
          latitude: lineMsg.latitude || 0,
          longitude: lineMsg.longitude || 0,
        },
      };

    default:
      console.warn(`[lw-sender] Unsupported LINE message type: ${lineMsg.type}`);
      return {
        content: {
          type: 'text',
          text: `[Unsupported: ${lineMsg.type}]`,
        },
      };
  }
}
