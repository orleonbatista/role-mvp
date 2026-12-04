# Cognito Essentials (10 mil usuários ativos/mês grátis). Login com Google atrás de chave:
# o client secret do Google vem do Parameter Store e acaba no estado do Terraform (limitação do provider).
# JWKS buscado no apply e passado à Lambda da API, que está numa VPC sem internet.

terraform {
  required_providers {
    aws    = { source = "hashicorp/aws", version = "~> 6.0" }
    random = { source = "hashicorp/random", version = "~> 3.7" }
    http   = { source = "hashicorp/http", version = "~> 3.4" }
  }
}

data "aws_region" "this" {}

locals {
  name = "${var.project}-${var.env}"
}

resource "random_id" "domain" {
  byte_length = 3
}

resource "aws_cognito_user_pool" "this" {
  name                     = local.name
  user_pool_tier           = "ESSENTIALS"
  deletion_protection      = var.deletion_protection ? "ACTIVE" : "INACTIVE"
  username_attributes      = ["email"]
  auto_verified_attributes = ["email"]
  mfa_configuration        = "OFF"

  account_recovery_setting {
    recovery_mechanism {
      name     = "verified_email"
      priority = 1
    }
  }

  password_policy {
    minimum_length                   = 10
    require_lowercase                = true
    require_numbers                  = true
    require_symbols                  = false
    require_uppercase                = false
    temporary_password_validity_days = 3
  }

  email_configuration {
    email_sending_account = "COGNITO_DEFAULT" # cota baixa, mas grátis; SES na produção
  }
}

resource "aws_cognito_user_pool_domain" "this" {
  domain                = "${local.name}-${random_id.domain.hex}" # precisa ser único na região
  user_pool_id          = aws_cognito_user_pool.this.id
  managed_login_version = 2
}

data "aws_ssm_parameter" "google_client_id" {
  count = var.enable_google ? 1 : 0
  name  = "/${var.project}/${var.env}/secrets/google_oauth_client_id"
}

data "aws_ssm_parameter" "google_client_secret" {
  count           = var.enable_google ? 1 : 0
  name            = "/${var.project}/${var.env}/secrets/google_oauth_client_secret"
  with_decryption = true
}

resource "aws_cognito_identity_provider" "google" {
  count         = var.enable_google ? 1 : 0
  user_pool_id  = aws_cognito_user_pool.this.id
  provider_name = "Google"
  provider_type = "Google"
  provider_details = {
    client_id        = data.aws_ssm_parameter.google_client_id[0].value
    client_secret    = data.aws_ssm_parameter.google_client_secret[0].value
    authorize_scopes = "openid email profile"
  }
  attribute_mapping = {
    email    = "email"
    name     = "name"
    picture  = "picture"
    username = "sub"
  }
}

resource "aws_cognito_user_pool_client" "app" {
  name                                 = "${local.name}-app"
  user_pool_id                         = aws_cognito_user_pool.this.id
  generate_secret                      = false # app público (PWA, iOS, Android) com PKCE
  allowed_oauth_flows_user_pool_client = true
  allowed_oauth_flows                  = ["code"]
  allowed_oauth_scopes                 = ["openid", "email", "profile"]
  callback_urls                        = var.callback_urls
  logout_urls                          = var.callback_urls
  supported_identity_providers         = var.enable_google ? ["COGNITO", "Google"] : ["COGNITO"]
  explicit_auth_flows                  = ["ALLOW_USER_SRP_AUTH", "ALLOW_REFRESH_TOKEN_AUTH"]
  prevent_user_existence_errors        = "ENABLED"
  enable_token_revocation              = true
  access_token_validity                = 60
  id_token_validity                    = 60
  refresh_token_validity               = 30
  token_validity_units {
    access_token  = "minutes"
    id_token      = "minutes"
    refresh_token = "days"
  }
  depends_on = [aws_cognito_identity_provider.google]
}

data "http" "jwks" {
  url = "https://cognito-idp.${data.aws_region.this.region}.amazonaws.com/${aws_cognito_user_pool.this.id}/.well-known/jwks.json"
}

variable "project" { type = string }
variable "env" { type = string }
variable "callback_urls" { type = list(string) }

variable "enable_google" {
  description = "Exige os parâmetros google_oauth_client_id/secret no Parameter Store (make secrets)"
  type        = bool
  default     = false
}

variable "deletion_protection" {
  type    = bool
  default = false
}

output "user_pool_id" { value = aws_cognito_user_pool.this.id }
output "client_id" { value = aws_cognito_user_pool_client.app.id }
output "issuer" { value = "https://cognito-idp.${data.aws_region.this.region}.amazonaws.com/${aws_cognito_user_pool.this.id}" }
output "jwks" { value = data.http.jwks.response_body }
output "hosted_domain" { value = "${aws_cognito_user_pool_domain.this.domain}.auth.${data.aws_region.this.region}.amazoncognito.com" }
