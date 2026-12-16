# Refreshing the dashboard (Windows)

The routine is: **drop a file → run the pipeline → push**. Pushing to `main` makes Cloudflare rebuild and deploy the
dashboard on its own (Workers Builds), and the hub shows the new version at
`https://<your-hub-domain>/dashboards/ecommerce-ops-dashboard/live/` a minute or two later.
Nothing in the hub repo changes for a refresh.

Run every command in a terminal opened in your `ecommerce-ops-dashboard` folder, in this order. Use
`.venv\Scripts\python.exe` and `npm.cmd` as written (PowerShell's script policy blocks `npm` and `activate`).


## Steps

1. Get the latest code:
   ```
   git checkout main
   git pull
   ```
2. Make sure the pipeline's packages match the repo (quick when nothing changed):
   ```
   .venv\Scripts\python.exe -m pip install -r requirements.txt
   ```
3. **New file only:** copy the new report into R2's `raw/` folder. Skip this step to re-run on the newest file
   already in R2. Upload never overwrites a file with the same name, so give a new report a new name.
   Replace the example path with your file's real path (in File Explorer, Shift + right-click the file → **Copy as path**):
   ```
   .venv\Scripts\python.exe -m etl upload "C:\path\to\new-report.xlsx"
   ```
4. Run the pipeline. It reads the newest file in R2, validates it, writes the cleaned Parquet back to R2 and
   rewrites the JSON files in `src\data\`:
   ```
   .venv\Scripts\python.exe -m etl run
   ```
   If validation fails, nothing is written and the live dashboard keeps its current data. The message says why;
   the usual cause is a new order status, which you add to `status_groups` in `datasets\ecommerce-ops.yml`
   (DECISIONS #12) before running step 4 again.
5. Check the site still builds with the new data:
   ```
   npm.cmd ci
   npm.cmd run verify
   ```
   `npm.cmd ci` may print warnings (deprecated package, "moderate severity vulnerabilities", install-scripts not
   allowed). They're about the build tools on your PC, not the published page. Don't run `npm audit fix --force`.
   What matters is that `verify` finishes with no errors.
6. Look at it locally: run `npm.cmd run dev`, open
   http://localhost:4321/dashboards/ecommerce-ops-dashboard/live/ and check the headline, the
   "Refreshed …" date in the footer and a couple of tabs. Press `Ctrl+C` in the terminal to stop it. The localhost
   address only works while `npm.cmd run dev` is running.
7. Confirm only the data changed. `git status` should list files under `src/data/` and nothing else:
   ```
   git status
   ```
8. Save and publish:
   ```
   git add src/data
   git commit -m "Data refresh: <report name>"
   git push
   ```
   The commit prints "N files changed" and the push ends with `main -> main`. "Everything up-to-date" means the
   commit didn't happen: run `git status` and read its message.
9. On GitHub, open the repo's latest commit on `main` and wait for the checks to go green: **CI** and
   **Workers Builds: ecommerce-ops-dashboard**. Then open the live address above, not localhost (a hard refresh, `Ctrl+F5`, skips the
   browser's cache) and check the footer's "Refreshed" date.
10. Back in the terminal, `git status` should say "nothing to commit, working tree clean". Now you can close the window.

## If something goes wrong
- **The live page didn't change:** check the Workers Builds check on the commit. A red check links to the build log
  in Cloudflare; the previous version stays live until a build succeeds.
- **Undo a bad refresh:** `git revert HEAD` then `git push`. Cloudflare redeploys the previous data.
