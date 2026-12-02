# Publishing OpenCrate on the Microsoft Store (MSIX, free)

The Microsoft Store signs MSIX packages itself, so this route costs nothing: no certificate, and
registration is free for individual developers. You build the package with GitHub Actions (or on
your own Windows PC), upload it to Partner Center, and Microsoft reviews it.

---

## Part 1: Get the identity values (once)

1. Partner Center → **Apps and games** → **New product** → **MSIX or PWA app**.
2. Reserve the name **OpenCrate** (or the closest free name).
3. Open the app → **Product management** → **Product identity**. Copy:
   - **Package/Identity/Name** (looks like `12345Vasilakious.OpenCrate`)
   - **Package/Identity/Publisher** (looks like `CN=1A2B3C4D-....`; copy it whole, including `CN=`)
   - **Package/Properties/PublisherDisplayName** (your publisher name)
   - **Store ID** (12 characters starting with `9`, such as `9NABCDEFGH12`)
4. Put them in `store/identity.json`, replacing the `REPLACE-WITH-...` text:

```json
{
  "_help": "...",
  "identityName": "12345Vasilakious.OpenCrate",
  "publisher": "CN=1A2B3C4D-1111-2222-3333-444455556666",
  "publisherDisplayName": "Vasilakious",
  "storeId": "9NABCDEFGH12"
}
```

These values are public (they appear in every installed copy). Committing them is fine.

## Part 2: Build the package

**With GitHub (recommended):** commit and push `store/identity.json`. Then on GitHub go to
**Actions → Build Microsoft Store package → Run workflow**. It also runs on every `v*` tag.
When it finishes, open the run and download **OpenCrate-Microsoft-Store-Packages** at the bottom.
Inside are `OpenCrate-1.6.6-store-x64.appx` and `OpenCrate-1.6.6-store-arm64.appx`.

**On your own Windows PC:** `npm ci`, then `npm run dist:store` (x64 only). The file lands in `dist`.

If `identity.json` still has placeholders, the workflow skips the build and shows a notice
instead of failing.

## Part 3: Test it on your PC before submitting (recommended)

The package is unsigned, so double-clicking it does not install it. To try it:

1. Windows Settings → **System → For developers** → turn on **Developer Mode**.
2. If OpenCrate is installed normally, you can keep it; the Store version installs side by side.
3. In PowerShell, in the folder with the `.appx`:

```powershell
Copy-Item .\OpenCrate-1.6.6-store-x64.appx .\oc-store.zip
Expand-Archive .\oc-store.zip -DestinationPath .\oc-store
Add-AppxPackage -Register .\oc-store\AppxManifest.xml
```

4. Start **OpenCrate** from the Start menu and check, at least:
   - Install and uninstall a small app (for example 7-Zip).
   - A tune-up tweak that changes your user settings (for example a privacy or taskbar tweak), then
     check in Windows that it really changed.
   - A tweak that asks for administrator approval.
   - Settings → **Check for updates at Windows startup**: turn on, sign out and in.
   - Tune-up → Network: the app list, and a short capture.
   - Click an `opencrate://` collection link.
5. To remove the test copy: `Get-AppxPackage *OpenCrate* | Remove-AppxPackage`, then turn
   Developer Mode off if you like.

If something does not work in the Store version but works in the normal one, send me what
happened before submitting.

## Part 4: Fill in the submission in Partner Center

Open the app in Partner Center → **Start your submission**.

### Pricing and availability
- Markets: all. Visibility: **Public**. Pricing: **Free**.

### Properties
- Category: **Utilities & tools** (subcategory none or as offered).
- Privacy policy URL: required, because OpenCrate connects to the internet. Put a short privacy page
  on the website (for example `https://<your-site>/privacy`) and paste its link.
- Website: your Netlify site. Support contact: your email or the GitHub issues page.
- Product declarations: leave the defaults unless one clearly applies.

### Age ratings
- Answer the IARC questionnaire: utility app, no violence, no user-to-user chat, no purchases.
  OpenCrate should get the lowest rating.

### Packages
- Drag in **both** `.appx` files (x64 and arm64). Partner Center checks them; wait until both show
  as validated. Under **Device family availability**, keep **Windows 10/11 Desktop** ticked.

