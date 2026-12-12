# Project template - task runner. `make help` lists every target.
# The loop and review targets implement docs/protocol.md; the
# quality targets implement ADR-0004.

UV := uv
GABARIT := $(UV) run gabarit
CONSOLE_SCRIPT := $(UV) run notify
DAY_TAG := daily-$(shell date +%F)
PARENT ?= ..

.DEFAULT_GOAL := help
.PHONY: help install lint format typecheck imports test check check-fast gates security build \
        english-only adr-sequence audit-cards labels day-start smoke-test mutate notify review review-commit pipeline merge-pr \
        sync-main verify-protection probe-merge loop loop-pool clean \
        node-typecheck node-lint node-structure node-test node-coverage node-bench node-build node-bundle node-e2e check-node node-mutate

help: ## List available targets with their description.
	@grep --extended-regexp '^[a-z-]+:.*?## ' $(MAKEFILE_LIST) \
		| awk 'BEGIN {FS = ":.*?## "}; {printf "  %-14s %s\n", $$1, $$2}'

install: ## Install the environment and the pre-commit hooks.
	$(UV) sync --locked
	$(UV) run pre-commit install --hook-type pre-commit --hook-type commit-msg \
		--hook-type pre-push

lint: ## Lint every file (Ruff, ADR-0002/0004).
	$(UV) run ruff check .

format: ## Format every file in place (Ruff).
	$(UV) run ruff format .

english-only: ## Fail on French artifacts over the repository (ADR-0008 G4/N4).
	$(GABARIT) english-only

adr-sequence: ## Fail on a broken ADR series: duplicates, gaps, misnamed files (issue #21).
	$(GABARIT) adr-sequence

audit-cards: ## List the card-less changes on daily since the morning restore point (issue #22).
	$(GABARIT) audit-cards

labels: ## Create the protocol labels on GitHub when missing (gh).
	$(GABARIT) labels
typecheck: ## Run the reference type checker (mypy strict, ADR-0003).
	$(UV) run mypy tools/notify/src tools/notify/tests

imports: ## Verify the onion layer contract (import-linter, ADR-0002).
	$(UV) run lint-imports

test: ## Run the full test suite, branch coverage reported (ADR-0004).
	$(UV) run pytest

check: english-only adr-sequence lint typecheck imports test ## Full quality gate: run before reporting work (issue #191).

gates: ## Run every activated gate through the local runner (issue #191).
	$(GABARIT) gates

check-fast: ## Run the fast tier of the local machine gate (issue #191).
	$(GABARIT) gates --tier fast

security: ## Secret scan of the whole history (gitleaks, ADR-0004).
	gitleaks git --no-banner --redact .

build: ## Build the wheel and the sdist (ADR-0001).
	$(UV) build
day-start: ## Tag the morning restore point on `daily` (docs/protocol.md).
	git tag "$(DAY_TAG)"

smoke-test: ## Verify the notification pipeline via console delivery.
	$(CONSOLE_SCRIPT) smoke

mutate: ## Run mutation testing (ADR-0004; EOD on daily).
	$(UV) run mutmut run

# Node verification chain of the TypeScript product (issue 03): thin
# Make sugar over the npm scripts, replayed by the CI verify job.
node-typecheck: ## Typecheck both tsconfigs of the product (issue 03).
	npm run typecheck

node-lint: ## Lint the product (issue 03).
	npm run lint

node-structure: ## Run the structure checker (issue 03).
	npm run structure

node-test: ## Run the product harness runner (issue 03).
	npm test

node-coverage: ## Harness runner with the 85% line floor on the kernel and the app layers (issues 03 and 17).
	npm run coverage

node-bench: ## Kernel benchmarks under an exposed collector (issue 17).
	npm run bench

node-build: ## Build the frontend (issue 03).
	npm run build

node-bundle: ## Measure the built bundle against the 400 KB budget (issue 43).
	node harnesses/frontend/bundle-check.ts

node-e2e: ## Run the end-to-end suite against the built app (issue 44).
	npm install --no-save "@playwright/test@^1.49.0"
	npx playwright install --with-deps chromium
	npm run e2e

node-mutate: ## Real mutation run of the product (issue 03).
	npm run mutate

check-node: node-typecheck node-structure node-lint node-test node-coverage node-bench node-build node-bundle ## Full Node verification chain (issues 03 and 17, budget of 43).

notify: ## Notify the owner: make notify severity=... message=... [issue-identifier=...]
	$(CONSOLE_SCRIPT) send \
		--severity "$(severity)" \
		--message "$(message)" \
		--issue-identifier "$(issue_identifier)"

review: ## Run the per-commit review of pull request PR=N (ADR-0006).
	$(GABARIT) review --pr-number $(PR)

review-commit: ## Post the birth verdict of the local HEAD commit on pull request PR=N (ADR-0026).
	$(GABARIT) review-commit --pr-number $(PR)

pipeline: ## Run pull request PR=N to landed: review, rework on findings, merge (ADR-0025).
	$(GABARIT) pipeline --pr-number $(PR)

merge-pr: ## Merge pull request PR=N into daily after review and CI (ADR-0005).
	$(GABARIT) merge-pr --pr-number $(PR)

sync-main: ## Prove the daily-to-main range, post the record; MERGE=1 only on human order (ADR-0016).
	$(GABARIT) sync-main --pr-number $(PR) $(if $(MERGE),--merge)

verify-protection: ## Verify the GitHub merge settings and branch protections (ADR-0016).
	$(GABARIT) protection

probe-merge: ## Replay this branch onto BASE=origin/daily, probe each commit (ADR-0008 N5/H5).
	$(GABARIT) probe-merge --base-ref "$(BASE)"
loop: ## Run the unattended loop: poll the loop-control issue (ADR-0015, ADR-0025).
	$(GABARIT) loop
loop-pool: ## Run ONE loop agent across the sibling instances under PARENT (rotation, once mode).
	$(GABARIT) loop-pool --parent "$(PARENT)"
clean: ## Remove caches, build outputs and mutation cache.
	rm -rf .pytest_cache .mypy_cache .ruff_cache .mutmut-cache htmlcov \
		build dist .coverage coverage.xml .review .gates
	find . -name __pycache__ -type d -prune -exec rm -rf {} +
