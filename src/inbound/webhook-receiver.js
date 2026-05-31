import express from 'express';
import { verifyLineworksSignature, computeLineSignature } from './signature.js';
import { transformLineworksToLine } from './event-transformer.js';
import { config } from '../config.js';
import { isUserAllowed } from '../auth/user-check.js';
import { knownChannels } from '../outbound/reply-tracker.js';
import { sendMessage, sendChannelMessage } from '../outbound/lineworks-sender.js';
import { downloadMedia } from './media-downloader.js';

/**
 * Inbound server: receives LINE WORKS webhooks and forwards them
 * to OpenClaw gateway as LINE Messaging API format.
 */
export function createInboundServer() {
  const app = express();

  // Parse raw body for signature verification, then JSON
  app.use(express.json({
    verify: (req, _res, buf) => {
      req.rawBody = buf;
    },
  }));

  app.post('/lineworks/webhook', async (req, res) => {
    const signature = req.headers['x-works-signature'];
    const rawBody = req.rawBody;

    // Verify LINE WORKS signature
    if (signature && rawBody) {
      const valid = verifyLineworksSignature(
        rawBody,
        signature,
        config.lineworks.botSecret,
      );
      if (!valid) {
        console.error('[inbound] Invalid LINE WORKS signature');
        return res.status(401).json({ error: 'Invalid signature' });
      }
      console.log('[inbound] LINE WORKS signature verified');
    } else {
      console.warn('[inbound] No signature header; accepting for development');
    }

    const lwEvent = req.body;
    console.log('[inbound] Received LINE WORKS event:', JSON.stringify(lwEvent).slice(0, 200));

    // Track known channel IDs and user→channel context for push routing
    const channelId = lwEvent.source?.channelId;
    if (channelId) {
      knownChannels.add(channelId);
      if (lwEvent.source?.userId) {
        knownChannels.setUserContext(lwEvent.source.userId, channelId);
      }
    } else if (lwEvent.source?.userId) {
      // DM context: clear any group context
      knownChannels.clearUserContext(lwEvent.source.userId);
    }

    // Access control: check if user is allowed
    const userId = lwEvent.source?.userId;
    if (userId && lwEvent.type === 'message') {
      const allowed = await isUserAllowed(userId);
      if (!allowed) {
        console.log(`[inbound] Ignoring message from unauthorized user: ${userId}`);
        return res.status(200).json({ ok: true, filtered: true });
      }
    }

    // Download media content if present (image, file, etc.)
    if (lwEvent.type === 'message' && lwEvent.content) {
      const contentType = lwEvent.content.type;
      if (contentType === 'image' || contentType === 'file' || contentType === 'video') {
        const fileId = lwEvent.content.fileId;
        if (fileId) {
          const msgId = Date.now().toString();
          // Set messageId on content so event-transformer can use it
          lwEvent.content.messageId = msgId;
          console.log(`[inbound] Downloading media: type=${contentType}, fileId=${fileId}, msgId=${msgId}`);
          try {
            const localPath = await downloadMedia(fileId, msgId);
            if (localPath) {
              console.log(`[inbound] Media downloaded: ${localPath}`);
              // Store local path so event-transformer can reference it
              lwEvent.content._localPath = localPath;
            }
          } catch (dlErr) {
            console.warn(`[inbound] Media download failed:`, dlErr.message);
          }
        }
      }
    }

    // Transform to LINE format
    const lineBody = transformLineworksToLine(lwEvent);

    if (lineBody.events.length === 0) {
      console.log('[inbound] No events to forward (unsupported event type)');
      return res.status(200).json({ ok: true });
    }

    // Compute LINE signature
    const lineBodyStr = JSON.stringify(lineBody);
    const lineSignature = computeLineSignature(lineBodyStr, config.lineChannelSecret);

    // Send read receipt emoji (👀) to acknowledge message received
    if (lwEvent.type === 'message' && userId) {
      const ackContent = { content: { type: 'text', text: '👀' } };
      try {
        if (channelId) {
          await sendChannelMessage(channelId, ackContent);
        } else {
          await sendMessage(userId, ackContent);
        }
        console.log('[inbound] Sent ack emoji');
      } catch (ackErr) {
        console.warn('[inbound] Failed to send ack emoji:', ackErr.message);
      }
    }

    // Forward to OpenClaw gateway.
    // Guarded with an explicit timeout: if the gateway accepts the connection
    // but never responds (e.g. its agent run wedges), an un-timed fetch keeps
    // this handler hanging until the platform default (~5 min), which manifests
    // to the user as "got the 👀 ack but never a reply". A bounded timeout
    // fails fast and logs a clear, distinguishable error instead.
    try {
      const gwUrl = `${config.openclawGatewayUrl}/line/webhook`;
      console.log(`[inbound] Forwarding to OpenClaw: ${gwUrl}`);

      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), config.gatewayForwardTimeoutMs);
      let gwRes;
      try {
        gwRes = await fetch(gwUrl, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Line-Signature': lineSignature,
          },
          body: lineBodyStr,
          signal: ac.signal,
        });
      } finally {
        clearTimeout(timer);
      }

      const gwStatus = gwRes.status;
      const gwText = await gwRes.text();
      console.log(`[inbound] OpenClaw responded: ${gwStatus} ${gwText.slice(0, 200)}`);

      res.status(200).json({ ok: true, gatewayStatus: gwStatus });
    } catch (err) {
      const timedOut = err.name === 'AbortError';
      console.error(
        `[inbound] Failed to forward to OpenClaw${timedOut ? ` (timed out after ${config.gatewayForwardTimeoutMs}ms)` : ''}:`,
        err.message,
      );
      res
        .status(timedOut ? 504 : 502)
        .json({ error: timedOut ? 'Gateway timeout' : 'Gateway unreachable', detail: err.message });
    }
  });

  // Health check
  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', component: 'inbound' });
  });

  return app;
}
