# Camada 3 da guarda de custo: alarmes de USO (minutos), antes da fatura (que atualiza poucas vezes ao dia).
# Limites diários derivados do Always Free mensal (÷30, com margem):
#   Lambda 1M req/mês  -> alerta 25k/dia por função, crítico 3× (aciona o freio)
#   Logs 5 GB/mês      -> alerta 130 MB/dia por log group
#   DynamoDB 25 RCU/WCU provisionados -> alerta em 70% da capacidade
# Mais erros, DLQ com mensagem e CPU/armazenamento do RDS.

terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

data "aws_sns_topic" "alerts" {
  name = "${var.project}-alertas"
}

data "aws_sns_topic" "freio" {
  name = "${var.project}-freio"
}

locals {
  name = "${var.project}-${var.env}"
  a    = [data.aws_sns_topic.alerts.arn]
}

# ---------------------------------------------------------------- Lambda
resource "aws_cloudwatch_metric_alarm" "lambda_invocations" {
  for_each            = toset(var.lambda_functions)
  alarm_name          = "${each.value}-invocacoes-dia"
  alarm_description   = "Mais de ${var.lambda_daily_invocations} invocações em 24 h (Always Free: 1M/mês na conta)"
  namespace           = "AWS/Lambda"
  metric_name         = "Invocations"
  dimensions          = { FunctionName = each.value }
  statistic           = "Sum"
  period              = 86400
  evaluation_periods  = 1
  threshold           = var.lambda_daily_invocations
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.a
}

resource "aws_cloudwatch_metric_alarm" "lambda_invocations_critical" {
  for_each            = toset(var.lambda_functions)
  alarm_name          = "${each.value}-invocacoes-critico"
  alarm_description   = "Um dia inteiro de limite em 1 h: aciona o freio"
  namespace           = "AWS/Lambda"
  metric_name         = "Invocations"
  dimensions          = { FunctionName = each.value }
  statistic           = "Sum"
  period              = 3600
  evaluation_periods  = 1
  threshold           = var.lambda_daily_invocations
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = [data.aws_sns_topic.freio.arn, data.aws_sns_topic.alerts.arn]
}

resource "aws_cloudwatch_metric_alarm" "lambda_errors" {
  for_each            = toset(var.lambda_functions)
  alarm_name          = "${each.value}-erros"
  namespace           = "AWS/Lambda"
  metric_name         = "Errors"
  dimensions          = { FunctionName = each.value }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 10
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.a
}

# Concorrência da conta: a cota de Lambda em us-east-2 é 10 (aumento negado pela AWS em 07/12) e não dá pra
# reservar por função (a AWS exige 100 livres). Estes dois avisam antes do usuário sentir e são o histórico
# de uso que a AWS pediu para reavaliar o aumento.
resource "aws_cloudwatch_metric_alarm" "lambda_account_concurrency" {
  alarm_name          = "${local.name}-lambda-concorrencia"
  alarm_description   = "Execuções simultâneas de Lambda na conta perto da cota (${var.lambda_concurrency_alarm} de 10)"
  namespace           = "AWS/Lambda"
  metric_name         = "ConcurrentExecutions"
  statistic           = "Maximum"
  period              = 60
  evaluation_periods  = 5
  datapoints_to_alarm = 3
  threshold           = var.lambda_concurrency_alarm
  comparison_operator = "GreaterThanOrEqualToThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.a
}

resource "aws_cloudwatch_metric_alarm" "lambda_account_throttles" {
  alarm_name          = "${local.name}-lambda-throttles"
  alarm_description   = "Alguma Lambda da conta tomou throttle (429) por falta de concorrência"
  namespace           = "AWS/Lambda"
  metric_name         = "Throttles"
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.a
}

# ---------------------------------------------------------------- logs
resource "aws_cloudwatch_metric_alarm" "log_bytes" {
  for_each            = toset(var.log_groups)
  alarm_name          = "${replace(trimprefix(each.value, "/aws/lambda/"), "/", "-")}-logs-dia"
  alarm_description   = "Mais de ${var.log_daily_mb} MB de log em 24 h (Always Free: 5 GB/mês)"
  namespace           = "AWS/Logs"
  metric_name         = "IncomingBytes"
  dimensions          = { LogGroupName = each.value }
  statistic           = "Sum"
  period              = 86400
  evaluation_periods  = 1
  threshold           = var.log_daily_mb * 1024 * 1024
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.a
}

