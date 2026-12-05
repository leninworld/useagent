-- fast-deploy: expansion-safe
-- GitHub's numeric repository id survives a rename or case change. Imported
-- skills learn it on their next scan, import, or resync; null keeps the legacy
-- name key working until then.
ALTER TABLE "skills" ADD COLUMN IF NOT EXISTS "source_repo_id" bigint;
