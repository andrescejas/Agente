output "api_url" {
  description = "URL base del API público"
  value       = google_cloud_run_v2_service.api.uri
}

output "whatsapp_webhook_url" {
  description = "Callback URL para pegar en Meta for Developers"
  value       = "${google_cloud_run_v2_service.api.uri}/webhooks/whatsapp"
}

output "worker_url" {
  description = "URL del Worker privado (solo invocable con OIDC)"
  value       = google_cloud_run_v2_service.worker.uri
}

output "artifact_registry_repo" {
  description = "Repositorio Docker en Artifact Registry"
  value       = "${var.region}-docker.pkg.dev/${var.project_id}/${google_artifact_registry_repository.docker.repository_id}"
}
