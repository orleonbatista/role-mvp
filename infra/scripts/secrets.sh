#!/usr/bin/env bash
# Preenche os segredos no Parameter Store (SecureString, chave aws/ssm, grátis).
# Fica FORA do Terraform: não vai pro estado e sobrevive ao `make down`.
# Uso: make secrets            (pergunta cada chave; Enter mantém a atual)
#      make secrets ONLY=gemini_api_key
set -euo pipefail

PROJECT="${PROJECT:-role}"
ENV="${ENV_NAME:-test}"
REGION="${AWS_REGION:-sa-east-1}"
BASE="/${PROJECT}/${ENV}/secrets"

KEYS=(
  "gemini_api_key:Chave da API do Gemini"
  "groq_api_key:Chave da API da Groq"
  "openrouter_api_key:Chave da API do OpenRouter"
  "google_places_api_key:Chave do Google Places (servidor)"
  "google_oauth_client_id:Client ID do OAuth do Google (login)"
  "google_oauth_client_secret:Client secret do OAuth do Google (login)"
  "fcm_service_account_json:JSON da conta de serviço do FCM (push Android)"
  "apns_p8_key:Chave .p8 do APNs (push iOS)"
)

for item in "${KEYS[@]}"; do
  name="${item%%:*}"; label="${item#*:}"
  if [[ -n "${ONLY:-}" && "$ONLY" != "$name" ]]; then continue; fi
  if aws ssm get-parameter --region "$REGION" --name "$BASE/$name" >/dev/null 2>&1; then state="(já existe)"; else state="(vazio)"; fi
  read -r -s -p "$label $state: " value; echo
  if [[ -z "$value" ]]; then echo "  mantido"; continue; fi
  aws ssm put-parameter --region "$REGION" --name "$BASE/$name" --type SecureString --overwrite --value "$value" >/dev/null
  echo "  gravado"
  unset value
done
echo "Pronto. Nada foi impresso nem salvo em disco."
