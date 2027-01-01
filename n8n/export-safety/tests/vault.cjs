// A small stand-in for Supabase Vault, and pgcrypto where Supabase keeps it. Run after "create schema extensions".
exports.VAULT = `create extension pgcrypto schema extensions; create schema vault;
      create table vault.secrets (id uuid primary key default gen_random_uuid(), name text unique, description text, secret text);
      create view vault.decrypted_secrets as select *, secret as decrypted_secret from vault.secrets;
      create function vault.create_secret(new_secret text, new_name text default null, new_description text default '', new_key_id uuid default null) returns uuid
        language sql as $v$ insert into vault.secrets (name, description, secret) values (new_name, new_description, new_secret) returning id $v$;`;