# ---------------------------------------------------------------- DynamoDB
resource "aws_cloudwatch_metric_alarm" "dynamo" {
  for_each            = var.dynamo_provisioned ? { read = "ConsumedReadCapacityUnits", write = "ConsumedWriteCapacityUnits" } : {}
  alarm_name          = "${local.name}-dynamo-${each.key}"
  alarm_description   = "Consumo acima de 70% da capacidade provisionada (Always Free: 25 no total)"
  namespace           = "AWS/DynamoDB"
  metric_name         = each.value
  dimensions          = { TableName = var.table_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 3
  threshold           = var.dynamo_capacity * 300 * 0.7
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.a
}

resource "aws_cloudwatch_metric_alarm" "dynamo_throttle" {
  alarm_name          = "${local.name}-dynamo-throttle"
  namespace           = "AWS/DynamoDB"
  metric_name         = "ThrottledRequests"
  dimensions          = { TableName = var.table_name }
  statistic           = "Sum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.a
}

# ---------------------------------------------------------------- DLQ
resource "aws_cloudwatch_metric_alarm" "dlq" {
  alarm_name          = "${local.name}-worker-dlq"
  alarm_description   = "Job que falhou 3 vezes caiu na DLQ"
  namespace           = "AWS/SQS"
  metric_name         = "ApproximateNumberOfMessagesVisible"
  dimensions          = { QueueName = var.dlq_name }
  statistic           = "Maximum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.a
}

# ---------------------------------------------------------------- RDS
resource "aws_cloudwatch_metric_alarm" "rds_cpu" {
  alarm_name          = "${local.name}-rds-cpu"
  namespace           = "AWS/RDS"
  metric_name         = "CPUUtilization"
  dimensions          = { DBInstanceIdentifier = var.db_identifier }
  statistic           = "Average"
  period              = 300
  evaluation_periods  = 3
  threshold           = 80
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.a
}

resource "aws_cloudwatch_metric_alarm" "rds_storage" {
  alarm_name          = "${local.name}-rds-disco"
  namespace           = "AWS/RDS"
  metric_name         = "FreeStorageSpace"
  dimensions          = { DBInstanceIdentifier = var.db_identifier }
  statistic           = "Minimum"
  period              = 300
  evaluation_periods  = 1
  threshold           = 2 * 1024 * 1024 * 1024
  comparison_operator = "LessThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.a
}

resource "aws_cloudwatch_metric_alarm" "rds_cpu_credits" {
  alarm_name          = "${local.name}-rds-creditos-cpu"
  alarm_description   = "t4g em modo unlimited cobrou crédito de CPU excedente. Saldo baixo não é sinal: toda instância nova começa com saldo 0."
  namespace           = "AWS/RDS"
  metric_name         = "CPUSurplusCreditsCharged"
  dimensions          = { DBInstanceIdentifier = var.db_identifier }
  statistic           = "Sum"
  period              = 3600
  evaluation_periods  = 1
  threshold           = 0
  comparison_operator = "GreaterThanThreshold"
  treat_missing_data  = "notBreaching"
  alarm_actions       = local.a
}

variable "project" { type = string }
variable "env" { type = string }
variable "lambda_functions" { type = list(string) }
variable "log_groups" { type = list(string) }
variable "table_name" { type = string }
variable "dlq_name" { type = string }
variable "db_identifier" { type = string }

variable "lambda_daily_invocations" {
  type    = number
  default = 25000
}

variable "lambda_concurrency_alarm" {
  description = "Avisa quando a conta passa deste número de execuções simultâneas de Lambda (cota atual: 10)"
  type        = number
  default     = 8
}

variable "log_daily_mb" {
  type    = number
  default = 130
}

variable "dynamo_provisioned" {
  type    = bool
  default = true
}

variable "dynamo_capacity" {
  type    = number
  default = 5
}
