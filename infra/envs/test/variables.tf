variable "project" {
  type    = string
  default = "role"
}

variable "env" {
  type    = string
  default = "test"
}

variable "region" {
  type    = string
  default = "us-east-2" # SCP da organização libera só us-east-2
}

variable "vpc_cidr" {
  type    = string
  default = "10.20.0.0/16"
}

# ---------------------------------------------------------------- chaves de fase (teste = tudo desligado)
variable "enable_nat" {
  description = "Liga quando algo dentro da VPC precisar de internet. Cobra por hora e por GB"
  type        = bool
  default     = false
}

variable "enable_flow_logs" {
  type    = bool
  default = false
}

variable "rds_multi_az" {
  description = "Primeiro usuário pagante ou SLA"
  type        = bool
  default     = false
}

variable "rds_read_replica" {
  type    = bool
  default = false
}

variable "dynamo_billing_mode" {
  description = "PROVISIONED cabe no Always Free; PAY_PER_REQUEST quando o tráfego oscilar muito"
  type        = string
  default     = "PROVISIONED"
}

variable "dynamo_capacity" {
  type    = number
  default = 5
}

variable "db_instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "api_memory_mb" {
  type    = number
  default = 512
}

variable "enable_google_login" {
  description = "Exige google_oauth_client_id/secret no Parameter Store (make secrets)"
  type        = bool
  default     = false
}

variable "google_cache_ttl_days" {
  description = "Teste: pode guardar. Produção: respeitar os termos do Google"
  type        = number
  default     = 30
}

variable "daily_ai_limit" {
  type    = number
  default = 30
}

# ---------------------------------------------------------------- destroy/apply
variable "deletion_protection" {
  description = "false no teste: destroy limpo, buckets com force_destroy"
  type        = bool
  default     = false
}

variable "final_snapshot_name" {
  description = "Preenchido pelo `make down KEEP=1`"
  type        = string
  default     = ""
}

variable "restore_snapshot_id" {
  description = "Preenchido pelo `make up RESTORE=<snapshot>`"
  type        = string
  default     = ""
}

variable "extra_callback_urls" {
  description = "Callbacks extras do login (dev local, esquemas dos apps nativos)"
  type        = list(string)
  default     = ["http://localhost:5173/auth/callback"]
}

# Concorrência reservada por função: isola a API (rápida) da IA (lenta). -1 = sem reserva.
# Só dá pra reservar com a cota da conta acima de 100 (pedido de 10 -> 1000 aberto em 04/12).
# Atenção: o freio zera a concorrência; um apply durante o freio devolve estes valores.
variable "api_reserved_concurrency" {
  type    = number
  default = -1
}
variable "ai_reserved_concurrency" {
  type    = number
  default = -1
}
