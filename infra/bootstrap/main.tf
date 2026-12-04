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
  # bucket e região entram no init (-backend-config); o bucket foi criado fora, pelo AWS MCP, e é importado abaixo
  backend "s3" {
    key          = "bootstrap/terraform.tfstate"
    encrypt      = true
    use_lockfile = true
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

data "aws_ssm_parameter" "alert_emails" {
  name = "/${var.project}/bootstrap/alert_emails" # fora do repositório; criado pelo AWS MCP
}

locals {
  tags   = { project = var.project, managed_by = "terraform", stack = "bootstrap" }
  acct   = data.aws_caller_identity.me.account_id
  emails = length(var.alert_emails) > 0 ? var.alert_emails : split(",", nonsensitive(data.aws_ssm_parameter.alert_emails.value))
  # GitHub emite sub legado ou imutável (repos criados após 15/07/2026 levam os IDs numéricos)
  # só a main (dispatch/push) e PRs do próprio repo; PR de fork não recebe token
  github_repo_ids = var.github_repo == "" ? [] : [
    var.github_repo,
    "${split("/", var.github_repo)[0]}@${var.github_owner_id}/${split("/", var.github_repo)[1]}@${var.github_repo_id}",
  ]
  github_subs = flatten([for r in local.github_repo_ids : ["repo:${r}:ref:refs/heads/main", "repo:${r}:pull_request"]])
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
      values   = local.github_subs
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

# ---------------------------------------------------------------- adoção do que o AWS MCP criou
import {
  to = aws_s3_bucket.state
  id = "${var.project}-tfstate-160767497099"
}
import {
  to = aws_s3_bucket_versioning.state
  id = "${var.project}-tfstate-160767497099"
}
import {
  to = aws_s3_bucket_server_side_encryption_configuration.state
  id = "${var.project}-tfstate-160767497099"
}
import {
  to = aws_s3_bucket_public_access_block.state
  id = "${var.project}-tfstate-160767497099"
}
import {
  to = aws_iam_openid_connect_provider.github[0]
  id = "arn:aws:iam::160767497099:oidc-provider/token.actions.githubusercontent.com"
}
import {
  to = aws_iam_role.deploy[0]
  id = "${var.project}-deploy"
}
import {
  to = aws_iam_role_policy_attachment.deploy_admin[0]
  id = "${var.project}-deploy/arn:aws:iam::aws:policy/AdministratorAccess"
}
