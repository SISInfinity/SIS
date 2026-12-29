import { createApp } from './app';
import { config } from './config';
import { createPool } from './db';

const db = createPool(config.databaseUrl);
const app = createApp(db);

// Listen on every network interface (0.0.0.0), as hosts such as Render require; HOST overrides it.
const host = process.env.HOST || '0.0.0.0';
const server = app.listen(config.port, host, () => {
  console.log(`SIS Infinity API listening on http://${host}:${config.port}/api`);
  if (!config.openai.apiKey) console.log('Infinity AI is off: set OPENAI_API_KEY in .env to turn it on.');
});

const stop = () => { server.close(() => db.end().then(() => process.exit(0))); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
