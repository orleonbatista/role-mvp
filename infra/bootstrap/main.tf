# Bootstrap: o que sobrevive ao `make down`.
# - bucket do estado do Terraform (lock nativo do S3, sem DynamoDB)
# - bucket de backups (snapshots exportados, dumps)
# - papel de deploy do GitHub Actions via OIDC (sem chave longa)
# - guarda de custo: orçamentos, anomalia, alarme de fatura, freio automático
#
# Primeira execução usa estado local; `make bootstrap` migra o estado pro bucket criado aqui.

terraform {
  required_version = ">= 1.11.0"
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.0" }
    archive = { source = "hashicorp/archive", version = "~> 2.7" }
  }
}

provider "aws" {
  region = var.region
  default_tags { tags = local.tags }
}

# Métricas de faturamento (EstimatedCharges) só existem em us-east-1.
provider "aws" {
  alias  = "use1"
  region = "us-east-1"
  default_tags { tags = local.tags }
}

data "aws_caller_identity" "me" {}

locals {
  tags = { project = var.project, managed_by = "terraform", stack = "bootstrap" }
  acct = data.aws_caller_identity.me.account_id
}

# ---------------------------------------------------------------- estado
resource "aws_s3_bucket" "state" {
  bucket        = "${var.project}-tfstate-${local.acct}"
  force_destroy = false # o estado nunca some por acidente; `make nuke` cuida do fim do teste
}

resource "aws_s3_bucket_versioning" "state" {
  bucket = aws_s3_bucket.state.id
  versioning_configuration { status = "Enabled" }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    apply_server_side_encryption_by_default { sse_algorithm = "AES256" } # SSE-S3: grátis, sem KMS próprio
  }
}

resource "aws_s3_bucket_public_access_block" "state" {
  bucket                  = aws_s3_bucket.state.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "state" {
  bucket = aws_s3_bucket.state.id
  rule {
    id     = "versoes-antigas"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration { noncurrent_days = 30 }
  }
}

# ---------------------------------------------------------------- backups
resource "aws_s3_bucket" "backups" {
  bucket        = "${var.project}-backups-${local.acct}"
  force_destroy = true
}

resource "aws_s3_bucket_public_access_block" "backups" {
  bucket                  = aws_s3_bucket.backups.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_lifecycle_configuration" "backups" {
  bucket = aws_s3_bucket.backups.id
  rule {
    id     = "expira"
    status = "Enabled"
    filter {}
    expiration { days = var.backup_retention_days }
  }
}

# ---------------------------------------------------------------- deploy via GitHub OIDC
resource "aws_iam_openid_connect_provider" "github" {
  count          = var.github_repo == "" ? 0 : 1
  url            = "https://token.actions.githubusercontent.com"
  client_id_list = ["sts.amazonaws.com"]
}

data "aws_iam_policy_document" "deploy_trust" {
  statement {
    actions = ["sts:AssumeRoleWithWebIdentity"]
    principals {
      type        = "Federated"
      identifiers = aws_iam_openid_connect_provider.github[*].arn
    }
    condition {
      test     = "StringEquals"
      variable = "token.actions.githubusercontent.com:aud"
      values   = ["sts.amazonaws.com"]
    }
    condition {
      test     = "StringLike"
      variable = "token.actions.githubusercontent.com:sub"
      values   = ["repo:${var.github_repo}:*"]
    }
  }
}

resource "aws_iam_role" "deploy" {
  count                = var.github_repo == "" ? 0 : 1
  name                 = "${var.project}-deploy"
  assume_role_policy   = data.aws_iam_policy_document.deploy_trust.json
  max_session_duration = 3600
}

# Conta de teste descartável: admin no papel de deploy é pragmático.
# O freio aplica uma política Deny nesse papel quando o orçamento estoura.
resource "aws_iam_role_policy_attachment" "deploy_admin" {
  count      = var.github_repo == "" ? 0 : 1
  role       = aws_iam_role.deploy[0].name
  policy_arn = "arn:aws:iam::aws:policy/AdministratorAccess"
}
