'use strict';

const config = require('../config');

function buildOpenApiSpec() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'API Cabinet dentaire — Dr Omar Farah Robleh',
      version: '1.0.0',
      description:
        'API REST JSON pour le cabinet dentaire. Conçue pour les intégrations et les Raccourcis Siri sur iPhone (lecture des rendez-vous du jour, création de rendez-vous à la voix). Authentification par jeton API.',
    },
    servers: [{ url: config.appUrl, description: 'Instance du cabinet' }],
    tags: [
      { name: 'Agenda', description: 'Rendez-vous du cabinet' },
      { name: 'Patients', description: 'Recherche de patients' },
      { name: 'Statistiques', description: 'Indicateurs du jour' },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'API token',
          description: 'Jeton défini dans API_TOKEN. En-tête : Authorization: Bearer <token>',
        },
        apiKeyAuth: {
          type: 'apiKey',
          in: 'header',
          name: 'X-API-Key',
          description: 'Même jeton que API_TOKEN, transmis dans X-API-Key.',
        },
      },
      schemas: {
        Error: {
          type: 'object',
          properties: {
            error: { type: 'string' },
            message: { type: 'string' },
            details: { type: 'array', items: { type: 'string' } },
          },
        },
        PatientSummary: {
          type: 'object',
          properties: {
            id: { type: 'integer' },
            file_number: { type: 'string' },
            full_name: { type: 'string' },
            first_name: { type: 'string' },
            last_name: { type: 'string' },
            phone: { type: 'string' },
            email: { type: 'string' },
          },
        },
        Appointment: {
          type: 'object',
          properties: {
            id: { type: 'integer' },
            patient: { $ref: '#/components/schemas/PatientSummary' },
            start_at: { type: 'string', format: 'date-time' },
            end_at: { type: 'string', format: 'date-time' },
            start_local: { type: 'string' },
            end_local: { type: 'string' },
            type: { type: 'string', enum: ['consultation', 'urgence', 'controle', 'chirurgie'] },
            type_label: { type: 'string' },
            status: { type: 'string', enum: ['planifie', 'confirme', 'honore', 'annule', 'absent'] },
            status_label: { type: 'string' },
            title: { type: 'string' },
            motif: { type: 'string' },
            notes: { type: 'string' },
            spoken_summary: { type: 'string', description: 'Phrase prête à être lue par Siri' },
          },
        },
        AppointmentCreate: {
          type: 'object',
          required: ['patient_id', 'start_at', 'end_at'],
          properties: {
            patient_id: { type: 'integer', example: 1 },
            start_at: { type: 'string', example: '2026-12-26T09:00' },
            end_at: { type: 'string', example: '2026-12-26T09:30' },
            type: { type: 'string', enum: ['consultation', 'urgence', 'controle', 'chirurgie'], default: 'consultation' },
            status: { type: 'string', enum: ['planifie', 'confirme', 'honore', 'annule', 'absent'], default: 'planifie' },
            title: { type: 'string', example: 'Contrôle semestriel' },
            motif: { type: 'string' },
            notes: { type: 'string' },
            force: { type: 'boolean', description: 'Créer malgré un conflit de créneau' },
          },
        },
      },
      responses: {
        Unauthorized: {
          description: 'Jeton manquant ou invalide',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
        },
        TooManyRequests: {
          description: 'Limite de débit atteinte',
          headers: {
            'RateLimit-Limit': { schema: { type: 'integer' } },
            'RateLimit-Remaining': { schema: { type: 'integer' } },
            'RateLimit-Reset': { schema: { type: 'integer' } },
            'Retry-After': { schema: { type: 'integer' } },
          },
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } },
        },
      },
    },
    security: [{ bearerAuth: [] }, { apiKeyAuth: [] }],
    paths: {
      '/api/agenda/today': {
        get: {
          tags: ['Agenda'],
          summary: 'Rendez-vous du jour',
          description: 'Liste les rendez-vous du jour avec le patient, les horaires, le type, le statut et le motif.',
          responses: {
            200: {
              description: 'Liste du jour',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      date: { type: 'string' },
                      timezone: { type: 'string' },
                      appointments: { type: 'array', items: { $ref: '#/components/schemas/Appointment' } },
                    },
                  },
                },
              },
            },
            401: { $ref: '#/components/responses/Unauthorized' },
            429: { $ref: '#/components/responses/TooManyRequests' },
          },
        },
      },
      '/api/agenda/upcoming': {
        get: {
          tags: ['Agenda'],
          summary: 'Prochains rendez-vous',
          parameters: [
            { name: 'days', in: 'query', schema: { type: 'integer', default: 7, minimum: 1, maximum: 90 } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 20, minimum: 1, maximum: 100 } },
          ],
          responses: {
            200: {
              description: 'Prochains rendez-vous',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      appointments: { type: 'array', items: { $ref: '#/components/schemas/Appointment' } },
                    },
                  },
                },
              },
            },
            401: { $ref: '#/components/responses/Unauthorized' },
            429: { $ref: '#/components/responses/TooManyRequests' },
          },
        },
      },
      '/api/appointments': {
        post: {
          tags: ['Agenda'],
          summary: 'Créer un rendez-vous',
          description:
            'Valide les champs, détecte les conflits de créneau, crée le rendez-vous et déclenche la synchronisation iCloud / Google si elle est configurée.',
          requestBody: {
            required: true,
            content: { 'application/json': { schema: { $ref: '#/components/schemas/AppointmentCreate' } } },
          },
          responses: {
            201: {
              description: 'Rendez-vous créé',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      ok: { type: 'boolean' },
                      appointment: { $ref: '#/components/schemas/Appointment' },
                    },
                  },
                },
              },
            },
            400: { description: 'Champs invalides', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } },
            401: { $ref: '#/components/responses/Unauthorized' },
            404: { description: 'Patient introuvable' },
            409: { description: 'Conflit de créneau' },
            429: { $ref: '#/components/responses/TooManyRequests' },
          },
        },
      },
      '/api/patients/search': {
        get: {
          tags: ['Patients'],
          summary: 'Recherche rapide de patients',
          parameters: [{ name: 'q', in: 'query', required: true, schema: { type: 'string' }, description: 'Nom, prénom, téléphone ou e-mail' }],
          responses: {
            200: {
              description: 'Résultats',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      query: { type: 'string' },
                      patients: { type: 'array', items: { $ref: '#/components/schemas/PatientSummary' } },
                    },
                  },
                },
              },
            },
            401: { $ref: '#/components/responses/Unauthorized' },
            429: { $ref: '#/components/responses/TooManyRequests' },
          },
        },
      },
      '/api/stats/today': {
        get: {
          tags: ['Statistiques'],
          summary: 'Statistiques du jour',
          responses: {
            200: {
              description: 'Indicateurs du jour',
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      date: { type: 'string' },
                      appointments: { type: 'object' },
                      new_patients: { type: 'integer' },
                      cash_total: { type: 'number' },
                      spoken_summary: { type: 'string' },
                    },
                  },
                },
              },
            },
            401: { $ref: '#/components/responses/Unauthorized' },
            429: { $ref: '#/components/responses/TooManyRequests' },
          },
        },
      },
    },
  };
}

module.exports = { buildOpenApiSpec };
