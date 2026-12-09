# Guía Rápida de Deploy — Piloto V1A (`dev` en `southamerica-east1`)

Comandos en **PowerShell (Windows)** para levantar el piloto y chatear en vivo desde WhatsApp.

## 1. Requisitos previos
- Proyecto GCP nuevo creado con Billing activo (ej. `agente-dev-1234`).
- `gcloud auth login` y `gcloud auth application-default login` ejecutados.
- App creada en Meta for Developers con producto **WhatsApp** (tienes `PHONE_NUMBER_ID`, `App Secret` y `Access Token`).

## 2. Aprovisionar infraestructura base con Terraform
```powershell
cd infra/terraform/envs/dev
Copy-Item terraform.tfvars.example terraform.tfvars
# Editar terraform.tfvars con tu project_id real
terraform init
terraform apply
```
Anota los outputs `whatsapp_webhook_url` y `artifact_registry_repo`.

## 3. Cargar secretos en Secret Manager
Reemplaza los valores reales antes de ejecutar (usamos `-NoNewline` para evitar `\r\n` de PowerShell que rompe HMAC y headers HTTP):
```powershell
$PROJECT = "tu-project-id"
$REGION = "southamerica-east1"

function Add-CleanSecret($name, $value) {
  $tmp = [System.IO.Path]::GetTempFileName()
  [System.IO.File]::WriteAllText($tmp, $value, [System.Text.UTF8Encoding]::new($false))
  gcloud secrets versions add $name --data-file=$tmp --project=$PROJECT
  Remove-Item $tmp -Force
}

Add-CleanSecret "whatsapp-verify-token" "mi-verify-token-secreto"
Add-CleanSecret "whatsapp-app-secret"   "tu-app-secret-de-meta"
Add-CleanSecret "whatsapp-access-token" "tu-system-user-token"
```
*(Si también conectas Google Calendar hoy, carga `google-oauth-client-id` y `google-oauth-client-secret` del mismo modo).*

## 4. Construir imagen Docker y desplegar API + Worker
Desde la raíz `d:\MisProyectos\Agente`:
```powershell
$IMAGE = "$REGION-docker.pkg.dev/$PROJECT/agente/backend:latest"
gcloud builds submit --tag $IMAGE --project=$PROJECT .

# Desplegar API público (webhooks + OAuth)
gcloud run deploy agente-api `
  --image=$IMAGE `
  --region=$REGION `
  --project=$PROJECT `
  --set-secrets="WHATSAPP_VERIFY_TOKEN=whatsapp-verify-token:latest,WHATSAPP_APP_SECRET=whatsapp-app-secret:latest,WHATSAPP_ACCESS_TOKEN=whatsapp-access-token:latest" `
  --quiet

# Desplegar Worker privado (OIDC)
gcloud run deploy agente-worker `
  --image=$IMAGE `
  --region=$REGION `
  --project=$PROJECT `
  --no-allow-unauthenticated `
  --set-secrets="WHATSAPP_ACCESS_TOKEN=whatsapp-access-token:latest" `
  --quiet
```

## 5. Desplegar reglas/índices de Firestore y Panel Frontend (Firebase)
```powershell
# Compilar frontend (crear antes frontend/.env con VITE_API_BASE_URL y claves de Firebase)
pnpm --filter @agente/frontend run build

# Desplegar firestore.rules, firestore.indexes.json y Hosting SPA
firebase deploy --only firestore,hosting --config infra/firebase/firebase.json --project=$PROJECT
```

## 6. Dar de alta el primer estudio jurídico piloto (Firestore + Login Auth)
```powershell
pnpm build
$env:GCP_PROJECT_ID = $PROJECT
$env:PILOT_TENANT_ID = "estudio_piloto_1"
$env:PILOT_DISPLAY_NAME = "Estudio Jurídico Piloto"
$env:PILOT_PHONE_NUMBER_ID = "TU_PHONE_NUMBER_ID_DE_META"
$env:PILOT_ACCEPTED_AREAS = "laboral,familia,sucesiones"
$env:PILOT_BOOKING_MODE = "pre_booking"
$env:PILOT_URGENT_CONTACT = "+54911XXXXXXXX"
$env:PILOT_ADMIN_EMAIL = "admin@estudio.com"
$env:PILOT_ADMIN_PASSWORD = "ClaveSegura123!"

pnpm --filter @agente/backend run seed:pilot
```

## 7. Conectar Webhook en Meta for Developers y probar
1. Ir a **WhatsApp → Configuration → Webhook → Edit**.
2. Pegar **Callback URL** (`whatsapp_webhook_url` de Terraform) y tu **Verify Token**.
3. En **Webhook fields**, suscribirse a **`messages`**.
4. Entrar al panel en `https://$PROJECT.web.app/login` con `admin@estudio.com` → **Configuración → Conectar Google Calendar**.
5. Enviar un mensaje (o nota de voz) desde tu celular al número de pruebas de Meta y observar los logs JSON en Cloud Logging (`agente-api` y `agente-worker`).
