-- postgres.sql - role + database for the rich-list indexer (../indexer).
-- Idempotent. Localhost only: bootstrap.sh sets listen_addresses = 'localhost' and
-- Ubuntu's default pg_hba.conf only admits the local socket and 127.0.0.1/::1.
--
-- Run (the password never touches shell history if you use read -s):
--   read -rs SCRYPT_PW && export SCRYPT_PW
--   sudo -u postgres psql -v ON_ERROR_STOP=1 -v scrypt_password="$SCRYPT_PW" -f postgres.sql
--   unset SCRYPT_PW
--
-- Indexer connection string (keep it in the indexer's env file, mode 0600):
--   postgres://scrypt:<password>@127.0.0.1:5432/scrypt

\set ON_ERROR_STOP on

-- Refuse to run without a password variable.
\if :{?scrypt_password}
\else
  \echo 'ERROR: pass -v scrypt_password=... (see header)'
  \quit
\endif
SELECT length(:'scrypt_password') >= 16 AS pw_ok \gset
\if :pw_ok
\else
  \echo 'ERROR: scrypt_password must be at least 16 characters'
  \quit
\endif

-- Role: create once, (re)set password every run.
SELECT 'CREATE ROLE scrypt LOGIN'
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'scrypt') \gexec
ALTER ROLE scrypt WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION
  CONNECTION LIMIT 50 PASSWORD :'scrypt_password';

-- Database owned by the role.
SELECT 'CREATE DATABASE scrypt OWNER scrypt ENCODING ''UTF8'' TEMPLATE template0'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'scrypt') \gexec

-- Only the owner (and superusers) may connect.
REVOKE ALL ON DATABASE scrypt FROM PUBLIC;
GRANT CONNECT, TEMPORARY ON DATABASE scrypt TO scrypt;

\connect scrypt
-- PostgreSQL 15+ already revokes CREATE on schema public from PUBLIC; make it explicit
-- and hand the schema to the indexer role.
REVOKE ALL ON SCHEMA public FROM PUBLIC;
ALTER SCHEMA public OWNER TO scrypt;

-- Session defaults for the indexer role (adjust once the indexer's queries are known).
ALTER ROLE scrypt IN DATABASE scrypt SET statement_timeout = '15min';
ALTER ROLE scrypt IN DATABASE scrypt SET idle_in_transaction_session_timeout = '10min';

\echo 'OK: role scrypt and database scrypt are ready (localhost only).'
