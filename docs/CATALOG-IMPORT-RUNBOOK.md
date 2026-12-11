# Catalog import runbook (idea 4)

Fills `catalog_sets` and `catalog_cards` on prod from the Pokémon TCG API, while it still works.
**Do it by mid-December 2026.** The API keys die on 2027-03-01, and the API already fails about half its calls.

Only Borty runs this: it needs the Supabase **service role key**. Never commit that key or paste it into a chat.

Takes about 1 hour. Most of it is waiting for the import, which takes about 20 to 40 minutes.

## 0. Before you start
- You don't need to merge anything first. The import only needs this branch checked out locally.
- Needs **Node 22.14 or newer** (`node -v`). That's the version it was checked on.
- Use PowerShell in the main repo folder: `C:\Users\james\Documents\1TradeVault\TradeVaultFirstEd`.
- That folder's `.env.local` already has `NEXT_PUBLIC_SUPABASE_URL` and `POKEMON_TCG_API_KEY`.

## 1. Apply migration 019 on prod (about 5 min)
1. Open the Supabase dashboard, then project **BortyTradeHub**, then **SQL Editor**.
2. Paste the whole of `supabase/migrations/019_card_catalog.sql` and click **Run**.
   - It's additive. It only adds 2 empty tables, with public read and no client writes.
   - **Don't use `supabase db push`.** Prod's migration history doesn't match the repo, so it would try to re-run old files.
3. Check it worked:
   ```sql
   select count(*) from public.catalog_sets;   -- 0
   select count(*) from public.catalog_cards;  -- 0
   ```

## 2. Get the branch (about 3 min)
```powershell
git fetch origin
```
```powershell
git checkout feat/idea4-card-catalog
```
```powershell
npm ci
```

## 3. Dry run: reads only, writes nothing (about 20 to 40 min)
```powershell
node --env-file=.env.local --experimental-strip-types scripts/import-catalog.ts --sets=all --out=catalog-dryrun.json
```
- Each set prints one line, for example `sv6           226 cards, TCGdex  226, matched 226/226`.
- At the end you should see about **176 sets and 20k cards**.
- If some sets fail, it prints a line like `--sets=sv3,swsh9`. That's fine: the next step retries them.
- `catalog-dryrun.json` is a local copy. Delete it afterwards. It's not needed and shouldn't be committed.

## 4. Real run: writes to prod
1. Copy the service role key from the Supabase dashboard: **Project Settings**, then **API Keys**, then the `service_role` (secret) key.
2. Set it **for this PowerShell window only**, by pasting it between the quotes:
   ```powershell
   $env:SUPABASE_SERVICE_ROLE_KEY = "paste-key-here"
   ```
3. Run the import:
   ```powershell
   node --env-file=.env.local --experimental-strip-types scripts/import-catalog.ts --sets=all --apply
   ```
   - It ends with `Written to Supabase.`
   - If sets failed, it still writes all the others, then prints `Re-run just those with: --sets=...`.
   - Re-run only those sets, swapping in the ids it printed, as many times as needed. Re-runs are safe because rows are upserted.
     ```powershell
     node --env-file=.env.local --experimental-strip-types scripts/import-catalog.ts --sets=sv3,swsh9 --apply
     ```
4. Remove the key from the window:
   ```powershell
   Remove-Item Env:SUPABASE_SERVICE_ROLE_KEY
   ```

## 5. Check on prod (about 2 min)
```sql
select count(*) from public.catalog_sets;    -- about 176
select count(*) from public.catalog_cards;   -- about 20,000
-- Sets users own that TCGdex can't cover. These must be in the catalog:
select id, name, total from public.catalog_sets where id in ('me55c', 'fut20');
-- Every set your users own should be present (expect 0 rows):
select distinct uc.set_id from public.user_cards uc
left join public.catalog_sets cs on cs.game = 'pokemon' and cs.id = uc.set_id
where uc.set_id is not null and cs.id is null;
```

## 6. Tell Claude
Post the row counts and any sets that still fail. Next steps (Claude builds them):
- catalog-first reads for sets and cards
- catalog search
- an image fallback
- a price source decision

These are steps 5 to 10 in the 2026-12-07 ship plan.

## Rollback
The tables are new and nothing on the live site depends on them yet. To undo:
```sql
drop table if exists public.catalog_cards;
drop table if exists public.catalog_sets;
```
