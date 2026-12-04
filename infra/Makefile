# rolê · infra AWS
# Requisitos: terraform >= 1.11, aws cli v2 autenticada (aws sso login ou perfil), bash.
# Variáveis: AWS_PROFILE (perfil), KEEP=1 (snapshot no down), RESTORE=<snapshot> (no up).

SHELL       := /bin/bash
ENV_DIR     := envs/test
TF          := terraform
REGION      ?= us-east-2
TFVARS      := -var-file=test.tfvars
STATE_BUCKET = $(shell cd bootstrap && $(TF) output -raw state_bucket 2>/dev/null)
STAMP       := $(shell date +%Y%m%d-%H%M)

.PHONY: help bootstrap init plan up down secrets health web freio-on freio-off nuke fmt validate

help:
	@grep -E '^[a-z-]+:.*?##' $(MAKEFILE_LIST) | sed 's/:.*##/ —/'

bootstrap: ## 1ª vez: cria estado, guarda de custo e OIDC; migra o estado local pro S3
	cd bootstrap && $(TF) init && $(TF) apply
	cd bootstrap && printf 'terraform {\n  backend "s3" {\n    bucket       = "%s"\n    key          = "bootstrap/terraform.tfstate"\n    region       = "$(REGION)"\n    encrypt      = true\n    use_lockfile = true\n  }\n}\n' "$$($(TF) output -raw state_bucket)" > backend.tf
	cd bootstrap && $(TF) init -migrate-state -force-copy
	@echo "Confirme as inscrições de e-mail dos tópicos de alerta e freio."

init: ## Inicializa o ambiente com o bucket de estado do bootstrap
	cd $(ENV_DIR) && $(TF) init -reconfigure -backend-config="bucket=$(STATE_BUCKET)" -backend-config="region=$(REGION)"

plan: init ## Mostra o que muda
	cd $(ENV_DIR) && $(TF) plan $(TFVARS) $(if $(RESTORE),-var restore_snapshot_id=$(RESTORE))

up: init ## Sobe o ambiente (RESTORE=<snapshot> recria o banco a partir dele)
	cd $(ENV_DIR) && $(TF) apply $(TFVARS) $(if $(RESTORE),-var restore_snapshot_id=$(RESTORE))
	@$(MAKE) --no-print-directory health

down: init ## Derruba o ambiente (KEEP=1 tira snapshot final do RDS antes). Bootstrap e segredos ficam
	cd $(ENV_DIR) && $(TF) destroy $(TFVARS) $(if $(KEEP),-var final_snapshot_name=role-test-final-$(STAMP))
	@$(if $(KEEP),echo "Snapshot: role-test-final-$(STAMP)  ->  make up RESTORE=role-test-final-$(STAMP)")

secrets: ## Preenche as chaves no Parameter Store (fora do Terraform)
	AWS_REGION=$(REGION) bash scripts/secrets.sh

health: ## Testa CloudFront -> API (VPC) -> DynamoDB e CloudFront -> IA -> Invoke da API
	@URL=$$(cd $(ENV_DIR) && $(TF) output -raw url); \
	echo "$$URL"; curl -fsS "$$URL/api/health"; echo; curl -fsS "$$URL/ai/health"; echo

web: ## Publica o front (build do Vite) no S3 e invalida o cache
	cd ../apps/web && npm run build -- --base=/
	BUCKET=$$(cd $(ENV_DIR) && $(TF) output -raw site_bucket); DIST=$$(cd $(ENV_DIR) && $(TF) output -raw distribution_id); \
	aws s3 sync ../apps/web/dist "s3://$$BUCKET" --delete --exclude manutencao.html && \
	aws cloudfront create-invalidation --distribution-id "$$DIST" --paths '/*' >/dev/null && echo "publicado"

freio-on: ## Aciona o freio à mão (concorrência 0 nas Lambdas públicas)
	aws lambda invoke --region $(REGION) --function-name role-freio --payload '{}' --cli-binary-format raw-in-base64-out /dev/stdout

freio-off: ## Religa as Lambdas depois do freio
	aws lambda invoke --region $(REGION) --function-name role-freio --payload '{"action":"off"}' --cli-binary-format raw-in-base64-out /dev/stdout

fmt: ## Formata
	$(TF) fmt -recursive

validate: ## Valida sem credencial (sem backend)
	cd bootstrap && $(TF) init -backend=false -input=false >/dev/null && $(TF) validate
	cd $(ENV_DIR) && $(TF) init -backend=false -input=false >/dev/null && $(TF) validate

nuke: ## Fim do teste: apaga TUDO na conta (aws-nuke). Pede confirmação
	@echo "Isso apaga todos os recursos da conta $$(aws sts get-caller-identity --query Account --output text)."
	@read -p "Digite NUKE para continuar: " c; [ "$$c" = "NUKE" ]
	aws-nuke run --config scripts/nuke.yaml --no-dry-run
