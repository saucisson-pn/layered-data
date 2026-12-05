-- First-start initialization for the local PostgreSQL container (issue 05).
-- The postgres image runs every *.sql file in /docker-entrypoint-initdb.d
-- once, in name order, when the data volume is empty. Later milestones grow
-- the schema by adding numbered migration files here (issue 06 creates the
-- first table); files are never edited in place once the volume exists.
CREATE SCHEMA IF NOT EXISTS layered_data;
