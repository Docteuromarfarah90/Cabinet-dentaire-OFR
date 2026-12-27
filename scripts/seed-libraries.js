'use strict';

const { getDb } = require('../src/db');
const { ICD10, CCAM, PRESCRIPTION_TEMPLATES } = require('../src/data/libraries');
const { nowIso } = require('../src/utils/helpers');

async function seedLibraries() {
  const db = getDb();
  await db.transaction(async () => {
    const insertIcd = getDb().prepare(
      'INSERT OR IGNORE INTO icd10_codes (code, label_fr, category) VALUES (?, ?, ?)'
    );
    const insertCcam = getDb().prepare(
      'INSERT OR IGNORE INTO ccam_acts (code, label_fr, category, default_price, duration_min) VALUES (?, ?, ?, ?, ?)'
    );
    for (const row of ICD10) await insertIcd.run(...row);
    for (const row of CCAM) await insertCcam.run(...row);
    const existing = (await getDb().prepare('SELECT COUNT(*) AS n FROM prescription_templates').get()).n;
    if (!existing) {
      const insertTpl = getDb().prepare(
        'INSERT INTO prescription_templates (name, category, items_json, is_active, updated_at) VALUES (?, ?, ?, 1, ?)'
      );
      for (const tpl of PRESCRIPTION_TEMPLATES) {
        await insertTpl.run(tpl.name, tpl.category, JSON.stringify(tpl.items), nowIso());
      }
    }
  });
}

module.exports = { seedLibraries };
