# Painel de saúde (fase 1 do plano do painel, docs/operacao/painel.md): um dashboard do CloudWatch e consultas salvas
# do Logs Insights. Custo zero dentro do Always Free: 3 dashboards de até 50 métricas (este usa ~30) e consultas salvas
# não cobram. Cada vez que o painel abre, os widgets de log varrem os logs (Logs Insights, que divide os 5 GB grátis
# com a ingestão). Nada aqui cria alarme novo: os 21 alarmes de main.tf continuam sendo os únicos.

data "aws_region" "current" {}

locals {
  region = data.aws_region.current.region
  fns    = var.lambda_functions
  # grupo de log de cada função (as consultas usam os de API e IA, onde está a linha de acesso)
  lg_req = [for g in var.log_groups : g if !endswith(g, "-worker")]
  alarm_arns = concat(
    [for a in aws_cloudwatch_metric_alarm.lambda_invocations_critical : a.arn],
    [for a in aws_cloudwatch_metric_alarm.lambda_errors : a.arn],
    [aws_cloudwatch_metric_alarm.lambda_account_concurrency.arn, aws_cloudwatch_metric_alarm.lambda_account_throttles.arn],
    [for a in aws_cloudwatch_metric_alarm.log_bytes : a.arn],
    [aws_cloudwatch_metric_alarm.dynamo_throttle.arn, aws_cloudwatch_metric_alarm.dlq.arn],
    [aws_cloudwatch_metric_alarm.rds_cpu.arn, aws_cloudwatch_metric_alarm.rds_storage.arn, aws_cloudwatch_metric_alarm.rds_cpu_credits.arn],
  )
  src = join(" | ", [for g in local.lg_req : "SOURCE '${g}'"])

  lambda_metric = { for m in ["Invocations", "Errors", "Throttles"] : m => [for f in local.fns : ["AWS/Lambda", m, "FunctionName", f]] }

  widgets = concat(
    [
      {
        type       = "text", x = 0, y = 0, width = 24, height = 2
        properties = { markdown = "## Rolê ${var.env}: saúde\nAlarmes, tráfego e erros das Lambdas, borda (CloudFront), banco e custo. Consultas prontas em Logs Insights > Consultas salvas > pasta ${local.name}. Tela cheia e atualização automática ficam no menu do próprio painel." }
      },
      {
        type       = "alarm", x = 0, y = 2, width = 24, height = 4
        properties = { title = "Alarmes", alarms = local.alarm_arns, sortBy = "stateUpdatedTimestamp" }
      },
      {
        type       = "metric", x = 0, y = 6, width = 8, height = 6
        properties = { title = "Requisições por função", region = local.region, view = "timeSeries", stat = "Sum", period = 300, metrics = local.lambda_metric["Invocations"] }
      },
      {
        type       = "metric", x = 8, y = 6, width = 8, height = 6
        properties = { title = "Erros e limitações", region = local.region, view = "timeSeries", stat = "Sum", period = 300, metrics = concat(local.lambda_metric["Errors"], local.lambda_metric["Throttles"]) }
      },
      {
        type = "metric", x = 16, y = 6, width = 8, height = 6
        properties = {
          title = "Duração p95 (ms) e concorrência", region = local.region, view = "timeSeries", period = 300
          metrics = concat(
            [for f in local.fns : ["AWS/Lambda", "Duration", "FunctionName", f, { stat = "p95" }]],
            [["AWS/Lambda", "ConcurrentExecutions", { stat = "Maximum", yAxis = "right" }]],
          )
        }
      },
      {
        type = "log", x = 0, y = 12, width = 12, height = 7
        properties = {
          title = "Rotas: volume e p95 (24 h)", region = local.region, view = "table"
          query = "${local.src} | filter message.t = \"req\" | stats count(*) as n, pct(message.ms, 95) as p95_ms, max(message.ms) as pior_ms by message.fn, message.route | sort n desc | limit 20"
        }
      },
      {
        type = "log", x = 12, y = 12, width = 12, height = 7
        properties = {
          title = "Respostas 5xx por rota (24 h)", region = local.region, view = "table"
          query = "${local.src} | filter message.t = \"req\" and message.status >= 500 | stats count(*) as n by message.fn, message.route, message.status | sort n desc | limit 20"
        }
      },
      {
        type = "log", x = 0, y = 19, width = 12, height = 6
        properties = {
          title = "Partidas a frio por hora", region = local.region, view = "timeSeries"
          query = "${local.src} | filter message.t = \"req\" | stats sum(message.cold) as frias, count(*) as req by bin(1h)"
        }
      },
      {
        type = "log", x = 12, y = 19, width = 12, height = 6
        properties = {
          title = "Google Places: pedidos barrados pelo teto", region = local.region, view = "table"
          query = "SOURCE '${var.api_log_group}' | filter message.t = \"google_cap\" | stats count(*) as n by message.sku, message.scope | sort n desc"
        }
      },
      {
        type = "metric", x = 0, y = 25, width = 8, height = 6
        properties = {
          title = "Banco (RDS)", region = local.region, view = "timeSeries", period = 300
          metrics = [
            ["AWS/RDS", "CPUUtilization", "DBInstanceIdentifier", var.db_identifier, { stat = "Average" }],
            ["AWS/RDS", "DatabaseConnections", "DBInstanceIdentifier", var.db_identifier, { stat = "Maximum" }],
            ["AWS/RDS", "CPUCreditBalance", "DBInstanceIdentifier", var.db_identifier, { stat = "Minimum", yAxis = "right" }],
          ]
        }
      },
      {
        type = "metric", x = 8, y = 25, width = 8, height = 6
        properties = {
          title = "DynamoDB e fila de falhas", region = local.region, view = "timeSeries", period = 300
          metrics = [
            ["AWS/DynamoDB", "ConsumedReadCapacityUnits", "TableName", var.table_name, { stat = "Sum" }],
            ["AWS/DynamoDB", "ConsumedWriteCapacityUnits", "TableName", var.table_name, { stat = "Sum" }],
            ["AWS/SQS", "ApproximateNumberOfMessagesVisible", "QueueName", var.dlq_name, { stat = "Maximum", yAxis = "right" }],
          ]
        }
      },
      {
        type = "metric", x = 16, y = 25, width = 8, height = 6
        properties = {
          title   = "Logs gravados por dia (bytes)", region = local.region, view = "timeSeries", stat = "Sum", period = 86400
          metrics = [for g in var.log_groups : ["AWS/Logs", "IncomingBytes", "LogGroupName", g]]
        }
      },
      {
        type = "metric", x = 12, y = 31, width = 12, height = 6
        properties = {
          title   = "Custo estimado do mês (US$)", region = "us-east-1", view = "timeSeries", stat = "Maximum", period = 21600
          metrics = [["AWS/Billing", "EstimatedCharges", "Currency", "USD"]]
        }
      },
      # fase 3: métricas próprias (EMF, apps/api/emf.mjs), 9 no total, só com a dimensão Env
      {
        type = "metric", x = 0, y = 37, width = 8, height = 6
        properties = {
          title   = "Falhas: 5xx, IA e teto do Google", region = local.region, view = "timeSeries", stat = "Sum", period = 300
          metrics = [for m in ["Http5xx", "AiFailures", "AiFallbacks", "GoogleDenied"] : ["Role/Saude", m, "Env", var.env]]
        }
      },
      {
        type = "metric", x = 8, y = 37, width = 8, height = 6
        properties = {
          title = "Resposta da IA (ms)", region = local.region, view = "timeSeries", period = 300
          metrics = [
            ["Role/Saude", "AiLatencyMs", "Env", var.env, { stat = "p95", label = "p95" }],
            ["Role/Saude", "AiLatencyMs", "Env", var.env, { stat = "p50", label = "mediana" }],
          ]
        }
      },
      {
        type = "metric", x = 16, y = 37, width = 8, height = 6
        properties = {
          title   = "Produto por dia (30 dias)", region = local.region, view = "timeSeries", stat = "Sum", period = 86400, start = "-P30D"
          metrics = [for m in ["AparelhosAtivos", "PedidosCriados", "Votos", "RolesFechados"] : ["Role/Produto", m, "Env", var.env]]
        }
      },
    ],
    var.cloudfront_distribution_id == "" ? [] : [
      {
        type = "metric", x = 0, y = 31, width = 12, height = 6
        properties = {
          title = "Borda (CloudFront): requisições e taxa de erro", region = "us-east-1", view = "timeSeries", period = 300
          metrics = [
            ["AWS/CloudFront", "Requests", "DistributionId", var.cloudfront_distribution_id, "Region", "Global", { stat = "Sum" }],
            ["AWS/CloudFront", "5xxErrorRate", "DistributionId", var.cloudfront_distribution_id, "Region", "Global", { stat = "Average", yAxis = "right" }],
            ["AWS/CloudFront", "4xxErrorRate", "DistributionId", var.cloudfront_distribution_id, "Region", "Global", { stat = "Average", yAxis = "right" }],
          ]
        }
      },
    ],
  )
}

