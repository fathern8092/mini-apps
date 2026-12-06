# Kin's Cookbook backup and recovery

These backups belong to the `fathern8092/mini-apps` GitHub repository. They remain accessible through GitHub if the Kin's Cookbook service at `chatgpt.site` stops working. They do not require access to ChatGPT or to the original service to read or download.

## Where to find your copies

- **Latest backup:** <https://github.com/fathern8092/mini-apps/tree/recipe-backups>
- **Earlier backups:** <https://github.com/fathern8092/mini-apps/commits/recipe-backups/>
- **Backup job:** <https://github.com/fathern8092/mini-apps/actions/workflows/recipe-backup.yml>
- **App and service source:** <https://github.com/fathern8092/mini-apps/tree/main/recipes>

Open the backup branch in GitHub and choose **Code → Download ZIP** for a complete downloadable copy. An older commit can also be browsed or downloaded. Store a ZIP on a computer or another drive if you want an additional copy outside GitHub.

The backup branch contains:

| File or folder | Contents |
| --- | --- |
| `backups/cookbook.json` | All recipe titles, serving information, tags, ingredient groups, method steps, notes and photo references. Photo references point to files inside the backup. |
| `backups/photos/` | The actual photo files, named by their content hashes. |
| `backups/manifest.json` | Capture time, source revision and checksums used to verify the backup. |
| `recipes/tools/` and `recipes/model.js` | Recovery tooling and the recipe-format validator. |
| `README.md` | These recovery instructions. |

You can read the JSON as ordinary text and open the images without running the app. Recipes with no photo have no image file to copy.

## What runs automatically

GitHub Actions attempts a backup each Sunday at 02:23 UTC, which is 09:23 in Bangkok. It also runs when the backup tooling changes on `main`, and can be triggered manually with **Run workflow**. A successful backup commits a new capture timestamp even if no recipe changed, providing a visible record of successful checks and continuing repository activity.

All recipe data and required image files must be retrieved and validated before the workflow commits the new snapshot. An unavailable service, invalid response, suspicious data regression or missing photo causes a failure and leaves the published backup unchanged. Do not treat a failed run as a successful empty backup.

Backups remain as files and Git history in the repository; no automatic retention period is imposed by this workflow. The schedule is a best-effort GitHub schedule, not a promise that every run will execute at an exact time. Public-repository schedules can be disabled after inactivity, and workflows can also be paused manually. Look at the manifest's capture time and the workflow results to confirm freshness. A missed run does not remove previous copies.

## Recovery principles

1. Download a complete backup and keep that original copy untouched.
2. Verify the checksums before using the copy for restoration.
3. Read `backups/cookbook.json` and inspect the photos to confirm the version is the one you want.
4. Prepare import files with the included recovery tool. It embeds the backed-up photo bytes so imports do not depend on the failed original photo URLs.
5. Import into an available Kin's Cookbook service, or use the structured recipe files and images to rebuild on a different host.
6. Read the restored recipes back and verify the content and images before relying on the replacement service.

After extracting the backup ZIP, install Node.js 24 or newer if it is not already available. From the extracted folder, run:

```sh
node recipes/tools/backup.mjs restore --input backups --output restored
```

This verifies the snapshot and writes one or more files such as `restored/import-001.json`. Use a new or empty output folder. Import the files one at a time using the destination app's **Recipe options → Import recipes** command. The files contain the actual photo bytes and are divided to fit the API's request-size limit. The tool does not contact or modify a live service. If verification fails, stop and use a different verified backup rather than bypassing the check.

To capture an additional backup manually from the current service, use the tooling in the main branch:

```sh
node recipes/tools/backup.mjs --output new-backup --previous path/to/previous/backups
```

For the first capture only, omit `--previous`. Keep subsequent backups connected to the previous snapshot so disappearance of recipes or a source revision regression can be detected.

The live app's import merges the supplied IDs and replaces matching recipes. **It does not delete additional recipes already in the destination.** For an exact restoration of a snapshot, restore into a new empty cookbook or review any additional destination recipes separately. Do not overwrite a working cookbook without checking newer changes first.

The backup supports uploaded photos served by the current Kin's Cookbook service and image files hosted beside the GitHub Pages app, including relative app image paths. It rechecks the allowed origin and path after redirects. An imported photo from another website causes the backup to fail safely: upload that image through the app, or deliberately extend and review the backup tool's allowed sources before relying on it. It never quietly omits an unsupported photo.

The backup preserves the original image files. Recovery must fit three separate API limits: 1,000,000 characters for an embedded photo source, 1,500,000 UTF-8 bytes for one normalized recipe, and 8,000,000 bytes for a complete import request. The tool splits requests below the last limit. A recipe that fitted online with a short photo URL can still exceed the individual recipe limit when the photo bytes are embedded for recovery. If either photo or recipe limit is exceeded, recovery stops before creating import files and leaves the backup intact.

For a combined recipe-and-photo size failure, make a separate working copy of the affected recipe with `photo` set to `null`, import its text, then add the archived image through **Edit details → Choose a photo**. Alternatively, host the preserved image on the replacement host and use its HTTPS address. If the image itself exceeds the upload limit, retain the original and deliberately create a smaller copy or host the original separately. Make these adjustments in working copies; keep the downloaded backup and its checksums unchanged.

The frontend source and the service handlers/schema are versioned in the main repository. The current service was deployed through ChatGPT Sites; moving the editable app elsewhere requires deploying an equivalent backend and updating the frontend's API address. The backup protects the content and images; it does not automatically replace a failed hosting service.
