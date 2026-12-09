# Historia E3-S1 — Módulos Terraform `dev` en `southamerica-east1`

**Épica:** E3 — Infraestructura GCP  
**Estado:** `backlog`

## Objetivo
Como tech lead, necesito aprovisionar con Terraform el ambiente `dev` en `southamerica-east1` replicando Mens y agregando `Cloud Tasks` y permisos de `Vertex AI`.

## Criterios de Aceptación (AC)
1. Estructura `infra/terraform/modules/` (`cloud_run`, `cloud_tasks`, `firestore`, `secrets`, `iam`) + `infra/terraform/envs/dev/`.
2. Habilita APIs necesarias en GCP (`run`, `cloudtasks`, `firestore`, `aiplatform`, `secretmanager`, `cloudbuild`, `artifactregistry`).
3. Provisiona 2 servicios Cloud Run (`agente-api` público y `agente-worker` privado sin acceso no autenticado), Service Account dedicado para Cloud Tasks con `roles/run.invoker` solo sobre `agente-worker`, y cola Cloud Tasks `conversation-turns` en `southamerica-east1`.
4. Otorga `roles/aiplatform.user` al Service Account de `agente-worker` para invocar Vertex AI Gemini.
5. `terraform fmt -check` y `terraform validate` pasan sin errores (o documentación exacta de variables `terraform.tfvars.example`).
