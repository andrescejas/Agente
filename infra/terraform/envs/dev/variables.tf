variable "project_id" {
  description = "ID del proyecto GCP para dev (ej. agente-dev-xxxx)"
  type        = string
}

variable "region" {
  description = "Región primaria GCP (us-central1 = Tier 1 con capa Always Free de Cloud Run)"
  type        = string
  default     = "us-central1"
}

variable "vertex_location" {
  description = "Región de Vertex AI para Gemini (global para modelos Gemini 3.x)"
  type        = string
  default     = "global"
}

variable "vertex_model" {
  description = "Modelo Gemini en Vertex AI"
  type        = string
  default     = "gemini-3.5-flash-lite"
}

variable "image_uri" {
  description = "URI de la imagen Docker en Artifact Registry (inicialmente puede ser placeholder hasta primer build)"
  type        = string
  default     = "us-docker.pkg.dev/cloudrun/container/hello"
}
