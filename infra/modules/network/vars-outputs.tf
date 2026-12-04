variable "project" { type = string }
variable "env" { type = string }

variable "cidr" {
  type    = string
  default = "10.20.0.0/16"
}

variable "az_count" {
  type    = number
  default = 2
  validation {
    condition     = var.az_count >= 2 && var.az_count <= 3
    error_message = "O subnet group do RDS exige ao menos 2 AZs."
  }
}

variable "enable_nat" {
  type    = bool
  default = false
}

variable "enable_ipv6" {
  type    = bool
  default = true
}

variable "enable_flow_logs" {
  type    = bool
  default = false
}

output "vpc_id" { value = aws_vpc.this.id }
output "public_subnet_ids" { value = aws_subnet.public[*].id }
output "app_subnet_ids" { value = aws_subnet.app[*].id }
output "data_subnet_ids" { value = aws_subnet.data[*].id }
output "api_sg_id" { value = aws_security_group.api.id }
output "db_sg_id" { value = aws_security_group.db.id }
output "ipv6_enabled" { value = var.enable_ipv6 }
