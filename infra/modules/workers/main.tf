# Fora da VPC (têm internet):
#   ai     : IA síncrona (resumo, escolher, pedido) atrás do CloudFront em /ai/*.
#            Busca dados chamando a Lambda da API por Invoke (de fora pra dentro), nunca o contrário.
#   worker : acordado pelo DynamoDB Streams (jobs lentos, Google Places, push, eventos).
# Chaves dos LLMs, Places e push ficam no Parameter Store em /<project>/<env>/secrets/*,
# criadas pelo `make secrets` FORA do Terraform (sobrevivem ao destroy, não vão pro estado).

terraform {
  required_providers {
    aws     = { source = "hashicorp/aws", version = "~> 6.0" }
    archive = { source = "hashicorp/archive", version = "~> 2.7" }
  }
}

data "aws_caller_identity" "me" {}
data "aws_region" "this" {}

locals {
  prefix      = "${var.project}-${var.env}"
  acct        = data.aws_caller_identity.me.account_id
  region      = data.aws_region.this.region
  secrets_arn = "arn:aws:ssm:${local.region}:${local.acct}:parameter/${var.project}/${var.env}/secrets/*"
  common_env = {
    ENV            = var.env
    TABLE          = var.table_name
    SECRETS_PATH   = "/${var.project}/${var.env}/secrets/"
    API_FUNCTION   = var.api_function_name
    ORIGIN_VERIFY  = var.origin_verify
    MEDIA_BUCKET   = var.media_bucket
    GOOGLE_TTL_DAY = tostring(var.google_cache_ttl_days)
    DAILY_AI_LIMIT = tostring(var.daily_ai_limit)
  }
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

# ---------------------------------------------------------------- IA (síncrona)
data "archive_file" "ai" {
  type        = "zip"
  source_dir  = var.ai_source_dir
  output_path = "${path.root}/.build/${local.prefix}-ai.zip"
}

resource "aws_iam_role" "ai" {
  name               = "${local.prefix}-ai"
  assume_role_policy = data.aws_iam_policy_document.trust.json
}

resource "aws_cloudwatch_log_group" "ai" {
  name              = "/aws/lambda/${local.prefix}-ai"
  retention_in_days = var.log_retention_days
}

data "aws_iam_policy_document" "ai" {
  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.ai.arn}:*"]
  }
  statement {
    sid       = "Secrets"
    actions   = ["ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath"]
    resources = [local.secrets_arn, "arn:aws:ssm:${local.region}:${local.acct}:parameter/${var.project}/${var.env}/secrets", "arn:aws:ssm:${local.region}:${local.acct}:parameter/${var.project}/${var.env}/config/*"]
  }
  statement {
    sid       = "CacheERateLimit"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem"]
    resources = [var.table_arn]
  }
  statement {
    sid       = "DadosViaApi"
    actions   = ["lambda:InvokeFunction"]
    resources = [var.api_function_arn]
  }
}

resource "aws_iam_role_policy" "ai" {
  role   = aws_iam_role.ai.id
  policy = data.aws_iam_policy_document.ai.json
}

resource "aws_lambda_function" "ai" {
  function_name                  = "${local.prefix}-ai"
  role                           = aws_iam_role.ai.arn
  runtime                        = "nodejs24.x"
  architectures                  = ["arm64"]
  handler                        = "index.handler"
  filename                       = data.archive_file.ai.output_path
  source_code_hash               = data.archive_file.ai.output_base64sha256
  memory_size                    = 512
  timeout                        = 45 # IA com fallback entre provedores; o CloudFront espera até 50 s
  reserved_concurrent_executions = var.ai_reserved_concurrency
  environment { variables = merge(local.common_env, { NODE_OPTIONS = "--enable-source-maps --disable-warning=ExperimentalWarning", AI_MAX_INFLIGHT = tostring(var.ai_max_inflight) }) }
  logging_config {
    log_format            = "JSON"
    application_log_level = "INFO"
    system_log_level      = "WARN"
  }
  tags       = { kill = "true" }
  depends_on = [aws_cloudwatch_log_group.ai]
}

