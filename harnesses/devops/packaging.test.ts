import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

// Pins the packaging contract of issue 05: the Dockerfile, the compose
// files (loopback-only publishing, PostgreSQL with first-start schema
// init, development hot reload), the documented environment variables
// and the truthfulness of docs/deployment.md. Static by design, so the
// harness runs wherever the node test runner does, with or without a
// Docker daemon.

const DOCKERFILE = readFileSync("Dockerfile", "utf8");
const DOCKERIGNORE = readFileSync(".dockerignore", "utf8");
const COMPOSE = readFileSync("docker-compose.yml", "utf8");
const COMPOSE_DEV = readFileSync("docker-compose.dev.yml", "utf8");
const INIT_SQL = readFileSync("docker/postgres/initdb/001-init.sql", "utf8");
const DEPLOYMENT_DOC = readFileSync("docs/deployment.md", "utf8");
const ENV_EXAMPLE = readFileSync(".env.example", "utf8");

const LOOPBACK_APP_PUBLISH = /"127\.0\.0\.1:4173:4173"/;
const LOOPBACK_VITE_PUBLISH = /"127\.0\.0\.1:5173:5173"/;
const ANY_WIDE_PUBLISH = /"(?!127\.0\.0\.1:)[^"]*:\d+:\d+"/;
const INITDB_MOUNT = "./docker/postgres/initdb:/docker-entrypoint-initdb.d";
const TEMPLATE_PLACEHOLDER = "deploys nothing";

void describe("packaging (issue 05)", () => {
  void it("Dockerfile is a multi-stage, non-root image running the Node server", () => {
    const stages = DOCKERFILE.match(/^FROM .+ AS /gm) ?? [];
    assert.ok(stages.length >= 2, "expected a build stage and a runtime stage");
    assert.match(DOCKERFILE, /^FROM node:24-alpine AS runtime$/m);
    assert.match(DOCKERFILE, /^USER node$/m);
    assert.match(DOCKERFILE, /^CMD \["node", "server\/main\.ts"\]$/m);
    assert.match(DOCKERFILE, /^HEALTHCHECK /m);
    assert.match(DOCKERFILE, /\/api\/health/);
  });

  void it(".dockerignore keeps secrets and installed trees out of image contexts", () => {
    assert.match(DOCKERIGNORE, /^\.env$/m);
    assert.match(DOCKERIGNORE, /^node_modules$/m);
    assert.match(DOCKERIGNORE, /^dist$/m);
  });

  void it("compose publishes the app on host loopback only, next to PostgreSQL", () => {
    assert.match(COMPOSE, LOOPBACK_APP_PUBLISH);
    assert.doesNotMatch(COMPOSE, ANY_WIDE_PUBLISH);
    assert.match(COMPOSE, /image: postgres:17-alpine/);
    assert.match(COMPOSE, /pg_isready/);
    assert.match(COMPOSE, /condition: service_healthy/);
    assert.ok(COMPOSE.includes(INITDB_MOUNT), "first-start schema init must be mounted");
    assert.match(COMPOSE, /postgres-data:\/var\/lib\/postgresql\/data/);
  });

  void it("compose initializes the database schema at first start", () => {
    assert.match(INIT_SQL, /CREATE SCHEMA IF NOT EXISTS layered_data;/);
  });

  void it("the development override provides hot reload under compose", () => {
    assert.match(COMPOSE_DEV, /node --watch server\/main\.ts/);
    assert.match(COMPOSE_DEV, /npm run dev/);
    assert.match(COMPOSE_DEV, /^\s+- \.\/server:\/app\/server$/m);
    assert.match(COMPOSE_DEV, /^\s+- \.\/src:\/app\/src$/m);
    assert.match(COMPOSE_DEV, LOOPBACK_APP_PUBLISH);
    assert.match(COMPOSE_DEV, LOOPBACK_VITE_PUBLISH);
    assert.doesNotMatch(COMPOSE_DEV, ANY_WIDE_PUBLISH);
  });

  void it(".env.example documents the deployment variables without any secret", () => {
    assert.match(ENV_EXAMPLE, /^HOST=127\.0\.0\.1$/m);
    assert.match(ENV_EXAMPLE, /^PORT=4173$/m);
    assert.match(ENV_EXAMPLE, /^POSTGRES_PASSWORD=$/m);
  });

  void it("docs/deployment.md is the instance document, not the template placeholder", () => {
    assert.ok(!DEPLOYMENT_DOC.includes(TEMPLATE_PLACEHOLDER), "template placeholder must be gone");
    assert.match(DEPLOYMENT_DOC, /docker compose/);
    assert.match(DEPLOYMENT_DOC, /127\.0\.0\.1/);
    assert.match(DEPLOYMENT_DOC, /reverse proxy/);
    assert.match(DEPLOYMENT_DOC, /TLS|HTTPS/);
    assert.match(DEPLOYMENT_DOC, /production checklist/i);
  });
});
