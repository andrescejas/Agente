import {
  createLegalArTenantConfig,
  LEGAL_PRACTICE_AREAS_AR,
  type LegalPracticeAreaAr,
} from '@agente/shared';
import { applicationDefault, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

function parseAreas(raw: string | undefined): LegalPracticeAreaAr[] {
  if (!raw) return ['laboral', 'familia', 'sucesiones', 'accidentes'];
  const validSet = new Set<string>(LEGAL_PRACTICE_AREAS_AR);
  const parsed = raw
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter((s): s is LegalPracticeAreaAr => validSet.has(s));
  return parsed.length > 0 ? parsed : ['laboral', 'familia'];
}

async function main() {
  const projectId = process.env.GCP_PROJECT_ID;
  const tenantId = process.env.PILOT_TENANT_ID ?? 'estudio_piloto_1';
  const displayName = process.env.PILOT_DISPLAY_NAME ?? 'Estudio Jurídico Piloto';
  const phoneNumberId = process.env.PILOT_PHONE_NUMBER_ID;
  const urgentAlertContact = process.env.PILOT_URGENT_CONTACT;
  const bookingMode = process.env.PILOT_BOOKING_MODE === 'direct' ? 'direct' : 'pre_booking';

  if (!projectId) {
    throw new Error('Falta GCP_PROJECT_ID en las variables de entorno.');
  }
  if (!phoneNumberId) {
    throw new Error('Falta PILOT_PHONE_NUMBER_ID (el Phone Number ID de Meta Developers).');
  }

  if (getApps().length === 0) {
    initializeApp({ credential: applicationDefault(), projectId });
  }
  const db = getFirestore();
  db.settings({ ignoreUndefinedProperties: true });

  const tenantConfig = createLegalArTenantConfig({
    tenantId,
    displayName,
    acceptedAreas: parseAreas(process.env.PILOT_ACCEPTED_AREAS),
    bookingMode,
    handoffDelaySec: 0, // En piloto con número dedicado responde al instante (tras debounce 8s)
    urgentAlertContact,
  });

  await db.collection('tenants').doc(tenantId).set(tenantConfig);
  await db.collection('channelRoutes').doc(`wa_${phoneNumberId}`).set({
    channelKey: `wa_${phoneNumberId}`,
    tenantId,
    phoneNumberId,
    active: true,
    updatedAtIso: new Date().toISOString(),
  });

  console.log(`Tenant piloto creado/actualizado: ${tenantId} (${displayName})`);
  console.log(`Ruta WhatsApp activa: channelRoutes/wa_${phoneNumberId} -> ${tenantId}`);
  console.log(`Áreas aceptadas: ${parseAreas(process.env.PILOT_ACCEPTED_AREAS).join(', ')}`);

  // Opcional: crear usuario administrador en Firebase Auth y asignar custom claims { tenantId, role }
  const adminEmail = process.env.PILOT_ADMIN_EMAIL;
  const adminPassword = process.env.PILOT_ADMIN_PASSWORD;
  if (adminEmail) {
    const auth = getAuth();
    let uid: string;
    try {
      const existing = await auth.getUserByEmail(adminEmail);
      uid = existing.uid;
      console.log(`Usuario Firebase Auth existente: ${adminEmail} (uid: ${uid})`);
    } catch {
      if (!adminPassword || adminPassword.length < 6) {
        throw new Error('PILOT_ADMIN_PASSWORD (mínimo 6 caracteres) es obligatorio para crear usuario nuevo.');
      }
      const created = await auth.createUser({
        email: adminEmail,
        password: adminPassword,
        displayName,
      });
      uid = created.uid;
      console.log(`Usuario Firebase Auth creado: ${adminEmail} (uid: ${uid})`);
    }
    await auth.setCustomUserClaims(uid, { tenantId, role: 'admin' });
    console.log(`Custom claims asignados -> { tenantId: "${tenantId}", role: "admin" }`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
