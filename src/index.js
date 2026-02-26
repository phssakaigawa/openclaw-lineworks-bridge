import { config } from './config.js';
import { createInboundServer } from './inbound/webhook-receiver.js';
import { createOutboundServer, createDataApiServer } from './outbound/fake-line-api.js';

console.log('='.repeat(60));
console.log('  LINE WORKS ↔ OpenClaw Bridge');
console.log('='.repeat(60));
console.log(`  Bot ID     : ${config.lineworks.botId}`);
console.log(`  Gateway    : ${config.openclawGatewayUrl}`);
console.log(`  Inbound    : :${config.ports.inbound}  (LINE WORKS → OpenClaw)`);
console.log(`  Outbound   : :${config.ports.outbound}  (OpenClaw → LINE WORKS)`);
console.log(`  Data API   : :${config.ports.dataApi}  (media proxy)`);
console.log('='.repeat(60));

// Start inbound server (LINE WORKS webhook → OpenClaw)
const inbound = createInboundServer();
inbound.listen(config.ports.inbound, '127.0.0.1', () => {
  console.log(`[inbound] Listening on 127.0.0.1:${config.ports.inbound}`);
});

// Start outbound server (fake api.line.me → LINE WORKS)
const outbound = createOutboundServer();
outbound.listen(config.ports.outbound, '127.0.0.1', () => {
  console.log(`[outbound] Listening on 127.0.0.1:${config.ports.outbound}`);
});

// Start data API server (fake api-data.line.me)
const dataApi = createDataApiServer();
dataApi.listen(config.ports.dataApi, '127.0.0.1', () => {
  console.log(`[data-api] Listening on 127.0.0.1:${config.ports.dataApi}`);
});

// Graceful shutdown
function shutdown(signal) {
  console.log(`\n[bridge] Received ${signal}, shutting down...`);
  process.exit(0);
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
