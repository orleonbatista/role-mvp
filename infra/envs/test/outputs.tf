output "url" {
  description = "Endereço do app (CloudFront)"
  value       = "https://${module.web.domain}"
}

output "distribution_id" { value = module.web.distribution_id }
output "site_bucket" { value = module.web.site_bucket }
output "media_bucket" { value = module.data.media_bucket }
output "api_function" { value = module.api.function_name }
output "ai_function" { value = module.workers.ai_function_name }
output "worker_function" { value = module.workers.worker_function_name }
output "table" { value = module.data.table_name }
output "db_identifier" { value = module.data.db_identifier }
output "db_endpoint" { value = module.data.db_endpoint }
output "cognito_user_pool_id" { value = module.auth.user_pool_id }
output "cognito_client_id" { value = module.auth.client_id }
output "cognito_domain" { value = module.auth.hosted_domain }
output "dashboard" { value = module.observability.dashboard_name }
