# Rede escrita do zero. Tudo aqui é grátis; o que cobra fica atrás de chave:
#   enable_nat (NAT Gateway por AZ), enable_flow_logs (VPC Flow Logs no S3).
#
# Camadas por AZ:
#   public  : rota pro Internet Gateway (vazia no teste; recebe NAT e ALB na escala)
#   app     : sem internet; Lambda da API (e Fargate depois)
#   data    : sem internet; RDS
# Endpoints de gateway (S3, DynamoDB) nas rotas privadas: acesso privado e sem custo.
# Pilha dupla (enable_ipv6): a VPC ganha um /56 IPv6 da Amazon e as sub-redes privadas saem pra internet por um
# Egress-only Internet Gateway, que é grátis (só a transferência de dados é cobrada, como em qualquer saída).
# É o que dá à Lambda da API acesso às APIs externas (LLMs, Google, push, CEP) sem NAT Gateway (~US$ 33/mês por AZ).
# Só sai: nada de fora inicia conexão por ele. Serviços só-IPv4 continuam inalcançáveis sem NAT.

terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

locals {
  azs  = slice(data.aws_availability_zones.this.names, 0, var.az_count)
  name = "${var.project}-${var.env}"
}

data "aws_availability_zones" "this" {
  state = "available"
}

data "aws_region" "this" {}

resource "aws_vpc" "this" {
  cidr_block                       = var.cidr
  assign_generated_ipv6_cidr_block = var.enable_ipv6
  enable_dns_support               = true
  enable_dns_hostnames             = true
  tags                             = { Name = local.name }
}

# Fecha o security group padrão (nada entra nem sai por ele).
resource "aws_default_security_group" "this" {
  vpc_id = aws_vpc.this.id
}

resource "aws_internet_gateway" "this" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = local.name }
}

# ---------------------------------------------------------------- sub-redes
resource "aws_subnet" "public" {
  count                   = var.az_count
  vpc_id                  = aws_vpc.this.id
  availability_zone       = local.azs[count.index]
  cidr_block              = cidrsubnet(var.cidr, 8, count.index) # 10.20.0.0/24, 10.20.1.0/24
  ipv6_cidr_block         = var.enable_ipv6 ? cidrsubnet(aws_vpc.this.ipv6_cidr_block, 8, count.index) : null
  map_public_ip_on_launch = false # IPv4 público é cobrado por hora
  tags                    = { Name = "${local.name}-public-${local.azs[count.index]}", tier = "public" }
}

resource "aws_subnet" "app" {
  count             = var.az_count
  vpc_id            = aws_vpc.this.id
  availability_zone = local.azs[count.index]
  cidr_block        = cidrsubnet(var.cidr, 8, 10 + count.index) # 10.20.10.0/24, 10.20.11.0/24
  ipv6_cidr_block   = var.enable_ipv6 ? cidrsubnet(aws_vpc.this.ipv6_cidr_block, 8, 10 + count.index) : null
  tags              = { Name = "${local.name}-app-${local.azs[count.index]}", tier = "app" }
}

resource "aws_subnet" "data" {
  count             = var.az_count
  vpc_id            = aws_vpc.this.id
  availability_zone = local.azs[count.index]
  cidr_block        = cidrsubnet(var.cidr, 8, 20 + count.index) # 10.20.20.0/24, 10.20.21.0/24
  tags              = { Name = "${local.name}-data-${local.azs[count.index]}", tier = "data" }
}

# ---------------------------------------------------------------- rotas
resource "aws_route_table" "public" {
  vpc_id = aws_vpc.this.id
  tags   = { Name = "${local.name}-public" }
}

resource "aws_route" "public_igw" {
  route_table_id         = aws_route_table.public.id
  destination_cidr_block = "0.0.0.0/0"
  gateway_id             = aws_internet_gateway.this.id
}

resource "aws_route_table_association" "public" {
  count          = var.az_count
  subnet_id      = aws_subnet.public[count.index].id
  route_table_id = aws_route_table.public.id
}

# Uma tabela privada por AZ: deixa o NAT por AZ pronto pra quando ligar.
resource "aws_route_table" "private" {
  count  = var.az_count
  vpc_id = aws_vpc.this.id
  tags   = { Name = "${local.name}-private-${local.azs[count.index]}" }
}

resource "aws_route_table_association" "app" {
  count          = var.az_count
  subnet_id      = aws_subnet.app[count.index].id
  route_table_id = aws_route_table.private[count.index].id
}

resource "aws_route_table_association" "data" {
  count          = var.az_count
  subnet_id      = aws_subnet.data[count.index].id
  route_table_id = aws_route_table.private[count.index].id
}

# ---------------------------------------------------------------- NAT (chave)
resource "aws_eip" "nat" {
  count  = var.enable_nat ? var.az_count : 0
  domain = "vpc"
  tags   = { Name = "${local.name}-nat-${local.azs[count.index]}" }
}

resource "aws_nat_gateway" "this" {
  count         = var.enable_nat ? var.az_count : 0
  allocation_id = aws_eip.nat[count.index].id
  subnet_id     = aws_subnet.public[count.index].id
  tags          = { Name = "${local.name}-nat-${local.azs[count.index]}" }
  depends_on    = [aws_internet_gateway.this]
}

