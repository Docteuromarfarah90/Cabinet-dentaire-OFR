'use strict';

// Pour ajouter une année, ajouter une entrée dans OTHER_YEARS.
// Les reçus 2026 restent dans receipt_ledger ; les autres années sont dans receipt_ledger_years.
const OTHER_YEARS = [
  { year: 2025, color: '#166534', soft: '#dcfce7' },
  { year: 2024, color: '#1d4ed8', soft: '#dbeafe' },
];

const SECTIONS = [
  {
    key: 'nouveau', year: 2026, path: '/recus',
    menu: 'Privé Garde-Côtes 2026', title: 'Privé Garde-Côtes 2026',
    heading: 'Nouveaux reçus enregistrés', label: 'Nouveaux reçus',
    theme: 'billing-garde', nav: 'nav-billing-purple', table: 'receipt_ledger',
    color: '#6d28d9', soft: '#f3e8ff', exportPrefix: 'registre-des-recus-',
  },
  {
    key: 'ancien', year: 2026, path: '/recus/anciens',
    menu: 'Privé Garde-Côtes 2026 (anciens)', title: 'Privé Garde-Côtes 2026 — Anciens reçus enregistrés',
    heading: 'Anciens reçus enregistrés', label: 'Anciens reçus',
    theme: 'ledger-old', nav: 'nav-billing-old', table: 'receipt_ledger',
    color: '#854d0e', soft: '#fef9c3', exportPrefix: 'prive-garde-cotes-anciens-',
  },
  ...OTHER_YEARS.map(({ year, color, soft }) => ({
    key: String(year), year, path: '/recus/' + year,
    menu: 'Privé Garde-Côtes ' + year, title: 'Privé Garde-Côtes ' + year,
    heading: 'Reçus enregistrés ' + year, label: 'Privé Garde-Côtes ' + year,
    theme: 'ledger-year', nav: 'nav-ledger-year', table: 'receipt_ledger_years',
    color, soft, exportPrefix: 'prive-garde-cotes-' + year + '-',
  })),
];

function getSection(key) {
  return SECTIONS.find((s) => s.key === key) || null;
}

const YEARS = [...new Set(SECTIONS.map((s) => s.year))].sort((a, b) => b - a);

module.exports = { SECTIONS, YEARS, OTHER_YEARS, getSection };
