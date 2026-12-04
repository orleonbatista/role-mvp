# Borda: uma distribuição CloudFront na frente de tudo.
#   /            -> S3 do site (PWA + votante sem app), OAC
#   /api/*       -> Function URL da API (cabeçalho secreto x-origin-verify)
#   /gw/*        -> mesma API, sem o prefixo: é a "URL do gateway" do app (config/llm.json), com /extract, /ask,
#                   /summary, /media, /ics e /api/* — o mesmo contrato do backend que rodava no PC
#   /ai/*        -> Function URL da IA (idem)
#   /m/*         -> S3 de mídia (fotos), OAC, cache longo
# Sem domínio próprio no teste (domínio padrão *.cloudfront.net, sem Route 53).
# PriceClass_All: a América do Sul só entra nessa classe.

terraform {
  required_providers {
    aws = { source = "hashicorp/aws", version = "~> 6.0" }
  }
}

locals {
  name = "${var.project}-${var.env}"
}

data "aws_cloudfront_cache_policy" "disabled" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_cache_policy" "optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_origin_request_policy" "all_but_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

# ---------------------------------------------------------------- S3 do site
resource "aws_s3_bucket" "site" {
  bucket_prefix = "${local.name}-site-"
  force_destroy = var.force_destroy
}

resource "aws_s3_bucket_public_access_block" "site" {
  bucket                  = aws_s3_bucket.site.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "site" {
  bucket = aws_s3_bucket.site.id
  rule { object_ownership = "BucketOwnerEnforced" }
}

# Página de manutenção: o que aparece quando o freio zera as Lambdas.
resource "aws_s3_object" "maintenance" {
  bucket        = aws_s3_bucket.site.id
  key           = "manutencao.html"
  content_type  = "text/html; charset=utf-8"
  cache_control = "no-store"
  content       = <<-HTML
    <!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>rolê · pausa</title><body style="font:17px system-ui;display:grid;place-items:center;min-height:100vh;margin:0;background:#0c0a09;color:#fafaf9;text-align:center">
    <main><h1 style="font-size:28px">Pausa rápida</h1><p>O rolê está em manutenção. Volta já.</p></main></body></html>
  HTML
}

# Placeholder até o primeiro deploy do front (`make web`).
resource "aws_s3_object" "index" {
  bucket        = aws_s3_bucket.site.id
  key           = "index.html"
  content_type  = "text/html; charset=utf-8"
  cache_control = "no-cache"
  content       = "<!doctype html><meta charset=utf-8><title>rolê</title><p>Infra no ar. Rode <code>make web</code> para publicar o app.</p>"
  lifecycle { ignore_changes = [content, etag] }
}

resource "aws_cloudfront_origin_access_control" "s3" {
  name                              = "${local.name}-s3"
  origin_access_control_origin_type = "s3"
  signing_behavior                  = "always"
  signing_protocol                  = "sigv4"
}

# SPA: rotas sem extensão caem no index.html (só no comportamento padrão; não afeta /api).
resource "aws_cloudfront_function" "spa" {
  name    = "${local.name}-spa"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-JS
    function handler(event) {
      var r = event.request;
      if (r.uri.indexOf('.') === -1) r.uri = '/index.html';
      return r;
    }
  JS
}

# /gw/x -> /x na origem da API
resource "aws_cloudfront_function" "gw" {
  name    = "${local.name}-gw"
  runtime = "cloudfront-js-2.0"
  publish = true
  code    = <<-JS
    function handler(event) {
      var r = event.request;
      r.uri = r.uri.replace(/^\/gw(?=\/|$)/, '') || '/';
      return r;
    }
  JS
}

resource "aws_cloudfront_distribution" "this" {
  enabled             = true
  is_ipv6_enabled     = true
  comment             = local.name
  default_root_object = "index.html"
  price_class         = "PriceClass_All"
  http_version        = "http2and3"

  origin {
    origin_id                = "site"
    domain_name              = aws_s3_bucket.site.bucket_regional_domain_name
    origin_access_control_id = aws_cloudfront_origin_access_control.s3.id
  }

  origin {
    origin_id                = "media"
    domain_name              = var.media_bucket_regional_domain
    origin_access_control_id = aws_cloudfront_origin_access_control.s3.id
  }

  origin {
    origin_id   = "api"
    domain_name = var.api_url_domain
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
      origin_read_timeout    = 50 # chamadas de IA esperam o provedor (até ~25 s cada, com fallback)
    }
    custom_header {
      name  = "x-origin-verify"
      value = var.origin_verify
    }
  }

  origin {
    origin_id   = "ai"
    domain_name = var.ai_url_domain
    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "https-only"
      origin_ssl_protocols   = ["TLSv1.2"]
      origin_read_timeout    = 30
    }
    custom_header {
      name  = "x-origin-verify"
      value = var.origin_verify
    }
  }

  default_cache_behavior {
    target_origin_id       = "site"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.optimized.id
    compress               = true
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.spa.arn
    }
  }

  ordered_cache_behavior {
    path_pattern             = "/api/*"
    target_origin_id         = "api"
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_but_host.id
    compress                 = true
  }

  ordered_cache_behavior {
    path_pattern             = "/gw/*"
    target_origin_id         = "api"
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_but_host.id
    compress                 = true
    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.gw.arn
    }
  }

  ordered_cache_behavior {
    path_pattern             = "/ai/*"
    target_origin_id         = "ai"
    viewer_protocol_policy   = "https-only"
    allowed_methods          = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods           = ["GET", "HEAD"]
    cache_policy_id          = data.aws_cloudfront_cache_policy.disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_but_host.id
    compress                 = true
  }

  ordered_cache_behavior {
    path_pattern           = "/m/*"
    target_origin_id       = "media"
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD"]
    cached_methods         = ["GET", "HEAD"]
    cache_policy_id        = data.aws_cloudfront_cache_policy.optimized.id
    compress               = true
  }

  # Freio acionado: Lambda com concorrência 0 responde 429/503 -> página de manutenção.
  custom_error_response {
    error_code            = 502
    response_code         = 503
    response_page_path    = "/manutencao.html"
    error_caching_min_ttl = 10
  }

  custom_error_response {
    error_code            = 503
    response_code         = 503
    response_page_path    = "/manutencao.html"
    error_caching_min_ttl = 10
  }

  restrictions {
    geo_restriction { restriction_type = "none" }
  }

  viewer_certificate {
    cloudfront_default_certificate = true # domínio próprio entra com enable_custom_domain (ACM em us-east-1)
  }
}

# Buckets só aceitam leitura vinda desta distribuição.
data "aws_iam_policy_document" "site" {
  statement {
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.site.arn}/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.this.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "site" {
  bucket = aws_s3_bucket.site.id
  policy = data.aws_iam_policy_document.site.json
}

data "aws_iam_policy_document" "media" {
  statement {
    actions   = ["s3:GetObject"]
    resources = ["${var.media_bucket_arn}/m/*"]
    principals {
      type        = "Service"
      identifiers = ["cloudfront.amazonaws.com"]
    }
    condition {
      test     = "StringEquals"
      variable = "AWS:SourceArn"
      values   = [aws_cloudfront_distribution.this.arn]
    }
  }
}

resource "aws_s3_bucket_policy" "media" {
  bucket = var.media_bucket
  policy = data.aws_iam_policy_document.media.json
}
