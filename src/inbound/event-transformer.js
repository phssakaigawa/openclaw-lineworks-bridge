import { randomUUID } from 'crypto';
import { execSync } from 'child_process';
import { replyTokenStore } from '../outbound/reply-tracker.js';

/**
 * Monitor-only channels: messages from these channels are prefixed
 * so the AI agent can identify them as "watch only" notifications.
 * The agent should process them silently without replying.
 */
const MONITOR_CHANNELS = new Set([
  '688f0aed-b65c-046c-9d3f-5c7274806578', // 03plus通知グループ
]);

/**
 * Transform a LINE WORKS webhook event into LINE Messaging API format.
 *
 * LINE WORKS callback body:
 * {
 *   "type": "message",
 *   "source": { "userId": "...", "domainId": ... },
 *   "issuedTime": "2024-01-01T00:00:00.000Z",
 *   "content": { "type": "text", "text": "Hello" }
 * }
 *
 * LINE Messaging API webhook body:
 * {
 *   "destination": "Uxxxxx",
 *   "events": [{
 *     "type": "message",
 *     "replyToken": "...",
 *     "source": { "type": "user", "userId": "..." },
 *     "timestamp": 1234567890123,
 *     "message": { "type": "text", "id": "...", "text": "Hello" }
 *   }]
 * }
 */
export function transformLineworksToLine(lwEvent) {
  const events = [];

  if (lwEvent.type === 'message') {
    const replyToken = randomUUID();
    const userId = lwEvent.source?.userId || 'unknown';
    const channelId = lwEvent.source?.channelId;
    const isGroup = !!channelId;

    // Store replyToken → target mapping for outbound replies
    replyTokenStore.set(replyToken, { userId, channelId });

    // Always send as "user" source to OpenClaw — it only processes DMs.
    // The reply-tracker holds the channelId so outbound replies route correctly.
    const source = { type: 'user', userId };

    const message = transformMessage(lwEvent.content);

    // Prefix monitor-channel messages so the agent can identify them
    if (channelId && MONITOR_CHANNELS.has(channelId) && message.type === 'text') {
      message.text = `[MONITOR:03plus通知] ${message.text}`;
    }

    const lineEvent = {
      type: 'message',
      replyToken,
      source,
      timestamp: lwEvent.issuedTime
        ? new Date(lwEvent.issuedTime).getTime()
        : Date.now(),
      mode: 'active',
      message,
    };

    events.push(lineEvent);
  } else if (lwEvent.type === 'postback') {
    const replyToken = randomUUID();
    const userId = lwEvent.source?.userId || 'unknown';
    const channelId = lwEvent.source?.channelId;
    const isGroup = !!channelId;
    replyTokenStore.set(replyToken, { userId, channelId });

    events.push({
      type: 'postback',
      replyToken,
      source: { type: 'user', userId },
      timestamp: lwEvent.issuedTime
        ? new Date(lwEvent.issuedTime).getTime()
        : Date.now(),
      mode: 'active',
      postback: { data: lwEvent.data || '' },
    });
  } else if (lwEvent.type === 'join' || lwEvent.type === 'leave') {
    const channelId = lwEvent.source?.channelId;
    events.push({
      type: lwEvent.type,
      source: channelId
        ? { type: 'group', groupId: channelId }
        : { type: 'user', userId: lwEvent.source?.userId || 'unknown' },
      timestamp: lwEvent.issuedTime
        ? new Date(lwEvent.issuedTime).getTime()
        : Date.now(),
      mode: 'active',
    });
  }
  // Unsupported event types are silently dropped

  return {
    destination: 'lineworks-bridge',
    events,
  };
}

function transformMessage(content) {
  if (!content) {
    return { type: 'text', id: randomUUID(), text: '' };
  }

  switch (content.type) {
    case 'text':
      return {
        type: 'text',
        id: randomUUID(),
        text: content.text || '',
      };

    case 'image': {
      const msgId = content.messageId || content.fileId || randomUUID();
      return {
        type: 'image',
        id: msgId,
        contentProvider: { type: 'line' },
      };
    }

    case 'file': {
      const localPath = content._localPath;
      const fileName = content.fileName || 'file';
      if (localPath) {
        const ext = localPath.split('.').pop()?.toLowerCase();
        // PDF: extract text with pdftotext and send as text message
        if (ext === 'pdf') {
          try {
            const text = execSync(`pdftotext -layout "${localPath}" -`, {
              encoding: 'utf-8',
              timeout: 30000,
              maxBuffer: 5 * 1024 * 1024,
            }).trim();
            if (text) {
              // Truncate to ~30KB to stay within message limits
              const truncated = text.length > 30000
                ? text.slice(0, 30000) + '\n...(truncated)'
                : text;
              return {
                type: 'text',
                id: randomUUID(),
                text: `[PDF: ${fileName}]\n${truncated}`,
              };
            }
          } catch (err) {
            console.warn(`[transform] pdftotext failed: ${err.message}`);
          }
        }
        // Images sent as file: treat as image
        if (['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext)) {
          const msgId = content.messageId || randomUUID();
          return {
            type: 'image',
            id: msgId,
            contentProvider: { type: 'line' },
          };
        }
      }
      // Fallback: report as text with file path for manual access
      return {
        type: 'text',
        id: randomUUID(),
        text: localPath
          ? `[添付ファイル: ${fileName}] (${localPath})`
          : `[添付ファイル: ${fileName}]`,
      };
    }

    case 'sticker':
      return {
        type: 'sticker',
        id: randomUUID(),
        packageId: '0',
        stickerId: content.stickerId || '0',
      };

    case 'location':
      return {
        type: 'location',
        id: randomUUID(),
        title: content.title || '',
        address: content.address || '',
        latitude: content.latitude || 0,
        longitude: content.longitude || 0,
      };

    default:
      return {
        type: 'text',
        id: randomUUID(),
        text: `[Unsupported message type: ${content.type}]`,
      };
  }
}
