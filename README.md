# Wing Pattern Lab

Phenotype scanned butterfly wings in the browser — orange patches, eyespots, colour, melanisation, left–right asymmetry — and compare populations.

Everything runs locally in the browser. Images are never uploaded anywhere, so the app can be hosted as a plain static site (GitHub Pages) and used on unpublished material.

**Live app:** `https://YOUR-USERNAME.github.io/REPOSITORY-NAME/` (once GitHub Pages is switched on — see below)

## What it measures

For every wing (left and right forewing, left and right hindwing):

| Group | Measurements |
|---|---|
| Size and shape | length (base to apex), area, aspect ratio, solidity (area ÷ convex hull — drops with tears and wear) |
| Orange patches | number, total area, % of the wing, mean patch area, colour (CIELAB L\*, chroma C\*, hue angle) |
| Eyespots | number, disc diameter, pupil diameter, diameter of the orange surround, position relative to the wing base |
| Melanisation | lightness of the ground colour, % of the wing darker than a threshold, basal and distal thirds, lightness profile from base to apex |

Across specimens:

- **Populations** — every trait plotted by population (or sex, or population × sex) with Welch's t / one-way ANOVA, a permutation test and Benjamini–Hochberg q-values; a trait-vs-trait plot (allometry); a PCA morphospace.
- **Asymmetry** — left and right wings overlaid after registration (where the pattern differs), signed L − R per specimen, directional asymmetry tested against zero, FA1 and FA2 indices.
- **Pattern maps** — all wings registered to their mean (right wings mirrored), giving an average wing, orange-frequency and eyespot-frequency maps per group, and a difference map between two groups.

The app's **Method** tab documents every definition and threshold.

## How to use it

1. **Scan** each specimen with its wings spread on white paper: forewings above hindwings, wing bases toward the centre, the same side (dorsal or ventral) up for every specimen. Keep the scanner, resolution and settings identical; switch off automatic colour correction and sharpening.
2. **Add scans** (JPEG or PNG; TIFF and RAW must be converted first). Several at once is fine.
3. **Calibrate**: the scan resolution is read from the file when it is stored there (EXIF, Photoshop, XMP, JFIF or PNG metadata; values under 150 dpi are treated as placeholders). Otherwise type it — *This scan (dpi)* for one specimen, *All other scans (dpi)* as the default — or click *Measure scale bar* on a ruler in the scan. Without a scale, sizes stay in pixels. Re-saving or resizing an image in some programs drops or falsifies the stored resolution, so analyse the scanner's original files.
4. **Check each specimen** in the *Specimen* tab:
   - click a patch or eyespot to exclude it (click again to restore);
   - shift-click the centre of a missed eyespot to measure it automatically, or use *Draw an eyespot* (centre, then edge) when its edge cannot be found;
   - set *Use this wing for* to *pattern and colour only* when the outline is torn or notched (the app flags likely damage), or *nothing* to exclude it;
   - set *Surface scanned* (upperside or underside);
   - relabel a wing if the layout was unusual.
5. **Label specimens**: type the population, tick *Take population from the file name* (`SiteA_07.jpg` → `SiteA`), or use *Project → Import specimen table* with a CSV like:

   ```
   file,population,sex,id,surface,dpi
   SiteA_07.jpg,Site A,F,A07,dorsal,1200
   ```

6. **Compare** in the *Populations*, *Asymmetry* and *Pattern maps* tabs, one surface at a time (*Surface* filter in Populations).
7. **Export** CSV files (*Export* menu) for statistics in R or Python: one row per specimen, per wing, or per patch/eyespot.
8. **Save the project** (*Project → Save project*) to keep labels, calibration and corrections. Re-opening a project restores the measurements; drop the scans again to see them and to rebuild the pattern maps.

Detection settings apply to every specimen. After changing them, press **Apply to all specimens** before exporting, so all specimens are measured the same way.

