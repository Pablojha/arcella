# Arcella: known issues

Open issues that aren't bugs in finished work. The feature gaps are in [ARCELLA_FEATURE_AUDIT.md](ARCELLA_FEATURE_AUDIT.md).

| Issue | Why it's open | Until it's fixed |
|---|---|---|
| `/admin` doesn't require two-factor sign-in yet | Its screens move into HQ in Phase 4, which enforces it | Staff should turn on two-factor sign-in now |
| Employees without a site role can't reach HQ from the menu | Invitations come in Phase 2; the More link shows for staff roles only | — |
| There's no DAU or MAU history before Phase 1 is deployed | Activity is counted from release day; past days can't be rebuilt | The dashboard will show the date counting started |
| Sign-up and reset codes don't send in production | The Gmail SMTP app password isn't set on Render | Owner sets `SMTP_PASS` on Render |
| AI features are off | `ANTHROPIC_API_KEY` isn't set | Owner sets it on Render, if wanted |
| Deploys can't be checked from tooling | The saved Render API token has expired | Owner signs in to Render again by device code |
| The legal pages show placeholders | The operator's details and legal decisions are missing (`docs/COMPLIANCE.md`) | Owner fills in `frontend/src/config/site.js` |
