variable "project" { type = string }
variable "env" { type = string }
variable "api_url_domain" { type = string }
variable "ai_url_domain" { type = string }
variable "media_bucket" { type = string }
variable "media_bucket_arn" { type = string }
variable "media_bucket_regional_domain" { type = string }

variable "origin_verify" {
  type      = string
  sensitive = true
}

variable "force_destroy" {
  type    = bool
  default = true
}

output "distribution_id" { value = aws_cloudfront_distribution.this.id }
output "domain" { value = aws_cloudfront_distribution.this.domain_name }
output "site_bucket" { value = aws_s3_bucket.site.bucket }