## Put it on GitHub Pages

1. Create a new repository on GitHub (public, unless your plan allows Pages on private repositories).
2. Upload the contents of this folder to the top level of the repository (*Add file → Upload files*, then commit).
3. Go to *Settings → Pages*. Under *Build and deployment*, set *Source* to **Deploy from a branch**, choose branch **main** and folder **/ (root)**, then *Save*.
4. After a minute or two the app is live at `https://YOUR-USERNAME.github.io/REPOSITORY-NAME/`.

To run it on your own computer, open a terminal in this folder and run `python3 -m http.server`, then visit <http://localhost:8000>. Opening `index.html` directly also works, but the bundled example scan will not load that way.

## Files

| File | Contents |
|---|---|
| `index.html` | page layout and styles |
| `core.js` | image analysis: wing segmentation, patches, eyespots, colour, registration (no dependencies; also runs in Node) |
| `stats.js` | statistics: Welch's t, ANOVA, permutation test, Benjamini–Hochberg, PCA |
| `charts.js` | SVG charts |
| `app.js` | the interface |
| `example.jpg` | example specimen loaded at start — delete it to start empty |
| `.nojekyll` | tells GitHub Pages to serve the files as they are |

## Limitations and how to deal with them

| Situation | What happens | What to do |
|---|---|---|
| Black eyespot disc sunk in very dark ground (dark uppersides) | The disc has no clear edge on the dark side and may be missed | *Draw an eyespot* (centre, then edge) |
| Worn or faded specimens with grey eyespot discs | Discs are not dark enough to be detected | Shift-click each eyespot; raising *Eyespot disc darker than L\** finds them too but adds false detections on other specimens |
| Underside forewing eyespots (small, lighter disc) | Often missed | Shift-click them |
| Underside hindwings (eyespots reduced to white pupils, mottled pattern) | No eyespots are reported; orange "patches" are fragments of pale mottling | Compare undersides only with undersides, and use colour, melanisation and the pattern maps rather than patch counts |
| Torn or bird-pecked wings | Outline traits are biased; the wing card flags notched outlines and left–right area differences over 10 % | *Use this wing for: pattern and colour only* |
| Dust and scales on the paper | Small specks are ignored; large debris could be taken as a wing | Clean the glass and paper; set a stray blob to *Not a wing* |
| Scans at different resolutions | Sizes in mm are wrong if one dpi is assumed for all | Enter *This scan (dpi)* or a `dpi` column in the specimen table |

Other points:


- Default thresholds were tuned on Speckled Wood scans (orange patches, black eyespots with white pupils) at about 35 px/mm. Pale cream spots or other species need the orange thresholds adjusted; the lightness–chroma histogram under *Detection settings* shows where they cut.
- Flatbed-scanner colour is device-dependent and blind to UV. Colour values are comparable only within one scanner set-up. *Normalise colours to the paper* white-balances each scan on its paper background; a grey card or colour chart on every scan is still recommended.
- In tests on rescaled copies of one scan, hindwing eyespot diameters were reproduced to about 1 %. Forewing eyespots, whose orange ring is incomplete on one side, were reproduced to about 5 %.
- Eyespots are numbered top to bottom in the image; if one is missing, the numbering shifts. Check eyespot counts before comparing eyespot 1, 2, 3 between groups.
- The statistics are exploratory. Use the exported CSV for models with covariates and random effects (an R starting point is in the Method tab).

## Related tools

- [patternize](https://github.com/StevenVB12/patternize) (R) — colour-pattern quantification with landmark or image registration, heatmaps and PCA. Van Belleghem et al. 2018, *Methods in Ecology and Evolution*.
- [MICA toolbox](https://github.com/sinsixx/micatoolbox) (ImageJ) — calibrated, radiance-linear colour measurement from camera images, including animal-vision models. Troscianko & Stevens 2015, *Methods in Ecology and Evolution*.
