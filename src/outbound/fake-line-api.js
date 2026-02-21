import express from 'express';
import { existsSync } from 'fs';
import { replyTokenStore, knownChannels } from './reply-tracker.js';
import { sendLineMessages, sendChannelMessages } from './lineworks-sender.js';

/**
 * Pre-process messages to resolve file paths for file/document messages.
 * OpenClaw sends files via originalContentUrl (file:// or http) or filePath.
 */
function resolveFileMessages(messages) {
  if (!messages) return messages;
  return messages.map(msg => {
    // Handle file/document type messages
    if (msg.type === 'file' || msg.type === 'document') {
      let localPath = msg.filePath || msg.path;

      // Try file:// URL from originalContentUrl
      if (!localPath && msg.originalContentUrl) {
        const url = msg.originalContentUrl;
        if (url.startsWith('file://')) {
          localPath = url.slice(7); // strip file://
        } else if (url.startsWith('/')) {
          localPath = url;
        }
      }

      if (localPath && existsSync(localPath)) {
        console.log(`[outbound] Resolved file path: ${localPath}`);
        return { ...msg, type: 'file', _localFilePath: localPath };
      }

      console.warn(`[outbound] File message but no resolvable local path:`, JSON.stringify(msg).slice(0, 200));
    }

    // Handle image with local file path (for sending local images as files)
    if (msg.type === 'image' && msg.originalContentUrl) {
      const url = msg.originalContentUrl;
      if (url.startsWith('file://') || (url.startsWith('/') && existsSync(url))) {
        const localPath = url.startsWith('file://') ? url.slice(7) : url;
        if (existsSync(localPath)) {
          console.log(`[outbound] Local image → file upload: ${localPath}`);
          return { ...msg, type: 'file', _localFilePath: localPath, fileName: msg.fileName };
        }
      }
    }

    return msg;
  });
}

/**
 * Fake LINE API server.
 * OpenClaw's @line/bot-sdk sends HTTP requests to api.line.me.
 * We intercept these (via /etc/hosts + Caddy) and translate them
 * to LINE WORKS API calls.
 */
export function createOutboundServer() {
  const app = express();
  app.use(express.json({ limit: '10mb' }));

  // POST /v2/bot/message/reply — reply to a message
  app.post('/v2/bot/message/reply', async (req, res) => {
    const { replyToken } = req.body;
    const messages = resolveFileMessages(req.body.messages);
    console.log(`[outbound] Reply request: replyToken=${replyToken}, messages=${messages?.length}`);

    if (!replyToken || !messages) {
      return res.status(400).json({ message: 'Missing replyToken or messages' });
    }

    // Look up target from replyToken
    const target = replyTokenStore.get(replyToken);
    if (!target) {
      console.error(`[outbound] Unknown replyToken: ${replyToken}`);
      return res.status(400).json({ message: 'Unknown or expired replyToken' });
    }

    try {
      if (target.channelId) {
        // Group message: send to channel
        console.log(`[outbound] Sending to channel: ${target.channelId}`);
        await sendChannelMessages(target.channelId, messages);
      } else {
        // DM: send to user
        await sendLineMessages(target.userId, messages);
      }
      replyTokenStore.delete(replyToken);
      res.status(200).json({});
    } catch (err) {
      console.error(`[outbound] Reply failed:`, err.message);
      res.status(500).json({ message: err.message });
    }
  });

  // POST /v2/bot/message/push — push a message to a user or group
  app.post('/v2/bot/message/push', async (req, res) => {
    const { to } = req.body;
    const messages = resolveFileMessages(req.body.messages);
    console.log(`[outbound] Push request: to=${to}, messages=${messages?.length}`);

    if (!to || !messages) {
      return res.status(400).json({ message: 'Missing to or messages' });
    }

    try {
      // Route push messages correctly:
      // 1. If 'to' is a known channel ID → send to channel
      // 2. If 'to' is a user ID with group context → send to their last group
      // 3. Otherwise → send as DM to user
      if (knownChannels.has(to)) {
        console.log(`[outbound] Push to known channel: ${to}`);
        await sendChannelMessages(to, messages);
      } else {
        const groupChannel = knownChannels.getUserContext(to);
        if (groupChannel) {
          console.log(`[outbound] Push to user ${to} → routing to group channel ${groupChannel}`);
          await sendChannelMessages(groupChannel, messages);
        } else {
          console.log(`[outbound] Push to user (DM): ${to}`);
          await sendLineMessages(to, messages);
        }
      }
      res.status(200).json({});
    } catch (err) {
      console.error(`[outbound] Push failed:`, err.message);
      res.status(500).json({ message: err.message });
    }
  });

  // POST /v2/bot/message/multicast — send to multiple users
  app.post('/v2/bot/message/multicast', async (req, res) => {
    const { to } = req.body;
    const messages = resolveFileMessages(req.body.messages);
    console.log(`[outbound] Multicast request: to=${to?.length} users, messages=${messages?.length}`);

    if (!to || !messages) {
      return res.status(400).json({ message: 'Missing to or messages' });
    }

    try {
      for (const userId of to) {
        await sendLineMessages(userId, messages);
      }
      res.status(200).json({});
    } catch (err) {
      console.error(`[outbound] Multicast failed:`, err.message);
      res.status(500).json({ message: err.message });
    }
  });

  // GET /v2/bot/profile/:userId — get user profile
  app.get('/v2/bot/profile/:userId', async (req, res) => {
    const { userId } = req.params;
    console.log(`[outbound] Profile request for: ${userId}`);

    // Return a minimal profile; LINE WORKS user details could be fetched
    // from the LINE WORKS API if needed
    res.status(200).json({
      userId,
      displayName: userId,
      pictureUrl: '',
      statusMessage: '',
    });
  });

  // POST /v2/bot/chat/loading/start — typing indicator (no-op)
  app.post('/v2/bot/chat/loading/start', (_req, res) => {
    res.status(200).json({});
  });

  // GET /v2/bot/info — bot info
  app.get('/v2/bot/info', (_req, res) => {
    res.status(200).json({
      userId: 'lineworks-bridge-bot',
      basicId: '@lineworks-bridge',
      displayName: 'LINE WORKS Bridge Bot',
    });
  });

  // Catch-all for unimplemented endpoints
  app.all('*', (req, res) => {
    console.warn(`[outbound] Unhandled: ${req.method} ${req.path}`);
    res.status(200).json({});
  });

  return app;
}

import { getMediaPath } from '../inbound/media-downloader.js';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const mime = require('mime-types');

/**
 * Fake LINE Data API server (api-data.line.me).
 * Handles media/content endpoints.
 */
export function createDataApiServer() {
  const app = express();

  // GET /v2/bot/message/:messageId/content — get message content (media)
  app.get('/v2/bot/message/:messageId/content', (req, res) => {
    const messageId = req.params.messageId;
    console.log(`[data-api] Content request for message: ${messageId}`);

    const localPath = getMediaPath(messageId);
    if (localPath) {
      const mimeType = mime.lookup(localPath) || 'application/octet-stream';
      console.log(`[data-api] Serving: ${localPath} (${mimeType})`);
      res.setHeader('Content-Type', mimeType);
      return res.sendFile(localPath);
    }

    console.warn(`[data-api] Media not found for message: ${messageId}`);
    res.status(404).json({ message: 'Media not found' });
  });

  app.all('*', (req, res) => {
    console.warn(`[data-api] Unhandled: ${req.method} ${req.path}`);
    res.status(200).json({});
  });

  return app;
}
