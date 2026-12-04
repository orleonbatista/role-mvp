output "state_bucket" { value = aws_s3_bucket.state.bucket }
output "backups_bucket" { value = aws_s3_bucket.backups.bucket }
output "alerts_topic_arn" { value = aws_sns_topic.alerts.arn }
output "freio_topic_arn" { value = aws_sns_topic.freio.arn }
output "deploy_role_arn" { value = try(aws_iam_role.deploy[0].arn, null) }
output "region" { value = var.region }
