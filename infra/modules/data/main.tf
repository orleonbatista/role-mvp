# Dados:
#   RDS Postgres (sub-rede de dados, só acessível pelo sg-api), autenticação IAM pra app,
#     senha mestre write-only (não vai pro estado) guardada num SecureString pra administração.
#   DynamoDB tabela única: placar, sessões, jobs, eventos, cache do Google (TTL), rate limit.
#     PROVISIONED 5/5 por padrão: o Always Free cobre 25 RCU/25 WCU provisionados; sob demanda não é grátis.
#     Streams ligado (NEW_IMAGE) pra acordar os workers de fora da VPC.

terraform {
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.0" }
    random = { source = "hashicorp/random", version = "~> 3.7" }
  }
}

locals {
  name = "${var.project}-${var.env}"
}

# ---------------------------------------------------------------- RDS
resource "aws_db_subnet_group" "this" {
  name       = local.name
  subnet_ids = var.data_subnet_ids
}

resource "aws_db_parameter_group" "this" {
  name   = "${local.name}-pg${var.pg_major}"
  family = "postgres${var.pg_major}"

  # o RDS devolve este parâmetro como pending-reboot (valor 1 já é o padrão do PG16, origem "system"); com o padrão
  # do Terraform (immediate) todo plan mostrava a mesma troca e nunca convergia
  parameter {
    name         = "rds.force_ssl"
    value        = "1"
    apply_method = "pending-reboot"
  }
  parameter {
    name  = "log_min_duration_statement"
    value = "500" # loga só consulta lenta: log é custo
  }
}

ephemeral "random_password" "master" {
  length           = 32
  override_special = "!#%*-_=+"
}

resource "aws_db_instance" "this" {
  identifier     = local.name
  engine         = "postgres"
  engine_version = var.pg_major
  instance_class = var.instance_class

  allocated_storage     = var.storage_gb
  max_allocated_storage = var.storage_gb # sem autoscaling de disco no teste
  storage_type          = "gp3"
  storage_encrypted     = true # chave gerenciada pela AWS (aws/rds)

  db_name  = var.db_name
  username = "role_admin"
  # write-only: a senha não fica no estado do Terraform
  password_wo         = ephemeral.random_password.master.result
  password_wo_version = var.master_password_version

  iam_database_authentication_enabled = true
  db_subnet_group_name                = aws_db_subnet_group.this.name
  vpc_security_group_ids              = [var.db_sg_id]
  parameter_group_name                = aws_db_parameter_group.this.name
  publicly_accessible                 = false
  multi_az                            = var.multi_az

  backup_retention_period      = var.backup_retention_days
  copy_tags_to_snapshot        = true
  auto_minor_version_upgrade   = true
  performance_insights_enabled = false
  monitoring_interval          = 0

  deletion_protection       = var.deletion_protection
  skip_final_snapshot       = var.final_snapshot_name == ""
  final_snapshot_identifier = var.final_snapshot_name == "" ? null : var.final_snapshot_name
  snapshot_identifier       = var.restore_snapshot_id == "" ? null : var.restore_snapshot_id

  apply_immediately = true

  lifecycle {
    ignore_changes = [snapshot_identifier]
  }
}

# Senha mestre pra administração: mesmo valor efêmero, gravado write-only no SSM.
resource "aws_ssm_parameter" "master_password" {
  name             = "/${var.project}/${var.env}/db/master_password"
  type             = "SecureString"
  value_wo         = ephemeral.random_password.master.result
  value_wo_version = var.master_password_version
  description      = "Senha mestre do RDS (só administração; a app entra por IAM)"
}

resource "aws_db_instance" "replica" {
  count               = var.read_replica ? 1 : 0
  identifier          = "${local.name}-replica"
  replicate_source_db = aws_db_instance.this.identifier
  instance_class      = var.instance_class
  storage_encrypted   = true
  skip_final_snapshot = true
  publicly_accessible = false
  apply_immediately   = true
}

# ---------------------------------------------------------------- DynamoDB
resource "aws_dynamodb_table" "app" {
  name         = "${local.name}-app"
  billing_mode = var.dynamo_billing_mode
  hash_key     = "pk"
  range_key    = "sk"

  read_capacity  = var.dynamo_billing_mode == "PROVISIONED" ? var.dynamo_rcu : null
  write_capacity = var.dynamo_billing_mode == "PROVISIONED" ? var.dynamo_wcu : null

  attribute {
    name = "pk"
    type = "S"
  }
  attribute {
    name = "sk"
    type = "S"
  }

  ttl {
    attribute_name = "ttl"
    enabled        = true
  }

  stream_enabled   = true
  stream_view_type = "NEW_IMAGE"

  point_in_time_recovery {
    enabled = var.dynamo_pitr # cobra por GB; desligado no teste
  }

  deletion_protection_enabled = var.deletion_protection
}

# ---------------------------------------------------------------- S3 de mídia
resource "aws_s3_bucket" "media" {
  bucket_prefix = "${local.name}-media-"
  force_destroy = var.force_destroy
}

resource "aws_s3_bucket_public_access_block" "media" {
  bucket                  = aws_s3_bucket.media.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "media" {
  bucket = aws_s3_bucket.media.id
  rule { object_ownership = "BucketOwnerEnforced" }
}

resource "aws_s3_bucket_cors_configuration" "media" {
  bucket = aws_s3_bucket.media.id
  cors_rule {
    allowed_methods = ["PUT"]
    allowed_origins = var.cors_origins
    allowed_headers = ["*"]
    max_age_seconds = 3600
  }
}

resource "aws_s3_bucket_lifecycle_configuration" "media" {
  bucket = aws_s3_bucket.media.id
  rule {
    id     = "uploads-pendentes"
    status = "Enabled"
    filter { prefix = "tmp/" }
    expiration { days = 1 }
  }
  rule {
    id     = "multipart-abandonado"
    status = "Enabled"
    filter {}
    abort_incomplete_multipart_upload { days_after_initiation = 1 }
  }
}
