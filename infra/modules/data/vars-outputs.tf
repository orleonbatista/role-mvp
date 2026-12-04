variable "project" { type = string }
variable "env" { type = string }
variable "data_subnet_ids" { type = list(string) }
variable "db_sg_id" { type = string }

variable "pg_major" {
  type    = string
  default = "16"
}

variable "instance_class" {
  type    = string
  default = "db.t4g.micro"
}

variable "storage_gb" {
  type    = number
  default = 20
}

variable "db_name" {
  type    = string
  default = "roleapp" # "role" é palavra reservada no Postgres
}

variable "master_password_version" {
  description = "Incrementar gira a senha mestre (write-only)"
  type        = number
  default     = 1
}

variable "multi_az" {
  type    = bool
  default = false
}

variable "read_replica" {
  type    = bool
  default = false
}

variable "backup_retention_days" {
  description = "Backup automático cabe no espaço grátis igual ao tamanho do banco"
  type        = number
  default     = 1
}

variable "deletion_protection" {
  type    = bool
  default = false
}

variable "final_snapshot_name" {
  description = "Vazio = destroy sem snapshot. O `make down` preenche com um nome datado"
  type        = string
  default     = ""
}

variable "restore_snapshot_id" {
  description = "Snapshot para recriar o banco no `make up RESTORE=...`"
  type        = string
  default     = ""
}

variable "dynamo_billing_mode" {
  type    = string
  default = "PROVISIONED"
  validation {
    condition     = contains(["PROVISIONED", "PAY_PER_REQUEST"], var.dynamo_billing_mode)
    error_message = "PROVISIONED ou PAY_PER_REQUEST."
  }
}

variable "dynamo_rcu" {
  type    = number
  default = 5
}

variable "dynamo_wcu" {
  type    = number
  default = 5
}

variable "dynamo_pitr" {
  type    = bool
  default = false
}

variable "force_destroy" {
  type    = bool
  default = true
}

variable "cors_origins" {
  type    = list(string)
  default = ["*"]
}

output "db_endpoint" { value = aws_db_instance.this.address }
output "db_port" { value = aws_db_instance.this.port }
output "db_name" { value = aws_db_instance.this.db_name }
output "db_resource_id" { value = aws_db_instance.this.resource_id }
output "db_identifier" { value = aws_db_instance.this.identifier }
output "table_name" { value = aws_dynamodb_table.app.name }
output "table_arn" { value = aws_dynamodb_table.app.arn }
output "table_stream_arn" { value = aws_dynamodb_table.app.stream_arn }
output "media_bucket" { value = aws_s3_bucket.media.bucket }
output "media_bucket_arn" { value = aws_s3_bucket.media.arn }
output "media_bucket_regional_domain" { value = aws_s3_bucket.media.bucket_regional_domain_name }
