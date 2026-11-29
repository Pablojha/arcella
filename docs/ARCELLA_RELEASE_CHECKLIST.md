# Arcella: release checklist

A push to `main` deploys the API (Render) and the website (Vercel). Use this list for every HQ phase merged into `main`, and only with the owner's approval.

## Before merging

1. CI is green on the `hq` branch (API tests, website build, Playwright).
2. The phase's entry in [ARCELLA_PROGRESS.md](ARCELLA_PROGRESS.md) is complete, and any open item is listed in [ARCELLA_KNOWN_ISSUES.md](ARCELLA_KNOWN_ISSUES.md).
3. Any new environment variable is in `backend/.env.example` and set on Render or Vercel.
4. **Back up production** (free; on the owner's computer, never committed):
   - In Atlas → Network Access, add your current IP temporarily. The list normally allows only Render.
   - Run `docker run --rm -v "%cd%\backups:/backup" mongo:7 mongodump --uri "<MONGODB_URI from Render>" --out /backup/<date>`.
   - Remove your IP from the list again. Keep the folder somewhere private: it holds member data.

## After merging

1. Wait for Render and Vercel to finish deploying, then check that `https://arcella-api-pablojha.onrender.com/api/health` answers `{"ok":true}`.
2. Check Render's logs for the start-up steps: "Opened N HQ cases for work that was already waiting" on the first HQ deploy, and no errors.
3. Sign in on the website and open the pages the release changed. For the first HQ release:
   - Turn on two-factor sign-in.
   - Open More → Arcella HQ and check the command centre, Workflows, People and Departments.
   - Check that a member account (not staff) gets "not found" at `/hq`.

## Rolling back

Redeploy the previous commit from the Render and Vercel dashboards. Every HQ change is additive, so the previous build runs on the new data ([ARCELLA_MIGRATION_PLAN.md](ARCELLA_MIGRATION_PLAN.md)). Restore from the backup (`mongorestore`) only if data was damaged, and only after deciding it with the owner.
