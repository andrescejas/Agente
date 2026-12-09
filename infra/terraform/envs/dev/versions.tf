terraform {
  required_version = ">= 1.6.0"

  required_providers {
    google = {
      source  = "hashicorp/google"
      version = "~> 6.0"
    }
  }

  # Activar cuando tengas el bucket GCS de tfstate (patrón Mens):
  # backend "gcs" {
  #   bucket = "agente-dev-tfstate"
  #   prefix = "envs/dev"
  # }
}

provider "google" {
  project = var.project_id
  region  = var.region
}