resource "aws_lambda_function_url" "ai" {
  function_name      = aws_lambda_function.ai.function_name
  authorization_type = "NONE" # x-origin-verify checado no código
  invoke_mode        = "BUFFERED"
}

# ---------------------------------------------------------------- worker (Streams)
data "archive_file" "worker" {
  type        = "zip"
  source_dir  = var.worker_source_dir
  output_path = "${path.root}/.build/${local.prefix}-worker.zip"
}

resource "aws_iam_role" "worker" {
  name               = "${local.prefix}-worker"
  assume_role_policy = data.aws_iam_policy_document.trust.json
}

resource "aws_cloudwatch_log_group" "worker" {
  name              = "/aws/lambda/${local.prefix}-worker"
  retention_in_days = var.log_retention_days
}

resource "aws_sqs_queue" "worker_dlq" {
  name                      = "${local.prefix}-worker-dlq"
  message_retention_seconds = 1209600
  sqs_managed_sse_enabled   = true
}

data "aws_iam_policy_document" "worker" {
  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.worker.arn}:*"]
  }
  statement {
    sid       = "Stream"
    actions   = ["dynamodb:GetRecords", "dynamodb:GetShardIterator", "dynamodb:DescribeStream", "dynamodb:ListStreams"]
    resources = [var.table_stream_arn]
  }
  statement {
    sid       = "Table"
    actions   = ["dynamodb:GetItem", "dynamodb:PutItem", "dynamodb:UpdateItem", "dynamodb:Query"]
    resources = [var.table_arn]
  }
  statement {
    sid       = "Secrets"
    actions   = ["ssm:GetParameter", "ssm:GetParameters", "ssm:GetParametersByPath"]
    resources = [local.secrets_arn, "arn:aws:ssm:${local.region}:${local.acct}:parameter/${var.project}/${var.env}/secrets"]
  }
  statement {
    sid       = "Push"
    actions   = ["sns:Publish", "sns:CreatePlatformEndpoint", "sns:SetEndpointAttributes", "sns:DeleteEndpoint"]
    resources = ["*"]
  }
  statement {
    sid       = "Media"
    actions   = ["s3:GetObject", "s3:PutObject"]
    resources = ["${var.media_bucket_arn}/*"]
  }
  statement {
    sid       = "DadosViaApi"
    actions   = ["lambda:InvokeFunction"]
    resources = [var.api_function_arn]
  }
  statement {
    sid       = "Dlq"
    actions   = ["sqs:SendMessage"]
    resources = [aws_sqs_queue.worker_dlq.arn]
  }
}

resource "aws_iam_role_policy" "worker" {
  role   = aws_iam_role.worker.id
  policy = data.aws_iam_policy_document.worker.json
}

resource "aws_lambda_function" "worker" {
  function_name    = "${local.prefix}-worker"
  role             = aws_iam_role.worker.arn
  runtime          = "nodejs24.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.worker.output_path
  source_code_hash = data.archive_file.worker.output_base64sha256
  memory_size      = 256
  timeout          = 60
  environment { variables = local.common_env }
  logging_config {
    log_format            = "JSON"
    application_log_level = "INFO"
    system_log_level      = "WARN"
  }
  tags       = { kill = "true" }
  depends_on = [aws_cloudwatch_log_group.worker]
}

# Só itens novos de job/evento acordam o worker (filtro no Streams: não paga invocação à toa).
resource "aws_lambda_event_source_mapping" "stream" {
  event_source_arn                   = var.table_stream_arn
  function_name                      = aws_lambda_function.worker.arn
  starting_position                  = "LATEST"
  batch_size                         = 10
  maximum_batching_window_in_seconds = 1
  maximum_retry_attempts             = 3
  bisect_batch_on_function_error     = true
  function_response_types            = ["ReportBatchItemFailures"]

  destination_config {
    on_failure { destination_arn = aws_sqs_queue.worker_dlq.arn }
  }

  filter_criteria {
    filter {
      pattern = jsonencode({
        eventName = ["INSERT"]
        dynamodb  = { NewImage = { pk = { S = [{ prefix = "JOB#" }, { prefix = "EVT#" }] } } }
      })
    }
  }
}
