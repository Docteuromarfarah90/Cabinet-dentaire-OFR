PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  applied_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL UNIQUE,
  email TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('praticien', 'secretaire')),
  is_active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  sid TEXT PRIMARY KEY,
  sess TEXT NOT NULL,
  expired INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_expired ON sessions (expired);

CREATE TABLE IF NOT EXISTS patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_number TEXT NOT NULL UNIQUE,
  last_name TEXT NOT NULL,
  first_name TEXT NOT NULL,
  birth_date TEXT,
  sex TEXT CHECK (sex IN ('M', 'F', 'A') OR sex IS NULL),
  profession TEXT,
  notes TEXT,
  phone_country_code TEXT NOT NULL,
  phone_number TEXT NOT NULL,
  email TEXT NOT NULL,
  emergency_name TEXT,
  emergency_relationship TEXT,
  emergency_phone_country_code TEXT,
  emergency_phone_number TEXT,
  street TEXT,
  district TEXT,
  city TEXT,
  postal_code TEXT,
  country TEXT,
  allergies TEXT,
  chronic_diseases TEXT,
  current_treatments TEXT,
  anesthetic_notes TEXT,
  dental_history TEXT,
  site TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_patients_name ON patients (last_name, first_name);
CREATE INDEX IF NOT EXISTS idx_patients_phone ON patients (phone_number);
CREATE INDEX IF NOT EXISTS idx_patients_email ON patients (email);
CREATE INDEX IF NOT EXISTS idx_patients_created ON patients (created_at);

CREATE TABLE IF NOT EXISTS appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  title TEXT,
  type TEXT NOT NULL CHECK (type IN ('consultation', 'urgence', 'controle', 'chirurgie')),
  status TEXT NOT NULL CHECK (status IN ('planifie', 'confirme', 'honore', 'annule', 'absent')),
  start_at TEXT NOT NULL,
  end_at TEXT NOT NULL,
  notes TEXT,
  site TEXT,
  icloud_uid TEXT,
  icloud_etag TEXT,
  icloud_href TEXT,
  google_event_id TEXT,
  last_synced_at TEXT,
  sync_source TEXT NOT NULL DEFAULT 'internal',
  deleted_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_appointments_start ON appointments (start_at);
CREATE INDEX IF NOT EXISTS idx_appointments_patient ON appointments (patient_id);
CREATE INDEX IF NOT EXISTS idx_appointments_status ON appointments (status);
CREATE INDEX IF NOT EXISTS idx_appointments_icloud ON appointments (icloud_uid);
CREATE INDEX IF NOT EXISTS idx_appointments_google ON appointments (google_event_id);
CREATE INDEX IF NOT EXISTS idx_appointments_updated ON appointments (updated_at);

CREATE TABLE IF NOT EXISTS calendar_sync_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  provider TEXT NOT NULL,
  direction TEXT NOT NULL,
  action TEXT NOT NULL,
  appointment_id INTEGER,
  status TEXT NOT NULL,
  message TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sync_log_created ON calendar_sync_log (created_at);

CREATE TABLE IF NOT EXISTS icd10_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  label_fr TEXT NOT NULL,
  category TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_icd10_label ON icd10_codes (label_fr);
CREATE INDEX IF NOT EXISTS idx_icd10_category ON icd10_codes (category);

CREATE TABLE IF NOT EXISTS ccam_acts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  code TEXT NOT NULL UNIQUE,
  label_fr TEXT NOT NULL,
  category TEXT NOT NULL,
  default_price REAL NOT NULL DEFAULT 0,
  duration_min INTEGER NOT NULL DEFAULT 30
);

CREATE INDEX IF NOT EXISTS idx_ccam_label ON ccam_acts (label_fr);
CREATE INDEX IF NOT EXISTS idx_ccam_category ON ccam_acts (category);

CREATE TABLE IF NOT EXISTS patient_diagnoses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  icd10_id INTEGER NOT NULL REFERENCES icd10_codes(id),
  teeth TEXT,
  diagnosed_at TEXT NOT NULL,
  observations TEXT,
  evolution TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_diagnoses_patient ON patient_diagnoses (patient_id);

CREATE TABLE IF NOT EXISTS diagnosis_acts (
  diagnosis_id INTEGER NOT NULL REFERENCES patient_diagnoses(id) ON DELETE CASCADE,
  ccam_id INTEGER NOT NULL REFERENCES ccam_acts(id),
  PRIMARY KEY (diagnosis_id, ccam_id)
);

CREATE TABLE IF NOT EXISTS treatment_plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('planifie', 'en_cours', 'termine', 'annule')),
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_plans_patient ON treatment_plans (patient_id);
CREATE INDEX IF NOT EXISTS idx_plans_status ON treatment_plans (status);

CREATE TABLE IF NOT EXISTS treatment_sessions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  plan_id INTEGER NOT NULL REFERENCES treatment_plans(id) ON DELETE CASCADE,
  session_number INTEGER NOT NULL,
  title TEXT,
  planned_date TEXT,
  completed_date TEXT,
  status TEXT NOT NULL CHECK (status IN ('planifie', 'en_cours', 'termine', 'annule')),
  cost REAL NOT NULL DEFAULT 0,
  notes TEXT
);

CREATE INDEX IF NOT EXISTS idx_sessions_plan ON treatment_sessions (plan_id);

