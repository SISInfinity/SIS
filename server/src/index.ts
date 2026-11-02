import { createApp } from './app';
import { config } from './config';
import { createPool } from './db';

const db = createPool(config.databaseUrl);
const app = createApp(db);

const server = app.listen(config.port, () => {
  console.log(`SIS Infinity API listening on http://localhost:${config.port}/api`);
  if (!config.openai.apiKey) console.log('Infinity AI is off: set OPENAI_API_KEY in .env to turn it on.');
});

const stop = () => { server.close(() => db.end().then(() => process.exit(0))); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
