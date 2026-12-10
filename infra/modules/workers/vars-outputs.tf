variable "project" { type = string }
variable "env" { type = string }
variable "ai_source_dir" { type = string }
variable "worker_source_dir" { type = string }
variable "table_name" { type = string }
variable "table_arn" { type = string }
variable "table_stream_arn" { type = string }
variable "media_bucket" { type = string }
variable "media_bucket_arn" { type = string }
variable "api_function_name" { type = string }
variable "api_function_arn" { type = string }

variable "origin_verify" {
  type      = string
  sensitive = true
}

variable "google_cache_ttl_days" {
  description = "Teste: guarda o cache do Google. Produção: respeitar os termos (só place_id; lat/lng até 30 dias)"
  type        = number
  default     = 30
}

variable "daily_ai_limit" {
  description = "Chamadas de IA por aparelho por dia (rate limit no DynamoDB)"
  type        = number
  default     = 30
}

variable "log_retention_days" {
  type    = number
  default = 7
}

output "ai_function_name" { value = aws_lambda_function.ai.function_name }
output "ai_url_domain" { value = replace(replace(aws_lambda_function_url.ai.function_url, "https://", ""), "/", "") }
output "worker_function_name" { value = aws_lambda_function.worker.function_name }
output "worker_dlq_name" { value = aws_sqs_queue.worker_dlq.name }
output "log_groups" { value = [aws_cloudwatch_log_group.ai.name, aws_cloudwatch_log_group.worker.name] }
variable "ai_reserved_concurrency" {
  type    = number
  default = -1
}

variable "ai_max_inflight" {
  description = "Chamadas de IA simultâneas na conta (semáforo no DynamoDB). 0 desliga."
  type        = number
  default     = 3
}