### Store listings
The package declares English, Greek and Spanish, so Partner Center asks for a listing in each.
Texts to copy are at the end of this guide. Each listing needs at least one screenshot
(1366×768 or larger, PNG); reuse the website screenshots.

### Submission options
- **Restricted capabilities** appear here automatically. Paste the text from
  “Text for Restricted capabilities” below.
- **Notes for certification**: paste the text from “Text for Notes for certification” below.
- Publishing hold: leave the default (publish as soon as it passes).

Click **Submit for certification**. Review usually takes from a few hours to a few business days.
You get an email either way.

## Part 5: After it is published

- Every new version: bump the version and tag as usual. The workflow builds new Store packages;
  in Partner Center create a **new submission**, replace the packages, submit. The version must be
  higher than the last one in the Store (the package version is `1.6.6.0` for 1.6.6).
- Store users get the update from the Store. The OpenCrate update card tells them it is coming and
  links to the Store page.
- Keep publishing the normal EXE and MSI on GitHub; nothing changes there.

## If certification is refused

The most likely reason is the **unvirtualizedResources** capability. Without it, Windows would keep
OpenCrate's tweaks, startup entries and per-user installs in a private copy that only OpenCrate
sees, so OpenCrate would look like it works but change nothing. That is why the package asks for it.

If Microsoft refuses it:
1. Reply to the certification report, explaining again (the text below), and ask for a manual
   review. Python's Store package uses the same capability for the same reason.
2. You can also ask before submitting, through Partner Center support (Help + support → New request →
   Store certification).
3. If it is still refused, the Store route needs the EXE/MSI submission type, which requires a paid
   code-signing certificate. Tell me and we will look at the options then.

---

## Text for Restricted capabilities

> OpenCrate is a Windows app manager and system tune-up tool. Its source code is public on GitHub (github.com/Vasilakious/OpenCrate).
>
> runFullTrust: OpenCrate is an Electron desktop app. It runs WinGet, PowerShell and app installers
> that the user chooses, and reads installed-app information from the registry.
>
> unvirtualizedResources (registry and AppData write virtualization disabled): OpenCrate's purpose is
> to change the signed-in user's real Windows settings when the user asks: privacy and taskbar
> tweaks under HKEY_CURRENT_USER, startup-app entries, and per-user app installs into AppData. With
> virtualization these changes would go to a private copy that Windows and other apps never see, so
> every feature would silently do nothing. Every change is shown to the user first, most can be
> undone in the app, and OpenCrate never runs as administrator itself (each admin action asks for
> UAC approval separately).

## Text for Notes for certification

> No account or sign-in is needed. To test: open OpenCrate, choose a mode, then on the Apps page
> pick a small app such as 7-Zip and click Install (WinGet must be present, as on a standard
> Windows 11 install). Tune-up shows tweaks, cleanup, startup apps, a system monitor and a network
> view; each change is described before it is applied, and actions that need administrator rights
> show a Windows UAC prompt. Updates of OpenCrate itself come from the Store: the app only shows a
> notice when a new version exists and never downloads its own installer.

---

## Store listing texts

### English (en-us)

**Description**

OpenCrate is a free, all-in-one app manager and tune-up tool for Windows.

Find and install trusted apps from a curated catalogue, update everything in one go with WinGet,
and remove apps cleanly, including the leftovers they leave behind. Save your apps as a Crate and
set up a new PC with one click.

Tune-up keeps your PC healthy: clear temporary files, manage startup apps and background services,
apply privacy and performance tweaks (each one explained, most can be undone), watch your
processor, memory and drives live, and see which apps talk to the internet in the Network view.

Moving to Linux? OpenCrate suggests the Linux version or the best alternative for each of your apps.

No ads, no account, no tracking.

**Short description** (if asked): Install, update and clean up your apps, and keep your PC tuned up, all in one place.

**Features** (one per line):
- Curated catalogue of trusted apps
- One-click updates for everything with WinGet
- Clean uninstall with leftover removal
- Crates: set up a new PC with one click
- Tune-up: cleanup, startup apps, services and tweaks
- Live system monitor and network view
- Linux migration helper
- English, Greek and Spanish

