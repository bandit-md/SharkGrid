import { createApp } from './app.js';
import { config } from './config.js';
import { db } from './db.js';
import { aiEnabled } from './ai.js';
import { billingEnabled } from './stripe.js';

if (config.production && !config.appUrl.startsWith('https://')) { console.error('APP_URL must be an https:// URL in production.'); process.exit(1); }
const server = createApp();
server.listen(config.port, () => console.log(`SharkGrid on ${config.appUrl} | AI: ${aiEnabled() ? 'on' : 'off (rule-based only)'} | Billing: ${billingEnabled() ? 'on' : 'off'}`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => server.close(() => { db.close(); process.exit(0); }) && server.closeIdleConnections());
