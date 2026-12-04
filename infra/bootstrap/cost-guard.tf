# Guarda de custo em 4 camadas.
#   1. Orçamentos: conta (com ação) e por serviço (sem ação, grátis)
#   2. Cost Anomaly Detection por serviço
#   3. Alarme de fatura estimada (us-east-1). Os alarmes de USO ficam no ambiente (modules/observability)
#   4. Freio: SNS "freio" -> Lambda que zera a concorrência das Lambdas com a tag kill=true
#      + ação de orçamento que aplica Deny no papel de deploy

# ---------------------------------------------------------------- tópicos
resource "aws_sns_topic" "alerts" {
  name = "${var.project}-alertas"
}

resource "aws_sns_topic" "freio" {
  name = "${var.project}-freio"
}

resource "aws_sns_topic_subscription" "alerts_email" {
  for_each  = toset(local.emails)
  topic_arn = aws_sns_topic.alerts.arn
  protocol  = "email"
  endpoint  = each.value
}

resource "aws_sns_topic_subscription" "freio_email" {
  for_each  = toset(local.emails)
  topic_arn = aws_sns_topic.freio.arn
  protocol  = "email"
  endpoint  = each.value
}

# Budgets e Cost Anomaly publicam nos tópicos.
data "aws_iam_policy_document" "topic_publish" {
  for_each = { alerts = aws_sns_topic.alerts.arn, freio = aws_sns_topic.freio.arn }
  statement {
    sid       = "BudgetsAndAnomaly"
    actions   = ["SNS:Publish"]
    resources = [each.value]
    principals {
      type        = "Service"
      identifiers = ["budgets.amazonaws.com", "costalerts.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.acct]
    }
  }
  statement {
    sid       = "CloudWatchAlarms"
    actions   = ["SNS:Publish"]
    resources = [each.value]
    principals {
      type        = "Service"
      identifiers = ["cloudwatch.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "aws:SourceAccount"
      values   = [local.acct]
    }
  }
}

resource "aws_sns_topic_policy" "alerts" {
  arn    = aws_sns_topic.alerts.arn
  policy = data.aws_iam_policy_document.topic_publish["alerts"].json
}

resource "aws_sns_topic_policy" "freio" {
  arn    = aws_sns_topic.freio.arn
  policy = data.aws_iam_policy_document.topic_publish["freio"].json
}

# ---------------------------------------------------------------- 1. orçamentos
# Conta inteira, SEM descontar crédito: mostra o consumo real mesmo com a fatura em zero.
resource "aws_budgets_budget" "account" {
  name         = "${var.project}-conta"
  budget_type  = "COST"
  limit_amount = tostring(var.monthly_budget_usd)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_types {
    include_credit = false
    include_refund = false
  }

  # Qualquer centavo: avisa no primeiro gasto real.
  notification {
    comparison_operator       = "GREATER_THAN"
    threshold                 = 0.01
    threshold_type            = "ABSOLUTE_VALUE"
    notification_type         = "ACTUAL"
    subscriber_sns_topic_arns = [aws_sns_topic.alerts.arn]
  }
  notification {
    comparison_operator       = "GREATER_THAN"
    threshold                 = 50
    threshold_type            = "PERCENTAGE"
    notification_type         = "ACTUAL"
    subscriber_sns_topic_arns = [aws_sns_topic.alerts.arn]
  }
  notification {
    comparison_operator       = "GREATER_THAN"
    threshold                 = 100
    threshold_type            = "PERCENTAGE"
    notification_type         = "FORECASTED"
    subscriber_sns_topic_arns = [aws_sns_topic.alerts.arn]
  }
  # 100% real: aciona o freio.
  notification {
    comparison_operator       = "GREATER_THAN"
    threshold                 = 100
    threshold_type            = "PERCENTAGE"
    notification_type         = "ACTUAL"
    subscriber_sns_topic_arns = [aws_sns_topic.freio.arn]
  }
}

# Por serviço: sem ação, então grátis. Nome exato do serviço como aparece no Cost Explorer.
resource "aws_budgets_budget" "service" {
  for_each     = var.service_budgets_usd
  name         = "${var.project}-${replace(lower(each.key), "/[^a-z0-9]+/", "-")}"
  budget_type  = "COST"
  limit_amount = tostring(each.value)
  limit_unit   = "USD"
  time_unit    = "MONTHLY"

  cost_types {
    include_credit = false
    include_refund = false
  }

  cost_filter {
    name   = "Service"
    values = [each.key]
  }

  notification {
    comparison_operator       = "GREATER_THAN"
    threshold                 = 80
    threshold_type            = "PERCENTAGE"
    notification_type         = "ACTUAL"
    subscriber_sns_topic_arns = [aws_sns_topic.alerts.arn]
  }
}

# Ação de orçamento (1 das 2 grátis): aplica Deny de criação no papel de deploy ao estourar 100%.
data "aws_iam_policy_document" "deny_provision" {
  statement {
    sid         = "FreioDeCusto"
    effect      = "Deny"
    not_actions = ["iam:Get*", "iam:List*", "s3:Get*", "s3:List*", "sts:GetCallerIdentity", "budgets:View*", "ce:Get*", "logs:Get*", "logs:Describe*", "cloudwatch:Get*", "cloudwatch:Describe*", "cloudwatch:List*"]
    resources   = ["*"]
  }
}

resource "aws_iam_policy" "deny_provision" {
  name   = "${var.project}-freio-deny"
  policy = data.aws_iam_policy_document.deny_provision.json
}

data "aws_iam_policy_document" "budgets_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["budgets.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "budgets_action" {
  count              = var.github_repo == "" ? 0 : 1
  name               = "${var.project}-budgets-action"
  assume_role_policy = data.aws_iam_policy_document.budgets_trust.json
}

resource "aws_iam_role_policy_attachment" "budgets_action" {
  count      = var.github_repo == "" ? 0 : 1
  role       = aws_iam_role.budgets_action[0].name
  policy_arn = "arn:aws:iam::aws:policy/AWSBudgetsActionsWithAWSResourceControlAccess"
}

resource "aws_budgets_budget_action" "deny_deploy" {
  count              = var.github_repo == "" ? 0 : 1
  budget_name        = aws_budgets_budget.account.name
  action_type        = "APPLY_IAM_POLICY"
  approval_model     = "AUTOMATIC"
  notification_type  = "ACTUAL"
  execution_role_arn = aws_iam_role.budgets_action[0].arn

  action_threshold {
    action_threshold_type  = "PERCENTAGE"
    action_threshold_value = 100
  }

  definition {
    iam_action_definition {
      policy_arn = aws_iam_policy.deny_provision.arn
      roles      = [aws_iam_role.deploy[0].name]
    }
  }

  subscriber {
    address           = aws_sns_topic.freio.arn
    subscription_type = "SNS"
  }
}

# ---------------------------------------------------------------- 2. anomalia
resource "aws_ce_anomaly_monitor" "services" {
  name              = "${var.project}-servicos"
  monitor_type      = "DIMENSIONAL"
  monitor_dimension = "SERVICE"
}

resource "aws_ce_anomaly_subscription" "immediate" {
  name             = "${var.project}-anomalia"
  frequency        = "IMMEDIATE" # SNS exige IMMEDIATE
  monitor_arn_list = [aws_ce_anomaly_monitor.services.arn]

  subscriber {
    type    = "SNS"
    address = aws_sns_topic.alerts.arn
  }

  threshold_expression {
    dimension {
      key           = "ANOMALY_TOTAL_IMPACT_ABSOLUTE"
      match_options = ["GREATER_THAN_OR_EQUAL"]
      values        = [tostring(var.anomaly_impact_usd)]
    }
  }

  depends_on = [aws_sns_topic_policy.alerts]
}

# ---------------------------------------------------------------- 3. fatura estimada (us-east-1)
# Pré-requisito manual: Billing > Preferências > "Receber alertas de faturamento".
resource "aws_sns_topic" "billing_use1" {
  count    = var.enable_billing_alarm ? 1 : 0
  provider = aws.use1
  name     = "${var.project}-fatura"
}

resource "aws_sns_topic_subscription" "billing_email" {
  provider  = aws.use1
  for_each  = var.enable_billing_alarm ? toset(local.emails) : toset([])
  topic_arn = aws_sns_topic.billing_use1[0].arn
  protocol  = "email"
  endpoint  = each.value
}

resource "aws_cloudwatch_metric_alarm" "estimated_charges" {
  count               = var.enable_billing_alarm ? 1 : 0
  provider            = aws.use1
  alarm_name          = "${var.project}-fatura-estimada"
  alarm_description   = "Fatura estimada do mês acima de US$ ${var.estimated_charges_alarm_usd}"
  namespace           = "AWS/Billing"
  metric_name         = "EstimatedCharges"
  dimensions          = { Currency = "USD" }
  statistic           = "Maximum"
  period              = 21600
  evaluation_periods  = 1
  threshold           = var.estimated_charges_alarm_usd
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [aws_sns_topic.billing_use1[0].arn]
}

# ---------------------------------------------------------------- 4. freio
data "archive_file" "freio" {
  type        = "zip"
  source_dir  = "${path.module}/../lambda/freio"
  output_path = "${path.module}/.build/freio.zip"
}

data "aws_iam_policy_document" "lambda_trust" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["lambda.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "freio" {
  name               = "${var.project}-freio"
  assume_role_policy = data.aws_iam_policy_document.lambda_trust.json
}

data "aws_iam_policy_document" "freio" {
  statement {
    actions   = ["tag:GetResources"]
    resources = ["*"]
  }
  statement {
    actions   = ["lambda:PutFunctionConcurrency", "lambda:DeleteFunctionConcurrency"]
    resources = ["arn:aws:lambda:${var.region}:${local.acct}:function:${var.project}-*"]
  }
  statement {
    actions   = ["sns:Publish"]
    resources = [aws_sns_topic.alerts.arn]
  }
  statement {
    actions   = ["logs:CreateLogStream", "logs:PutLogEvents"]
    resources = ["${aws_cloudwatch_log_group.freio.arn}:*"]
  }
}

resource "aws_iam_role_policy" "freio" {
  role   = aws_iam_role.freio.id
  policy = data.aws_iam_policy_document.freio.json
}

resource "aws_cloudwatch_log_group" "freio" {
  name              = "/aws/lambda/${var.project}-freio"
  retention_in_days = 14
}

resource "aws_lambda_function" "freio" {
  function_name    = "${var.project}-freio"
  role             = aws_iam_role.freio.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.freio.output_path
  source_code_hash = data.archive_file.freio.output_base64sha256
  timeout          = 60
  memory_size      = 128
  environment {
    variables = {
      PROJECT      = var.project
      ALERTS_TOPIC = aws_sns_topic.alerts.arn
    }
  }
  depends_on = [aws_cloudwatch_log_group.freio]
}

resource "aws_lambda_permission" "freio_sns" {
  statement_id  = "sns-freio"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.freio.function_name
  principal     = "sns.amazonaws.com"
  source_arn    = aws_sns_topic.freio.arn
}

resource "aws_sns_topic_subscription" "freio_lambda" {
  topic_arn = aws_sns_topic.freio.arn
  protocol  = "lambda"
  endpoint  = aws_lambda_function.freio.arn
}
