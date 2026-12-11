# Borda: uma distribuição CloudFront na frente de tudo.
#   /            -> S3 do site (PWA + votante sem app), OAC
#   /api/*       -> Function URL da API (cabeçalho secreto x-origin-verify)
#   /gw/{extract,ask,pick,summary,linkplace,health} -> Lambda de IA (fora da VPC, concorrência própria)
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

# cabeçalhos de segurança no site (HSTS 2 anos, nosniff, referrer, quadro só na mesma origem, permissões mínimas).
# CSP em modo relatório (Content-Security-Policy-Report-Only): o navegador não bloqueia nada, só escreve no console o que
# a política barraria. A auditoria e o E2E já coletam erros de console, então a lista de origens se ajusta com o que
# aparecer lá; quando ficar limpa por algumas rodadas, troca para Content-Security-Policy (bloqueando).
locals {
  csp = join("; ", [
    "default-src 'self'",
    "script-src 'self' https://accounts.google.com https://apis.google.com https://maps.googleapis.com",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com https://accounts.google.com",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data: https://fonts.gstatic.com",
    "connect-src 'self' https://places.googleapis.com https://maps.googleapis.com https://accounts.google.com https://oauth2.googleapis.com https://api.open-meteo.com",
    "frame-src https://accounts.google.com https://www.google.com https://www.tiktok.com https://open.spotify.com",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "media-src 'self' blob: https:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'self'",
  ])
}

resource "aws_cloudfront_response_headers_policy" "security" {
  name = "${local.name}-security"
  security_headers_config {
    strict_transport_security {
      access_control_max_age_sec = 63072000
      include_subdomains         = true
      override                   = true
    }
    content_type_options { override = true }
    frame_options {
      frame_option = "SAMEORIGIN"
      override     = true
    }
    referrer_policy {
      referrer_policy = "strict-origin-when-cross-origin"
      override        = true
    }
  }
  custom_headers_config {
    items {
      header   = "Permissions-Policy"
      value    = "geolocation=(self), camera=(self), microphone=(), payment=(), usb=()"
      override = true
    }
    items {
      header   = "Content-Security-Policy-Report-Only"
      value    = local.csp
      override = true
    }
  }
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
  # o deploy do app (pages.yml) sobrescreve este objeto: o Terraform só cria, nunca volta o placeholder
  lifecycle { ignore_changes = all }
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
      var r = event.request, u = r.uri;
      // páginas próprias (votante leve em /v/, laboratório em /lab/); o resto é a SPA
      if (u === '/v' || u.indexOf('/v/') === 0) r.uri = '/v/index.html';
      else if (u === '/lab' || u.indexOf('/lab/') === 0) r.uri = '/lab/index.html';
      else if (u.indexOf('.') === -1) r.uri = '/index.html';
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
      origin_read_timeout    = 50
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
    cache_policy_id            = data.aws_cloudfront_cache_policy.optimized.id
    response_headers_policy_id = aws_cloudfront_response_headers_policy.security.id
    compress                   = true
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

  # IA na Lambda própria (fora da VPC): rotas lentas não disputam vaga com a API de dados.
  # Vêm antes de /gw/* (o CloudFront usa o primeiro padrão que casa).
  dynamic "ordered_cache_behavior" {
    for_each = ["/gw/extract", "/gw/ask", "/gw/pick", "/gw/summary", "/gw/linkplace", "/gw/health"]
    content {
      path_pattern             = ordered_cache_behavior.value
      target_origin_id         = "ai"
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
  }

  # fotos servidas pela API (do rolê, dos lugares e as do Google guardadas): imutáveis por URL, ficam no cache do
  # CloudFront — a Lambda só é chamada na primeira vez de cada borda (alivia a concorrência da conta)
  # (avatar fica de fora: a versão vai na query ?v=, que esta política não usa na chave)
  dynamic "ordered_cache_behavior" {
    for_each = ["/gw/media/g/*", "/gw/media/p/*"]
    content {
      path_pattern           = ordered_cache_behavior.value
      target_origin_id       = "api"
      viewer_protocol_policy = "https-only"
      allowed_methods        = ["GET", "HEAD"]
      cached_methods         = ["GET", "HEAD"]
      cache_policy_id        = data.aws_cloudfront_cache_policy.optimized.id
      compress               = false
      function_association {
        event_type   = "viewer-request"
        function_arn = aws_cloudfront_function.gw.arn
      }
    }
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

# Onde o app está publicado: a API e a IA leem site_origin (CORS); o deploy do app (pages.yml) lê bucket e distribuição.
# Fora do estado sensível; String simples.
resource "aws_ssm_parameter" "site" {
  for_each = {
    site_origin       = "https://${aws_cloudfront_distribution.this.domain_name}"
    site_bucket       = aws_s3_bucket.site.bucket
    site_distribution = aws_cloudfront_distribution.this.id
  }
  name  = "/${var.project}/${var.env}/config/${each.key}"
  type  = "String"
  value = each.value
}
