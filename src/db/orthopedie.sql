-- Tables du module Orthopédie (Docteur Barkat), séparées des dossiers dentaires.
CREATE TABLE IF NOT EXISTS ortho_patients (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  file_number TEXT NOT NULL UNIQUE,
  first_name TEXT NOT NULL,
  last_name TEXT NOT NULL,
  birth_date TEXT,
  sex TEXT,
  phone_country_code TEXT NOT NULL DEFAULT '+253',
  phone_number TEXT DEFAULT '',
  address TEXT DEFAULT '',
  profession TEXT DEFAULT '',
  history TEXT DEFAULT '',
  diagnosis TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ortho_consultations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES ortho_patients(id) ON DELETE CASCADE,
  consulted_at TEXT NOT NULL,
  motif TEXT DEFAULT '',
  examen TEXT DEFAULT '',
  diagnostic TEXT DEFAULT '',
  traitement TEXT DEFAULT '',
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ortho_consultations_patient ON ortho_consultations (patient_id, consulted_at);
CREATE TABLE IF NOT EXISTS ortho_appointments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES ortho_patients(id) ON DELETE CASCADE,
  start_at TEXT NOT NULL,
  duration_min INTEGER NOT NULL DEFAULT 30,
  type TEXT NOT NULL DEFAULT 'consultation' CHECK (type IN ('consultation', 'chirurgie', 'controle')),
  status TEXT NOT NULL DEFAULT 'planifie',
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_ortho_appointments_start ON ortho_appointments (start_at);
CREATE TABLE IF NOT EXISTS ortho_prescriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES ortho_patients(id) ON DELETE CASCADE,
  prescribed_at TEXT NOT NULL,
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ortho_prescription_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prescription_id INTEGER NOT NULL REFERENCES ortho_prescriptions(id) ON DELETE CASCADE,
  medication TEXT NOT NULL,
  dosage TEXT DEFAULT '',
  duration TEXT DEFAULT '',
  instructions TEXT DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS ortho_invoices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patient_id INTEGER NOT NULL REFERENCES ortho_patients(id) ON DELETE CASCADE,
  number TEXT NOT NULL UNIQUE,
  invoice_date TEXT NOT NULL,
  description TEXT DEFAULT '',
  amount_djf INTEGER NOT NULL DEFAULT 0,
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ortho_payments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  invoice_id INTEGER NOT NULL REFERENCES ortho_invoices(id) ON DELETE CASCADE,
  paid_at TEXT NOT NULL,
  amount_djf INTEGER NOT NULL DEFAULT 0,
  method TEXT DEFAULT 'especes',
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL
);
