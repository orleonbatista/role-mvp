variable "project" { type = string }
variable "env" { type = string }
variable "source_dir" { type = string }
variable "subnet_ids" { type = list(string) }
variable "sg_id" { type = string }
variable "db_endpoint" { type = string }
variable "db_port" { type = number }
variable "db_name" { type = string }
variable "db_resource_id" { type = string }
variable "table_name" { type = string }
variable "table_arn" { type = string }
variable "media_bucket" { type = string }
variable "media_bucket_arn" { type = string }
variable "cognito_jwks" { type = string }
variable "cognito_issuer" { type = string }

variable "origin_verify" {
  type      = string
  sensitive = true
}

variable "db_user" {
  description = "Usuário do Postgres com GRANT rds_iam (criado pela migração)"
  type        = string
  default     = "role_app"
}

variable "memory_mb" {
  type    = number
  default = 512
}

variable "log_retention_days" {
  type    = number
  default = 7
}

variable "extra_env" {
  type    = map(string)
  default = {}
}

output "function_name" { value = aws_lambda_function.this.function_name }
output "function_arn" { value = aws_lambda_function.this.arn }
output "url_domain" { value = replace(replace(aws_lambda_function_url.this.function_url, "https://", ""), "/", "") }
output "log_group" { value = aws_cloudwatch_log_group.this.name }

variable "ipv6" {
  description = "Lambda com IPv6 (precisa das sub-redes em pilha dupla)"
  type        = bool
  default     = true
}
variable "db_master_user" {
  type    = string
  default = "role_admin"
}
variable "allowed_origins" {
  type    = string
  default = "https://orleonbatista.github.io,http://localhost:5173,http://localhost:4173"
}
variable "tick_enabled" {
  type    = bool
  default = true
}
variable "reserved_concurrency" {
  type    = number
  default = -1
}
