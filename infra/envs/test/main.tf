# Ambiente de teste: liga os módulos. Chaves de fase em test.tfvars.
# Backend parcial: bucket e região entram no `make init` (vêm do output do bootstrap).

terraform {
  required_version = ">= 1.11.0"
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.0" }
    random  = { source = "hashicorp/random", version = "~> 3.7" }
    archive = { source = "hashicorp/archive", version = "~> 2.7" }
    http    = { source = "hashicorp/http", version = "~> 3.4" }
  }
  backend "s3" {
    key          = "envs/test/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
  }
}

provider "aws" {
  region = var.region
  default_tags {
    tags = { project = var.project, env = var.env, managed_by = "terraform", stack = "env" }
  }
}

locals {
  lambda_src = "${path.module}/../../../apps/api"
}

# Segredo compartilhado entre CloudFront e as Function URLs.
resource "random_password" "origin_verify" {
  length  = 40
  special = false
}

module "network" {
  source           = "../../modules/network"
  project          = var.project
  env              = var.env
  cidr             = var.vpc_cidr
  enable_nat       = var.enable_nat
  enable_flow_logs = var.enable_flow_logs
}

module "data" {
  source              = "../../modules/data"
  project             = var.project
  env                 = var.env
  data_subnet_ids     = module.network.data_subnet_ids
  db_sg_id            = module.network.db_sg_id
  instance_class      = var.db_instance_class
  multi_az            = var.rds_multi_az
  read_replica        = var.rds_read_replica
  deletion_protection = var.deletion_protection
  final_snapshot_name = var.final_snapshot_name
  restore_snapshot_id = var.restore_snapshot_id
  dynamo_billing_mode = var.dynamo_billing_mode
  dynamo_rcu          = var.dynamo_capacity
  dynamo_wcu          = var.dynamo_capacity
  force_destroy       = !var.deletion_protection
}

module "auth" {
  source              = "../../modules/auth"
  project             = var.project
  env                 = var.env
  enable_google       = var.enable_google_login
  deletion_protection = var.deletion_protection
  callback_urls       = concat(["https://${module.web.domain}/auth/callback"], var.extra_callback_urls)
}

module "api" {
  source               = "../../modules/api"
  project              = var.project
  env                  = var.env
  source_dir           = "${local.lambda_src}/dist/lambda-api" # npm run build:lambda (o CI faz antes do terraform)
  subnet_ids           = module.network.app_subnet_ids
  sg_id                = module.network.api_sg_id
  db_endpoint          = module.data.db_endpoint
  db_port              = module.data.db_port
  db_name              = module.data.db_name
  db_resource_id       = module.data.db_resource_id
  table_name           = module.data.table_name
  table_arn            = module.data.table_arn
  media_bucket         = module.data.media_bucket
  media_bucket_arn     = module.data.media_bucket_arn
  cognito_jwks         = module.auth.jwks
  cognito_issuer       = module.auth.issuer
  origin_verify        = random_password.origin_verify.result
  memory_mb            = var.api_memory_mb
  reserved_concurrency = var.api_reserved_concurrency
}

module "workers" {
  source                  = "../../modules/workers"
  project                 = var.project
  env                     = var.env
  ai_source_dir           = "${local.lambda_src}/dist/lambda-ai"
  worker_source_dir       = "${local.lambda_src}/lambda-worker"
  table_name              = module.data.table_name
  table_arn               = module.data.table_arn
  table_stream_arn        = module.data.table_stream_arn
  media_bucket            = module.data.media_bucket
  media_bucket_arn        = module.data.media_bucket_arn
  api_function_name       = module.api.function_name
  ai_reserved_concurrency = var.ai_reserved_concurrency
  ai_max_inflight         = var.ai_max_inflight
  api_function_arn        = module.api.function_arn
  origin_verify           = random_password.origin_verify.result
  google_cache_ttl_days   = var.google_cache_ttl_days
  daily_ai_limit          = var.daily_ai_limit
}

module "web" {
  source                       = "../../modules/web"
  project                      = var.project
  env                          = var.env
  api_url_domain               = module.api.url_domain
  ai_url_domain                = module.workers.ai_url_domain
  media_bucket                 = module.data.media_bucket
  media_bucket_arn             = module.data.media_bucket_arn
  media_bucket_regional_domain = module.data.media_bucket_regional_domain
  origin_verify                = random_password.origin_verify.result
  force_destroy                = !var.deletion_protection
}

# Guarda da cota de concorrência: a AWS exige 100 execuções livres na conta, então reservar com a cota baixa
# quebra o apply no meio. Aqui o plan já falha, com a conta explicada.
data "aws_servicequotas_service_quota" "lambda_concurrency" {
  service_code = "lambda"
  quota_code   = "L-B99A9384" # Concurrent executions
}

locals {
  lambda_reserved_total = sum([for v in [var.api_reserved_concurrency, var.ai_reserved_concurrency] : max(v, 0)])
}

resource "terraform_data" "lambda_concurrency_guard" {
  input = local.lambda_reserved_total
  lifecycle {
    precondition {
      # Sem reserva (tudo -1) sempre passa; com reserva, precisa sobrar 100 livres na conta.
      condition     = local.lambda_reserved_total == 0 || local.lambda_reserved_total <= data.aws_servicequotas_service_quota.lambda_concurrency.value - 100
      error_message = "Reserva de concorrência de ${local.lambda_reserved_total} não cabe: a cota de Lambda da conta é ${data.aws_servicequotas_service_quota.lambda_concurrency.value} e a AWS exige 100 livres. Deixe api_reserved_concurrency e ai_reserved_concurrency em -1 até a cota subir."
    }
  }
}

module "observability" {
  source             = "../../modules/observability"
  project            = var.project
  env                = var.env
  lambda_functions   = [module.api.function_name, module.workers.ai_function_name, module.workers.worker_function_name]
  log_groups         = concat([module.api.log_group], module.workers.log_groups)
  table_name         = module.data.table_name
  dlq_name           = module.workers.worker_dlq_name
  db_identifier      = module.data.db_identifier
  dynamo_provisioned = var.dynamo_billing_mode == "PROVISIONED"
  dynamo_capacity    = var.dynamo_capacity

  # painel de saúde e consultas salvas (docs/operacao/painel.md)
  api_log_group              = module.api.log_group
  cloudfront_distribution_id = module.web.distribution_id
}
