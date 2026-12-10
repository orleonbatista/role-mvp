# Lambda da API: única Lambda dentro da VPC (sub-redes app, sg-api).
# Fala com RDS (autenticação IAM, sem senha), DynamoDB e S3 (endpoints de gateway) e, por IPv6 (Egress-only IGW),
# com SSM e as APIs externas (LLMs, Google, push, CEP). Roda o mesmo backend do PC (apps/api), empacotado em dist/.
# Exposta por Function URL atrás do CloudFront; a URL exige o cabeçalho secreto x-origin-verify,
# que só o CloudFront envia (OAC de Lambda exigiria hash do corpo em todo POST/PUT do cliente).
# Na escala, enable_fargate troca o runtime pelo ECS Fargate Spot + ALB com o mesmo código.

terraform {
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.0" }
    archive = { source = "hashicorp/archive", version = "~> 2.7" }
  }
}

data "aws_caller_identity" "me" {}
data "aws_region" "this" {}

locals {
  name = "${var.project}-${var.env}-api"
  acct = data.aws_caller_identity.me.account_id
}

data "archive_file" "code" {
  type        = "zip"
  source_dir  = var.source_dir
  output_path = "${path.root}/.build/${local.name}.zip"
}

data "aws_iam_policy_document" "trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "this" {
  name               = local.name
  assume_role_policy = data.aws_iam_policy_document.trust.json
}

# ENIs na VPC
resource "aws_iam_role_policy_attachment" "vpc" {
  role       = aws_iam_role.this.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaVPCAccessExecutionRole"
}

data "aws_iam_policy_document" "this" {
  statement {
    sid       = "Logs"
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.this.arn}:*"]
  }
  statement {
    sid       = "Dynamo"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:DeleteItem", "dynamodb:Query", "dynamodb:BatchGetItem", "dynamodb:BatchWriteItem", "dynamodb:TransactWriteItems", "dynamodb:ConditionCheckItem"]
    resources = [var.table_arn, "${var.table_arn}/index/*"]
  }
  statement {
    sid       = "MediaPresign"
    actions   = ["s3:PutObject", "s3:GetObject", "s3:DeleteObject"]
    resources = ["${var.media_bucket_arn}/*"]
  }
  statement {
    sid       = "Estado"
    actions   = ["ssm:GetParametersByPath", "ssm:GetParameter"]
    resources = ["arn:aws:ssm:${data.aws_region.this.region}:${local.acct}:parameter/${var.project}/${var.env}/*"]
  }
  statement {
    sid       = "MediaList"
    actions   = ["s3:ListBucket"]
    resources = [var.media_bucket_arn]
  }
  statement {
    sid       = "RdsIam"
    actions   = ["rds-db:connect"]
    resources = ["arn:aws:rds-db:${data.aws_region.this.region}:${local.acct}:dbuser:${var.db_resource_id}/${var.db_user}"]
  }
}

resource "aws_iam_role_policy" "this" {
  role   = aws_iam_role.this.id
  policy = data.aws_iam_policy_document.this.json
}

resource "aws_cloudwatch_log_group" "this" {
  name              = "/aws/lambda/${local.name}"
  retention_in_days = var.log_retention_days
}

resource "aws_lambda_function" "this" {
  function_name                  = local.name
  role                           = aws_iam_role.this.arn
  runtime                        = "nodejs22.x"
  architectures                  = ["arm64"]
  handler                        = "index.handler"
  filename                       = data.archive_file.code.output_path
  source_code_hash               = data.archive_file.code.output_base64sha256
  memory_size                    = var.memory_mb
  reserved_concurrent_executions = var.reserved_concurrency
  timeout                        = 45 # IA com fallback entre provedores; o CloudFront espera até 50 s

  vpc_config {
    subnet_ids                  = var.subnet_ids
    security_group_ids          = [var.sg_id]
    ipv6_allowed_for_dual_stack = var.ipv6
  }

  environment {
    variables = merge({
      ENV             = var.env
      DB_HOST         = var.db_endpoint
      DB_PORT         = tostring(var.db_port)
      DB_NAME         = var.db_name
      DB_USER         = var.db_user
      TABLE           = var.table_name
      MEDIA_BUCKET    = var.media_bucket
      ORIGIN_VERIFY   = var.origin_verify
      DB_MASTER_USER  = var.db_master_user
      ALLOWED_ORIGINS = var.allowed_origins
      COGNITO_JWKS    = var.cognito_jwks   # buscado no apply: a VPC não tem internet
      COGNITO_ISS     = var.cognito_issuer # valida iss + token_use; o pool tem um único client
      NODE_OPTIONS    = "--enable-source-maps --disable-warning=ExperimentalWarning"
    }, var.extra_env)
  }

  logging_config {
    log_format            = "JSON"
    application_log_level = "INFO"
    system_log_level      = "WARN"
  }

  tags = { kill = "true" } # o freio zera a concorrência

  depends_on = [aws_cloudwatch_log_group.this, aws_iam_role_policy_attachment.vpc]

  # ENIs da Lambda em VPC demoram a ser liberadas no destroy
  timeouts {
    delete = "45m"
  }
}

resource "aws_lambda_function_url" "this" {
  function_name      = aws_lambda_function.this.function_name
  authorization_type = "NONE" # protegido pelo x-origin-verify, checado no código
  invoke_mode        = "BUFFERED"
}

# Rotinas que no PC eram setInterval (prazo de votação, limpeza de dados do Google): a cada 5 min pelo Scheduler.
resource "aws_iam_role" "tick" {
  count = var.tick_enabled ? 1 : 0
  name  = "${local.name}-tick"
  assume_role_policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "sts:AssumeRole", Principal = { Service = "scheduler.amazonaws.com" }, Condition = { StringEquals = { "aws:SourceAccount" = local.acct } } }]
  })
}

resource "aws_iam_role_policy" "tick" {
  count = var.tick_enabled ? 1 : 0
  role  = aws_iam_role.tick[0].id
  policy = jsonencode({
    Version   = "2012-10-17"
    Statement = [{ Effect = "Allow", Action = "lambda:InvokeFunction", Resource = aws_lambda_function.this.arn }]
  })
}

resource "aws_scheduler_schedule" "tick" {
  count               = var.tick_enabled ? 1 : 0
  name                = "${local.name}-tick"
  schedule_expression = "rate(5 minutes)"
  flexible_time_window { mode = "OFF" }
  target {
    arn      = aws_lambda_function.this.arn
    role_arn = aws_iam_role.tick[0].arn
    input    = jsonencode({ action = "tick" })
    # Com a cota de 10 execuções, um tick pode tomar throttle: tenta de novo, mas sem passar do próximo tick.
    retry_policy {
      maximum_retry_attempts       = 2
      maximum_event_age_in_seconds = 240
    }
  }
}