**Search terms:** app manager, winget, updater, uninstaller, debloat, tune up, cleanup, startup apps

### Ελληνικά (el)

**Περιγραφή**

Το OpenCrate είναι ένα δωρεάν πρόγραμμα διαχείρισης εφαρμογών και βελτιστοποίησης για Windows,
όλα σε ένα.

Βρες και εγκατάστησε αξιόπιστες εφαρμογές από επιλεγμένο κατάλογο, ενημέρωσε τα πάντα με μία
κίνηση μέσω WinGet και αφαίρεσε εφαρμογές καθαρά, μαζί με τα υπολείμματά τους. Αποθήκευσε τις
εφαρμογές σου σε ένα Crate και στήσε νέο υπολογιστή με ένα κλικ.

Η βελτιστοποίηση κρατά τον υπολογιστή σου σε καλή κατάσταση: καθάρισε προσωρινά αρχεία, διαχειρίσου
τις εφαρμογές εκκίνησης και τις υπηρεσίες παρασκηνίου, εφάρμοσε ρυθμίσεις απορρήτου και απόδοσης
(καθεμία εξηγείται, οι περισσότερες αναιρούνται), παρακολούθησε ζωντανά επεξεργαστή, μνήμη και
δίσκους, και δες ποιες εφαρμογές μιλούν με το διαδίκτυο στην προβολή Δικτύου.

Πας σε Linux; Το OpenCrate προτείνει την έκδοση για Linux ή την καλύτερη εναλλακτική για κάθε
εφαρμογή σου.

Χωρίς διαφημίσεις, χωρίς λογαριασμό, χωρίς παρακολούθηση.

**Σύντομη περιγραφή:** Εγκατάσταση, ενημέρωση και καθάρισμα των εφαρμογών σου και βελτιστοποίηση του υπολογιστή, όλα σε ένα μέρος.

**Δυνατότητες:**
- Επιλεγμένος κατάλογος αξιόπιστων εφαρμογών
- Ενημέρωση όλων με ένα κλικ μέσω WinGet
- Καθαρή απεγκατάσταση με αφαίρεση υπολειμμάτων
- Crates: στήσε νέο υπολογιστή με ένα κλικ
- Βελτιστοποίηση: καθαρισμός, εκκίνηση, υπηρεσίες και ρυθμίσεις
- Ζωντανή παρακολούθηση συστήματος και δικτύου
- Βοηθός μετάβασης σε Linux
- Ελληνικά, Αγγλικά και Ισπανικά

**Όροι αναζήτησης:** διαχείριση εφαρμογών, winget, ενημερώσεις, απεγκατάσταση, καθαρισμός, βελτιστοποίηση, εκκίνηση

### Español (es)

**Descripción**

OpenCrate es un gestor de apps y herramienta de optimización para Windows, gratis y todo en uno.

Encuentra e instala apps de confianza desde un catálogo seleccionado, actualízalo todo de una vez
con WinGet y desinstala apps limpiamente, incluidos los restos que dejan. Guarda tus apps en un
Crate y prepara un PC nuevo con un clic.

La optimización mantiene tu PC en forma: borra archivos temporales, gestiona las apps de inicio y
los servicios en segundo plano, aplica ajustes de privacidad y rendimiento (cada uno explicado, la
mayoría reversibles), sigue en directo el procesador, la memoria y los discos, y mira qué apps se
conectan a internet en la vista de Red.

¿Te pasas a Linux? OpenCrate te sugiere la versión para Linux o la mejor alternativa para cada una
de tus apps.

Sin anuncios, sin cuenta y sin rastreo.

**Descripción breve:** Instala, actualiza y limpia tus apps, y mantén tu PC optimizado, todo en un solo lugar.

**Características:**
- Catálogo seleccionado de apps de confianza
- Actualiza todo con un clic gracias a WinGet
- Desinstalación limpia, sin restos
- Crates: prepara un PC nuevo con un clic
- Optimización: limpieza, inicio, servicios y ajustes
- Monitor del sistema y vista de red en directo
- Asistente para pasarte a Linux
- Español, inglés y griego

**Términos de búsqueda:** gestor de apps, winget, actualizar apps, desinstalador, limpieza, optimizar, apps de inicio
