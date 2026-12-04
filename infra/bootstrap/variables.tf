variable "project" {
  type    = string
  default = "role"
}

variable "region" {
  type    = string
  default = "us-east-2" # SCP da organização libera só us-east-2
}

variable "alert_emails" {
  description = "E-mails dos alertas. Vazio = lê /<project>/bootstrap/alert_emails no SSM (separados por vírgula)"
  type        = list(string)
  default     = []
}

variable "github_owner_id" {
  type    = string
  default = "47452617"
}

variable "github_repo_id" {
  type    = string
  default = "1461479883"
}

variable "enable_billing_alarm" {
  description = "Alarme EstimatedCharges em us-east-1. Desligado: a SCP da organização bloqueia SNS/CloudWatch em us-east-1"
  type        = bool
  default     = false
}

variable "github_repo" {
  description = "owner/repo que pode fazer deploy via OIDC. Vazio = sem papel de deploy nem ação de orçamento"
  type        = string
  default     = "orleonbatista/role-mvp"
}

variable "monthly_budget_usd" {
  description = "Orçamento mensal da conta (consumo real, sem descontar crédito). 100% aciona o freio"
  type        = number
  default     = 15 # plano Free: a conta fecha quando os US$ 100 de crédito acabam
}

variable "service_budgets_usd" {
  description = "Orçamento por serviço, com o nome exato do Cost Explorer. Alerta em 80%"
  type        = map(number)
  default = {
    "AWS Lambda"                         = 1
    "Amazon DynamoDB"                    = 1
    "Amazon Relational Database Service" = 25
    "AmazonCloudWatch"                   = 1
    "Amazon Simple Storage Service"      = 1
    "Amazon CloudFront"                  = 1
    "Amazon Cognito"                     = 1
    "Amazon Simple Notification Service" = 1
    "Amazon Virtual Private Cloud"       = 1
    "AWS Key Management Service"         = 1
  }
}

variable "anomaly_impact_usd" {
  type    = number
  default = 1
}

variable "estimated_charges_alarm_usd" {
  description = "Alarme da fatura estimada (us-east-1). No plano Free a fatura é zero; vale pra quando migrar pro Paid"
  type        = number
  default     = 1
}

variable "backup_retention_days" {
  type    = number
  default = 30
}
