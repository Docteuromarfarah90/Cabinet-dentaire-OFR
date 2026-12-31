'use strict';

const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { createClient } = require('@libsql/client');
const config = require('../config');

let dbInstance = null;
let currentPath = null;

function normalizeValue(value) {
  return typeof value === 'bigint' ? Number(value) : value;
}

function normalizeRow(row) {
  if (!row) return row;
  const out = {};
  for (const key of Object.keys(row)) {
    if (/^\d+$/.test(key)) continue;
    out[key] = normalizeValue(row[key]);
  }
  return out;
}

function normalizeParams(params) {
  return params.map((value) => (value === undefined ? null : value));
}

function wrapSqlite(database) {
  return {
    dialect: 'sqlite',
    raw: database,
    async exec(sql) {
      return database.exec(sql);
    },
    prepare(sql) {
      const stmt = database.prepare(sql);
      return {
        async get(...params) {
          return normalizeRow(stmt.get(...normalizeParams(params)));
        },
        async all(...params) {
          return stmt.all(...normalizeParams(params)).map(normalizeRow);
        },
        async run(...params) {
          const result = stmt.run(...normalizeParams(params));
          return {
            changes: Number(result.changes || 0),
            lastInsertRowid: Number(result.lastInsertRowid || 0),
          };
        },
      };
    },
    async transaction(fn) {
      database.exec('BEGIN');
      try {
        const result = await fn();
        database.exec('COMMIT');
        return result;
      } catch (error) {
        try {
          database.exec('ROLLBACK');
        } catch (_rollbackError) {
          // ignore rollback failure
        }
        throw error;
      }
    },
    async close() {
      database.close();
    },
  };
}

function wrapTurso(client) {
  return {
    dialect: 'turso',
    raw: client,
    async exec(sql) {
      await client.executeMultiple(sql);
    },
    prepare(sql) {
      return {
        async get(...params) {
          const result = await client.execute({ sql, args: normalizeParams(params) });
          return normalizeRow(result.rows[0]);
        },
        async all(...params) {
          const result = await client.execute({ sql, args: normalizeParams(params) });
          return result.rows.map(normalizeRow);
        },
        async run(...params) {
          const result = await client.execute({ sql, args: normalizeParams(params) });
          return {
            changes: Number(result.rowsAffected || 0),
            lastInsertRowid: Number(result.lastInsertRowid || 0),
          };
        },
      };
    },
    async transaction(fn) {
      const tx = await client.transaction('write');
      const previous = dbInstance;
      const txDb = {
        dialect: 'turso',
        raw: tx,
        exec: async (sql) => tx.executeMultiple(sql),
        prepare(statement) {
          return {
            async get(...params) {
              const result = await tx.execute({ sql: statement, args: normalizeParams(params) });
              return normalizeRow(result.rows[0]);
            },
            async all(...params) {
              const result = await tx.execute({ sql: statement, args: normalizeParams(params) });
              return result.rows.map(normalizeRow);
            },
            async run(...params) {
              const result = await tx.execute({ sql: statement, args: normalizeParams(params) });
              return {
                changes: Number(result.rowsAffected || 0),
                lastInsertRowid: Number(result.lastInsertRowid || 0),
              };
            },
          };
        },
        transaction: async (inner) => inner(),
        close: async () => {},
      };
      dbInstance = txDb;
      try {
        const result = await fn();
        await tx.commit();
        return result;
      } catch (error) {
        try {
          await tx.rollback();
        } catch (_rollbackError) {
          // ignore
        }
        throw error;
      } finally {
        dbInstance = previous;
      }
    },
    async close() {
      client.close();
    },
  };
}

function openSqlite(filePath = config.databasePath) {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const database = new DatabaseSync(resolved);
  database.exec('PRAGMA foreign_keys = ON');
  database.exec('PRAGMA journal_mode = WAL');
  database.exec('PRAGMA busy_timeout = 5000');
  return wrapSqlite(database);
}

function openTurso() {
  const client = createClient({
    url: config.tursoUrl,
    authToken: config.tursoAuthToken || undefined,
  });
  return wrapTurso(client);
}

function openDatabase(filePath = config.databasePath) {
  if (config.tursoUrl) return openTurso();
  return openSqlite(filePath);
}

function getDb() {
  if (!dbInstance) {
    dbInstance = openDatabase(config.databasePath);
    currentPath = config.tursoUrl || config.databasePath;
  }
  return dbInstance;
}

function setDb(instance, filePath) {
  if (dbInstance) {
    Promise.resolve(dbInstance.close()).catch(() => {});
  }
  dbInstance = instance;
  currentPath = filePath || null;
}

async function closeDb() {
  if (dbInstance) {
    await dbInstance.close();
    dbInstance = null;
    currentPath = null;
  }
}

async function columnNames(database, table) {
  const rows = await database.prepare(`PRAGMA table_info(${table})`).all();
  return new Set(rows.map((row) => row.name));
}