resource "aws_route" "private_nat" {
  count                  = var.enable_nat ? var.az_count : 0
  route_table_id         = aws_route_table.private[count.index].id
  destination_cidr_block = "0.0.0.0/0"
  nat_gateway_id         = aws_nat_gateway.this[count.index].id
}

# ---------------------------------------------------------------- IPv6 de saída (grátis)
resource "aws_egress_only_internet_gateway" "this" {
  count  = var.enable_ipv6 ? 1 : 0
  vpc_id = aws_vpc.this.id
  tags   = { Name = local.name }
}

resource "aws_route" "private_eigw" {
  count                       = var.enable_ipv6 ? var.az_count : 0
  route_table_id              = aws_route_table.private[count.index].id
  destination_ipv6_cidr_block = "::/0"
  egress_only_gateway_id      = aws_egress_only_internet_gateway.this[0].id
}

resource "aws_route" "public_igw_v6" {
  count                       = var.enable_ipv6 ? 1 : 0
  route_table_id              = aws_route_table.public.id
  destination_ipv6_cidr_block = "::/0"
  gateway_id                  = aws_internet_gateway.this.id
}

# A API sai por IPv6 só em HTTPS (e HTTP, que alguns serviços de CEP ainda redirecionam)
resource "aws_vpc_security_group_egress_rule" "api_to_internet_v6" {
  for_each          = var.enable_ipv6 ? toset(["443", "80"]) : toset([])
  security_group_id = aws_security_group.api.id
  cidr_ipv6         = "::/0"
  ip_protocol       = "tcp"
  from_port         = tonumber(each.key)
  to_port           = tonumber(each.key)
}

# ---------------------------------------------------------------- endpoints de gateway (grátis)
resource "aws_vpc_endpoint" "s3" {
  vpc_id            = aws_vpc.this.id
  service_name      = "com.amazonaws.${data.aws_region.this.region}.s3"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = aws_route_table.private[*].id
  tags              = { Name = "${local.name}-s3" }
}

resource "aws_vpc_endpoint" "dynamodb" {
  vpc_id            = aws_vpc.this.id
  service_name      = "com.amazonaws.${data.aws_region.this.region}.dynamodb"
  vpc_endpoint_type = "Gateway"
  route_table_ids   = aws_route_table.private[*].id
  tags              = { Name = "${local.name}-dynamodb" }
}

data "aws_ec2_managed_prefix_list" "s3" {
  name = "com.amazonaws.${data.aws_region.this.region}.s3"
}

data "aws_ec2_managed_prefix_list" "dynamodb" {
  name = "com.amazonaws.${data.aws_region.this.region}.dynamodb"
}

# ---------------------------------------------------------------- security groups
resource "aws_security_group" "api" {
  name        = "${local.name}-api"
  description = "Lambda da API: sai so pro RDS e pros endpoints de S3/DynamoDB"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${local.name}-api" }
}

resource "aws_security_group" "db" {
  name        = "${local.name}-db"
  description = "RDS: entra 5432 so da API"
  vpc_id      = aws_vpc.this.id
  tags        = { Name = "${local.name}-db" }
}

resource "aws_vpc_security_group_egress_rule" "api_to_db" {
  security_group_id            = aws_security_group.api.id
  referenced_security_group_id = aws_security_group.db.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

resource "aws_vpc_security_group_egress_rule" "api_to_s3" {
  security_group_id = aws_security_group.api.id
  prefix_list_id    = data.aws_ec2_managed_prefix_list.s3.id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_egress_rule" "api_to_dynamodb" {
  security_group_id = aws_security_group.api.id
  prefix_list_id    = data.aws_ec2_managed_prefix_list.dynamodb.id
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

# Com NAT ligado, a API ganha saída HTTPS geral.
resource "aws_vpc_security_group_egress_rule" "api_to_internet" {
  count             = var.enable_nat ? 1 : 0
  security_group_id = aws_security_group.api.id
  cidr_ipv4         = "0.0.0.0/0"
  ip_protocol       = "tcp"
  from_port         = 443
  to_port           = 443
}

resource "aws_vpc_security_group_ingress_rule" "db_from_api" {
  security_group_id            = aws_security_group.db.id
  referenced_security_group_id = aws_security_group.api.id
  ip_protocol                  = "tcp"
  from_port                    = 5432
  to_port                      = 5432
}

# ---------------------------------------------------------------- flow logs (chave)
resource "aws_s3_bucket" "flow_logs" {
  count         = var.enable_flow_logs ? 1 : 0
  bucket_prefix = "${local.name}-flowlogs-"
  force_destroy = true
}

resource "aws_s3_bucket_lifecycle_configuration" "flow_logs" {
  count  = var.enable_flow_logs ? 1 : 0
  bucket = aws_s3_bucket.flow_logs[0].id
  rule {
    id     = "expira"
    status = "Enabled"
    filter {}
    expiration { days = 7 }
  }
}

resource "aws_flow_log" "this" {
  count                = var.enable_flow_logs ? 1 : 0
  vpc_id               = aws_vpc.this.id
  traffic_type         = "REJECT"
  log_destination_type = "s3"
  log_destination      = aws_s3_bucket.flow_logs[0].arn
}
