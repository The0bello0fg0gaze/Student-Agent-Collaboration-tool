-- Runs once on fresh PostgreSQL volume initialization.
-- Creates a non-superuser role (NOBYPASSRLS) so PostgreSQL Row-Level Security
-- policies are strictly enforced on all application and test queries.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'board_app') THEN
        CREATE ROLE board_app LOGIN PASSWORD 'board_app_dev' NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
    END IF;
END
$$;

SELECT 'CREATE DATABASE work_board_test'
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = 'work_board_test')\gexec

GRANT CONNECT ON DATABASE work_board TO board_app;
GRANT CONNECT ON DATABASE work_board_test TO board_app;