async function ensureColumn(database, table, column, definition) {
  const columns = await columnNames(database, table);
  if (!columns.has(column)) {
    await database.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

async function ensureRadiographStorage(database) {
  await ensureColumn(database, 'radiographs', 'file_size', 'INTEGER');
  await ensureColumn(database, 'radiographs', 'image_data', 'BLOB');
  await ensureColumn(database, 'radiograph_annotations', 'annotated_image_data', 'BLOB');
  await ensureColumn(database, 'radiograph_annotations', 'annotated_mime_type', 'TEXT');
  await ensureColumn(database, 'radiograph_annotations', 'annotated_file_size', 'INTEGER');
  const applied = await database.prepare('SELECT name FROM schema_migrations WHERE name = ?').get('002_radiograph_blobs');
  if (!applied) {
    await database.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(
      '002_radiograph_blobs',
      new Date().toISOString()
    );
  }
}

// Sites de consultation : Cabinet OFR (rouge) / Garde-Côtes (noir).
// Colonne facultative « site » + remplissage automatique des anciennes fiches
// à partir des notes / motifs (« Site : Cabinet OFR », « [Garde-Côtes] »…).
async function ensureSiteColumns(database) {
  await ensureColumn(database, 'patients', 'site', 'TEXT');
  await ensureColumn(database, 'appointments', 'site', 'TEXT');
  const sites = require('../utils/sites');
  const patients = await database
    .prepare("SELECT id, site, notes, dental_history, profession FROM patients WHERE site IS NULL OR site NOT IN ('ofr', 'garde_cotes')")
    .all();
  for (const patient of patients) {
    const site = sites.resolvePatientSite({ notes: patient.notes, dental_history: patient.dental_history });
    if (site) await database.prepare('UPDATE patients SET site = ? WHERE id = ?').run(site, patient.id);
  }
  const appointments = await database
    .prepare(
      `SELECT a.id, a.site, a.title, a.notes,
              p.site AS patient_site, p.notes AS patient_notes, p.dental_history AS patient_dental_history
       FROM appointments a JOIN patients p ON p.id = a.patient_id
       WHERE a.site IS NULL OR a.site NOT IN ('ofr', 'garde_cotes')`
    )
    .all();
  for (const appointment of appointments) {
    const site = sites.resolveAppointmentSite({ ...appointment, site: null });
    if (site) await database.prepare('UPDATE appointments SET site = ? WHERE id = ?').run(site, appointment.id);
  }
  const applied = await database.prepare('SELECT name FROM schema_migrations WHERE name = ?').get('003_site_columns');
  if (!applied) {
    await database.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(
      '003_site_columns',
      new Date().toISOString()
    );
  }
}


// Registre des reçus : table autonome, sans lien avec les fiches patients.
async function ensureReceiptLedger(database) {
  await database.exec(`CREATE TABLE IF NOT EXISTS receipt_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_date TEXT NOT NULL,
  receipt_number TEXT NOT NULL,
  patient_name TEXT NOT NULL,
  consultation TEXT DEFAULT '',
  examen TEXT DEFAULT '',
  imagerie TEXT DEFAULT '',
  amount_djf INTEGER NOT NULL DEFAULT 0,
  practitioner TEXT NOT NULL DEFAULT 'Dr Omar',
  status TEXT NOT NULL DEFAULT 'regle',
  category TEXT NOT NULL DEFAULT 'nouveau' CHECK (category IN ('nouveau', 'ancien')),
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
)`);
  await ensureColumn(database, 'receipt_ledger', 'consultation', "TEXT DEFAULT ''");
  await ensureColumn(database, 'receipt_ledger', 'examen', "TEXT DEFAULT ''");
  await ensureColumn(database, 'receipt_ledger', 'imagerie', "TEXT DEFAULT ''");
  // Le défaut conserve tous les reçus existants dans la catégorie des nouveaux reçus.
  await ensureColumn(database, 'receipt_ledger', 'category', "TEXT NOT NULL DEFAULT 'nouveau' CHECK (category IN ('nouveau', 'ancien'))");
  await database.exec('CREATE INDEX IF NOT EXISTS idx_receipt_ledger_date ON receipt_ledger (receipt_date)');
  await database.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_receipt_ledger_dedupe ON receipt_ledger (receipt_number, patient_name, receipt_date)');
  await database.exec(`CREATE TABLE IF NOT EXISTS receipt_ledger_years (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  receipt_date TEXT NOT NULL,
  receipt_number TEXT NOT NULL,
  patient_name TEXT NOT NULL,
  consultation TEXT DEFAULT '',
  examen TEXT DEFAULT '',
  imagerie TEXT DEFAULT '',
  amount_djf INTEGER NOT NULL DEFAULT 0,
  practitioner TEXT NOT NULL DEFAULT 'Dr Omar',
  status TEXT NOT NULL DEFAULT 'regle',
  category TEXT NOT NULL CHECK (length(category) = 4 AND category NOT GLOB '*[^0-9]*' AND category <> '2026'),
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_receipt_ledger_years_date ON receipt_ledger_years (category, receipt_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_receipt_ledger_years_dedupe ON receipt_ledger_years (category, receipt_number, patient_name, receipt_date);`);
}

async function migrate(database = getDb()) {
  const schema = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');
  await database.exec(schema);
  if (database.dialect === 'turso') {
    await database.exec('PRAGMA foreign_keys = ON');
  }
  const applied = await database.prepare('SELECT name FROM schema_migrations WHERE name = ?').get('001_initial');
  if (!applied) {
    await database.prepare('INSERT INTO schema_migrations (name, applied_at) VALUES (?, ?)').run(
      '001_initial',
      new Date().toISOString()
    );
  }
  await ensureRadiographStorage(database);
  await ensureSiteColumns(database);
  await ensureReceiptLedger(database);
  await ensureOrthopedie(database);
  return database;
}

async function ensureOrthopedie(database) {
  const sql = fs.readFileSync(path.join(__dirname, 'orthopedie.sql'), 'utf8');
  await database.exec(sql);
}

module.exports = {
  getDb,
  setDb,
  closeDb,
  openDatabase,
  migrate,
  ensureSiteColumns,
  ensureReceiptLedger,
  ensureOrthopedie,
  get currentPath() {
    return currentPath;
  },
};
