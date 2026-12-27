'use strict';

const { migrate, closeDb } = require('../src/db');
const { ensureDefaults } = require('../src/services/settings');
const { seedLibraries } = require('./seed-libraries');

async function main() {
  await migrate();
  await ensureDefaults();
  await seedLibraries();
  console.log('Migrations appliquées.');
  await closeDb();
}

if (require.main === module) {
  main().catch(async (error) => {
    console.error(error);
    await closeDb();
    process.exit(1);
  });
}

module.exports = { main };
