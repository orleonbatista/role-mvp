#!/usr/bin/env bash
# Executado pelo workflow .github/workflows/infra.yml.
#   STACK  = bootstrap | test
#   ACTION = plan | apply | destroy | output | secrets
#   EXTRA  = "-var nome=valor ..." (opcional, validado)
# Toda a saída vai pra /tmp/ci.log, que o workflow sobe pro S3 (lido pelo AWS MCP).
set -euo pipefail

: "${STACK:?}"; : "${ACTION:?}"; : "${STATE_BUCKET:?}"; : "${AWS_REGION:?}"
EXTRA="${EXTRA:-}"
if [[ -n "$EXTRA" && ! "$EXTRA" =~ ^(-var\ [a-z_]+=[A-Za-z0-9_.:-]+\ ?)+$ ]]; then
  echo "EXTRA inválido: $EXTRA" >&2; exit 2
fi

echo "== $STACK / $ACTION  ($(date -u +%FT%TZ))  sha=${GITHUB_SHA:-local}"

if [[ "$ACTION" == "secrets" ]]; then
  # Copia os segredos do GitHub (env SECRET_*) pro Parameter Store. Valor nunca é impresso.
  n=0
  for var in $(compgen -e | grep '^SECRET_' || true); do
    val="${!var}"; [[ -z "$val" ]] && continue
    name="$(echo "${var#SECRET_}" | tr 'A-Z' 'a-z')"
    aws ssm put-parameter --region "$AWS_REGION" --name "/role/test/secrets/$name" --type SecureString --overwrite --value "$val" >/dev/null
    echo "gravado: $name"; n=$((n+1))
  done
  echo "$n segredo(s) gravado(s)"
  exit 0
fi

case "$STACK" in
  bootstrap) DIR=infra/bootstrap; VARS=() ;;
  test)      DIR=infra/envs/test; VARS=(-var-file=test.tfvars) ;;
  *) echo "STACK desconhecido: $STACK" >&2; exit 2 ;;
esac
# shellcheck disable=SC2206
[[ -n "$EXTRA" ]] && VARS+=($EXTRA)

# a Lambda da API é o backend do apps/api empacotado (pg, SDK, esbuild): monta antes do plan/apply
if [[ "$STACK" == test && "$ACTION" != output ]]; then
  (cd apps/api && npm ci --no-audit --no-fund --loglevel=error && node build.mjs --log-level=warning)
fi

cd "$DIR"
terraform init -input=false -no-color -backend-config="bucket=$STATE_BUCKET" -backend-config="region=$AWS_REGION"

case "$ACTION" in
  plan)    terraform plan    -input=false -no-color "${VARS[@]}" ;;
  apply)   terraform apply   -input=false -no-color -auto-approve "${VARS[@]}"; terraform output -no-color ;;
  destroy) terraform destroy -input=false -no-color -auto-approve "${VARS[@]}" ;;
  output)  terraform output  -no-color ;;
  *) echo "ACTION desconhecida: $ACTION" >&2; exit 2 ;;
esac
echo "== fim ok"
