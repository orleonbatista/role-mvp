# Fase: teste com 10 usuários. Tudo que cobra está desligado.
# Pra escala, ver a tabela "Caminho pra 100 mil" no README.
region              = "us-east-2"
enable_nat          = false
enable_flow_logs    = false
rds_multi_az        = false
rds_read_replica    = false
dynamo_billing_mode = "PROVISIONED"
dynamo_capacity     = 5
db_instance_class   = "db.t4g.micro"
enable_google_login = false
deletion_protection = false
