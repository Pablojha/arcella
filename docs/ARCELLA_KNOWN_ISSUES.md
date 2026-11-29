# Arcella: known issues

Open issues that aren't bugs in finished work. The feature gaps are in [ARCELLA_FEATURE_AUDIT.md](ARCELLA_FEATURE_AUDIT.md).

| Issue | Why it's open | Until it's fixed |
|---|---|---|
| `/admin` doesn't require two-factor sign-in | Its queues are where the work is done, and HQ links to them; requiring it there would lock out staff who haven't set it up yet | Planned for the release after HQ: turn it on once every staff member has two-factor sign-in |
| An overturned appeal can't bring removed content back | Removal deletes content and its files for good (as members are promised) | The member is told they may post it again |
| There's no DAU or MAU history before Phase 1 is deployed | Activity is counted from release day; past days can't be rebuilt | The dashboard will show the date counting started |
| Sign-up and reset codes don't send in production | The Gmail SMTP app password isn't set on Render | Owner sets `SMTP_PASS` on Render |
| AI features are off | `ANTHROPIC_API_KEY` isn't set | Owner sets it on Render, if wanted |
| Deploys can't be checked from tooling | The saved Render API token has expired | Owner signs in to Render again by device code |
| Community members are kept as a list on the community | Matches firms and fits tens of thousands of members per community | Move to a membership collection if one community nears 100,000 members |
| Availability shows "not connected" | No uptime monitor is set up (free options exist, such as UptimeRobot's free plan, but it's an outside account) | Owner creates a monitor on `/api/health`; it can then be linked in |
| Someone offboarded and later given a site role doesn't get HQ back automatically | Their offboarded record stays as history | Invite them again from People |
| While Arcella has one super admin, their high-risk changes apply without a second person | A two-person rule needs two people; the change is recorded as approved by its only holder | Give a second trusted person super admin with two-factor sign-in |
| CI runs on `main` and pull requests, not on branch pushes | The workflow's triggers | Open a pull request from `hq` to run CI before merging |
| The legal pages show placeholders | The operator's details and legal decisions are missing (`docs/COMPLIANCE.md`) | Owner fills in `frontend/src/config/site.js` |
