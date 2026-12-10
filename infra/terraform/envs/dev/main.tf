locals {
  required_apis = [
    "run.googleapis.com",
    "cloudtasks.googleapis.com",
    "firestore.googleapis.com",
    "aiplatform.googleapis.com",
    "secretmanager.googleapis.com",
    "cloudbuild.googleapis.com",
    "artifactregistry.googleapis.com",
    "iam.googleapis.com",
  ]

  secret_names = [
    "whatsapp-verify-token",
    "whatsapp-app-secret",
    "whatsapp-access-token",
    "google-oauth-client-id",
    "google-oauth-client-secret",
  ]
}

# 1. Habilitar APIs GCP
resource "google_project_service" "apis" {
  for_each           = toset(local.required_apis)
  service            = each.value
  disable_on_destroy = false
}

# 2. Artifact Registry para imágenes Docker (limpieza automática para quedar < 0.5 GB gratis)
resource "google_artifact_registry_repository" "docker" {
  location      = var.region
  repository_id = "agente"
  format        = "DOCKER"

  cleanup_policies {
    id     = "keep-latest-2"
    action = "KEEP"
    most_recent_versions {
      keep_count = 2
    }
  }

  depends_on = [google_project_service.apis]
}

# 3. Cloud Firestore (Native Mode + PITR 7 días)
resource "google_firestore_database" "default" {
  name                              = "(default)"
  location_id                       = var.region
  type                              = "FIRESTORE_NATIVE"
  point_in_time_recovery_enablement = "POINT_IN_TIME_RECOVERY_ENABLED"
  depends_on                        = [google_project_service.apis]
}

# 4. Secret Manager (contenedores de secretos; las versiones se cargan vía gcloud)
resource "google_secret_manager_secret" "secrets" {
  for_each  = toset(local.secret_names)
  secret_id = each.value

  replication {
    auto {}
  }

  depends_on = [google_project_service.apis]
}

# 5. Service Accounts con principio de mínimo privilegio
resource "google_service_account" "api_sa" {
  account_id   = "agente-api-sa"
  display_name = "Agente Cloud Run API (Público)"
  depends_on   = [google_project_service.apis]
}

resource "google_service_account" "worker_sa" {
  account_id   = "agente-worker-sa"
  display_name = "Agente Cloud Run Worker (Privado OIDC)"
  depends_on   = [google_project_service.apis]
}

resource "google_service_account" "tasks_sa" {
  account_id   = "agente-tasks-sa"
  display_name = "Agente Cloud Tasks OIDC Invoker"
  depends_on   = [google_project_service.apis]
}

# Permisos API SA
resource "google_project_iam_member" "api_firestore" {
  project = var.project_id
  role    = "roles/datastore.user"
  member  = "serviceAccount:${google_service_account.api_sa.email}"
}

resource "google_project_iam_member" "api_secrets" {
  project = var.project_id
  role    = "roles/secretmanager.secretAccessor"
  member  = "serviceAccount:${google_service_account.api_sa.email}"
}

resource "google_project_iam_member" "api_tasks_enqueuer" {
  project = var.project_id
  role    = "roles/cloudtasks.enqueuer"
  member  = "serviceAccount:${google_service_account.api_sa.email}"
}

resource "google_service_account_iam_member" "api_act_as_tasks_sa" {
  service_account_id = google_service_account.tasks_sa.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.api_sa.email}"
}

# Permisos Worker SA
resource "google_project_iam_member" "worker_firestore" {
  project = var.project_id
  role    = "roles/datastore.user"
  member  = "serviceAccount:${google_service_account.worker_sa.email}"
}

resource "google_project_iam_member" "worker_secrets" {
  project = var.project_id
  role    = "roles/secretmanager.secretAccessor"
  member  = "serviceAccount:${google_service_account.worker_sa.email}"
}

resource "google_project_iam_member" "worker_vertex_ai" {
  project = var.project_id
  role    = "roles/aiplatform.user"
  member  = "serviceAccount:${google_service_account.worker_sa.email}"
}

# 6. Cola Cloud Tasks para debounce y timers
resource "google_cloud_tasks_queue" "conversation_turns" {
  name     = "conversation-turns"
  location = var.region

  rate_limits {
    max_dispatches_per_second = 10
    max_concurrent_dispatches = 20
  }

  retry_config {
    max_attempts = 5
    min_backoff  = "5s"
    max_backoff  = "60s"
  }

  depends_on = [google_project_service.apis]
}

# 7. Cloud Run #2: Worker Privado (OIDC)
resource "google_cloud_run_v2_service" "worker" {
  name     = "agente-worker"
  location = var.region
  ingress  = "INGRESS_TRAFFIC_ALL"

  template {
    service_account = google_service_account.worker_sa.email

    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }

    containers {
      image = var.image_uri

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
      }

      env {
        name  = "NODE_ENV"
        value = "production"
      }
      env {
        name  = "SERVICE_ROLE"
        value = "worker"
      }
      env {
        name  = "GCP_PROJECT_ID"
        value = var.project_id
      }
      env {
        name  = "GCP_LOCATION"
        value = var.region
      }
      env {
        name  = "VERTEX_LOCATION"
        value = var.vertex_location
      }
      env {
        name  = "VERTEX_MODEL"
        value = var.vertex_model
      }
    }
  }

  depends_on = [google_project_service.apis]
}

# Solo agente-tasks-sa puede invocar al Worker privado (NO allUsers)
resource "google_cloud_run_v2_service_iam_member" "worker_oidc_invoker" {
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.worker.name
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.tasks_sa.email}"
}

# 8. Cloud Run #1: API + Webhooks (Público)
resource "google_cloud_run_v2_service" "api" {
  name     = "agente-api"
  location = var.region
  ingress  = "INGRESS_TRAFFIC_ALL"

  template {
    service_account = google_service_account.api_sa.email

    scaling {
      min_instance_count = 0
      max_instance_count = 2
    }

    containers {
      image = var.image_uri

      resources {
        limits = {
          cpu    = "1"
          memory = "512Mi"
        }
      }

      env {
        name  = "NODE_ENV"
        value = "production"
      }
      env {
        name  = "SERVICE_ROLE"
        value = "api"
      }
      env {
        name  = "GCP_PROJECT_ID"
        value = var.project_id
      }
      env {
        name  = "GCP_LOCATION"
        value = var.region
      }
      env {
        name  = "CLOUD_TASKS_QUEUE"
        value = google_cloud_tasks_queue.conversation_turns.name
      }
      env {
        name  = "WORKER_BASE_URL"
        value = google_cloud_run_v2_service.worker.uri
      }
      env {
        name  = "WORKER_SERVICE_ACCOUNT_EMAIL"
        value = google_service_account.tasks_sa.email
      }
      env {
        name  = "CORS_ALLOWED_ORIGINS"
        value = "https://${var.project_id}.web.app,https://${var.project_id}.firebaseapp.com"
      }
    }
  }

  depends_on = [google_project_service.apis]
}

resource "google_cloud_run_v2_service_iam_member" "api_public" {
  project  = var.project_id
  location = var.region
  name     = google_cloud_run_v2_service.api.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}