CREATE TABLE IF NOT EXISTS session_acts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id INTEGER NOT NULL REFERENCES treatment_sessions(id) ON DELETE CASCADE,
  ccam_id INTEGER REFERENCES ccam_acts(id),
  teeth TEXT,
  quantity INTEGER NOT NULL DEFAULT 1,
  unit_price REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS radiographs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  type TEXT NOT NULL CHECK (type IN ('panoramique', 'retro_alveolaire', 'bite_wing', 'cbct', 'teleradiographie')),
  taken_at TEXT NOT NULL,
  teeth TEXT,
  icd10_id INTEGER REFERENCES icd10_codes(id),
  ccam_id INTEGER REFERENCES ccam_acts(id),
  treatment_plan_id INTEGER REFERENCES treatment_plans(id),
  original_path TEXT NOT NULL DEFAULT '',
  original_filename TEXT,
  mime_type TEXT,
  file_size INTEGER,
  image_data BLOB,
  notes TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_radiographs_patient ON radiographs (patient_id, taken_at);

CREATE TABLE IF NOT EXISTS radiograph_annotations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  radiograph_id INTEGER NOT NULL UNIQUE REFERENCES radiographs(id) ON DELETE CASCADE,
  annotations_json TEXT NOT NULL,
  annotated_image_path TEXT,
  annotated_image_data BLOB,
  annotated_mime_type TEXT,
  annotated_file_size INTEGER,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prescription_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  items_json TEXT NOT NULL,
  is_active INTEGER NOT NULL DEFAULT 1,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS prescriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  prescribed_at TEXT NOT NULL,
  notes TEXT,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_prescriptions_patient ON prescriptions (patient_id);

CREATE TABLE IF NOT EXISTS prescription_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prescription_id INTEGER NOT NULL REFERENCES prescriptions(id) ON DELETE CASCADE,
  medication TEXT NOT NULL,
  dosage TEXT,
  duration TEXT,
  instructions TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  treatment_plan_id INTEGER REFERENCES treatment_plans(id),
  issue_date TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('impayee', 'partielle', 'payee')),
  subtotal REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  total REAL NOT NULL DEFAULT 0,
  paid_amount REAL NOT NULL DEFAULT 0,
  notes TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_invoices_patient ON invoices (patient_id);
CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices (status);
CREATE INDEX IF NOT EXISTS idx_invoices_date ON invoices (issue_date);

CREATE TABLE IF NOT EXISTS invoice_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
  ccam_id INTEGER REFERENCES ccam_acts(id),
  description TEXT NOT NULL,
  quantity REAL NOT NULL DEFAULT 1,
  unit_price REAL NOT NULL DEFAULT 0,
  discount REAL NOT NULL DEFAULT 0,
  line_total REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  amount REAL NOT NULL,
  method TEXT NOT NULL CHECK (method IN ('especes', 'carte', 'virement', 'mobile_money')),
  paid_at TEXT NOT NULL,
  notes TEXT,
  created_by INTEGER REFERENCES users(id)
);

CREATE INDEX IF NOT EXISTS idx_payments_paid_at ON payments (paid_at);

CREATE TABLE IF NOT EXISTS receipts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number TEXT NOT NULL UNIQUE,
  payment_id INTEGER NOT NULL REFERENCES payments(id),
  invoice_id INTEGER NOT NULL REFERENCES invoices(id),
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  issued_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  appointment_id INTEGER NOT NULL REFERENCES appointments(id) ON DELETE CASCADE,
  patient_id INTEGER NOT NULL REFERENCES patients(id),
  channel TEXT NOT NULL CHECK (channel IN ('in_app', 'email', 'sms')),
  offset_hours INTEGER NOT NULL,
  status TEXT NOT NULL,
  scheduled_for TEXT,
  sent_at TEXT,
  error TEXT,
  payload TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_reminders_appointment ON reminders (appointment_id, offset_hours, channel);
CREATE INDEX IF NOT EXISTS idx_reminders_status ON reminders (status);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER REFERENCES users(id),
  title TEXT NOT NULL,
  body TEXT,
  link TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications (user_id, read_at);

CREATE TABLE IF NOT EXISTS outbound_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  channel TEXT NOT NULL,
  recipient TEXT,
  subject TEXT,
  body TEXT,
  status TEXT NOT NULL,
  error TEXT,
  created_at TEXT NOT NULL
);

-- Photos buccales cliniques (images stockées en BLOB dans la base, jamais sur le disque éphémère)
CREATE TABLE IF NOT EXISTS clinical_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  category TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'avant',
  taken_at TEXT NOT NULL,
  teeth TEXT,
  notes TEXT,
  mime_type TEXT NOT NULL,
  original_name TEXT,
  size_bytes INTEGER NOT NULL,
  image_data BLOB NOT NULL,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_clinical_photos_patient ON clinical_photos (patient_id, taken_at);

-- Schéma dentaire FDI : état et note clinique par dent (11–48)
CREATE TABLE IF NOT EXISTS tooth_records (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES patients(id) ON DELETE CASCADE,
  tooth_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'saine',
  note TEXT DEFAULT '',
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(patient_id, tooth_number)
);

CREATE INDEX IF NOT EXISTS idx_tooth_records_patient ON tooth_records (patient_id);

-- Registre des reçus : liste indépendante des fiches patients (aucune clé étrangère vers patients)
CREATE TABLE IF NOT EXISTS receipt_ledger (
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
);

CREATE INDEX IF NOT EXISTS idx_receipt_ledger_date ON receipt_ledger (receipt_date);
CREATE UNIQUE INDEX IF NOT EXISTS idx_receipt_ledger_dedupe ON receipt_ledger (receipt_number, patient_name, receipt_date);

-- Reçus privés des autres années : table autonome, unique par année.
CREATE TABLE IF NOT EXISTS receipt_ledger_years (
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
CREATE UNIQUE INDEX IF NOT EXISTS idx_receipt_ledger_years_dedupe ON receipt_ledger_years (category, receipt_number, patient_name, receipt_date);
