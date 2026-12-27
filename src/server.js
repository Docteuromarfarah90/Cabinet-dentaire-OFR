'use strict';

const cron = require('node-cron');
const config = require('./config');
const { createApp } = require('./app');
const { processDueReminders } = require('./services/reminders');
const { syncAll } = require('./services/calendarSync');
const { assertProductionConfig } = require('./services/accounts');

async function main() {
  assertProductionConfig();
  const app = await createApp();

  if (config.enableScheduler && config.env !== 'test') {
    cron.schedule(`*/${Math.max(1, config.reminderIntervalMinutes)} * * * *`, async () => {
      try {
        await processDueReminders();
      } catch (error) {
        console.error('Rappels:', error.message);
      }
    });
    cron.schedule(`*/${Math.max(5, config.syncIntervalMinutes)} * * * *`, async () => {
      try {
        await syncAll();
      } catch (error) {
        console.error('Synchronisation:', error.message);
      }
    });
  }

  app.listen(config.port, config.host, () => {
    console.log(`Cabinet dentaire disponible sur ${config.appUrl} (${config.host}:${config.port})`);
  });
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