resource "aws_cloudwatch_dashboard" "health" {
  count          = var.enable_dashboard ? 1 : 0
  dashboard_name = "${local.name}-saude"
  dashboard_body = jsonencode({ start = "-PT24H", periodOverride = "inherit", widgets = local.widgets })
}

# ---------------------------------------------------------------- consultas salvas (Logs Insights)
# A linha de acesso (apps/api/lambda-api/adapter.mjs) grava message.t = "req" com fn, route, method, status, ms e cold.
# O REPORT da plataforma fica de fora (system_log_level WARN), por isso partida a frio vem de message.cold.
locals {
  queries = {
    "rotas-mais-lentas" = {
      groups = local.lg_req
      query  = "filter message.t = \"req\"\n| stats count(*) as n, avg(message.ms) as media_ms, pct(message.ms, 95) as p95_ms, max(message.ms) as pior_ms by message.fn, message.route\n| sort p95_ms desc\n| limit 25"
    }
    "erros-5xx-por-rota" = {
      groups = local.lg_req
      query  = "filter message.t = \"req\" and message.status >= 500\n| stats count(*) as n by message.fn, message.route, message.status, bin(1h)\n| sort n desc"
    }
    "partidas-a-frio" = {
      groups = local.lg_req
      query  = "filter message.t = \"req\"\n| stats sum(message.cold) as frias, count(*) as req, pct(message.ms, 95) as p95_ms by message.fn, bin(1h)"
    }
    "falhas-provedor-ia" = {
      groups = [for g in var.log_groups : g if endswith(g, "-ai")]
      query  = "fields @timestamp, level, message\n| filter level in [\"WARN\", \"ERROR\"] and message like /^(llm |falha)/\n| sort @timestamp desc\n| limit 50"
    }
    "google-recusas" = {
      groups = [var.api_log_group]
      query  = "filter message.t = \"google_cap\"\n| stats count(*) as n by message.sku, message.scope, bin(1d)\n| sort n desc"
    }
    "erros-mais-comuns" = {
      groups = var.log_groups
      query  = "filter level in [\"ERROR\", \"WARN\"] and message not like /^\\[guard\\]/\n| stats count(*) as n, latest(@timestamp) as ultimo by level, message\n| sort n desc\n| limit 20"
    }
  }
}

resource "aws_cloudwatch_query_definition" "this" {
  for_each        = var.enable_dashboard ? local.queries : {}
  name            = "${local.name}/${each.key}"
  log_group_names = each.value.groups
  query_string    = each.value.query
}

variable "api_log_group" {
  type        = string
  description = "Grupo de log da Lambda da API (onde ficam as recusas do teto do Google)"
}

variable "cloudfront_distribution_id" {
  type        = string
  default     = ""
  description = "Distribuição do site; vazio tira o widget da borda"
}

variable "enable_dashboard" {
  type        = bool
  default     = true
  description = "Liga o painel de saúde e as consultas salvas (custo zero no Always Free)"
}

output "dashboard_name" { value = one(aws_cloudwatch_dashboard.health[*].dashboard_name) }
