# Why Windows warns about OpenCrate, and how to make it stop

*Maintainer guide, written for OpenCrate 1.5.9 (November 2026).*

## What users see

**"Windows protected your PC — Microsoft Defender SmartScreen prevented an unrecognized app from starting."** The only buttons are **More info**, then **Run anyway**. For people who aren't technical, this looks like a malware warning.

## Why it happens

SmartScreen judges a downloaded program by **reputation**: how many people have run that exact file, and who signed it.

- **OpenCrate's installers are not code-signed.** Without a signature, Windows has no publisher to tie the file to. Every release is a brand-new anonymous file with zero reputation, so each new version shows the warning again until enough people have run it.
- **Frequent releases make it worse.** Several releases a week means the reputation resets again and again.
- **Two installers split the reputation.** The EXE and the MSI each build up history separately. The release notes now point people to the EXE.
- **Smart App Control (Windows 11)** is stricter. When it's on, it **blocks unsigned apps outright**, with no "Run anyway" button. A valid signature from a trusted certificate authority lets it through.

## What 1.5.9 already does (no cost)

| Change | Effect |
|---|---|
| Release notes and README explain the warning, how to verify the fingerprint, and where to get the official file | Fewer people give up or get scared |
| WinGet manifests are generated for every release (`dist/winget/<version>/`, kept as a workflow artifact) | Once listed, `winget install Vasilakious.OpenCrate` installs without any SmartScreen prompt or Smart App Control block |
| The build is **signing-ready**: GitHub Actions signs automatically when signing secrets exist, and refuses to publish an unsigned release once signing is set up | No code changes needed on the day you get a certificate |
| `npm run dist:win:signed` signs locally with a certificate in your Windows certificate store (cloud or USB) | Works with certificates that can't be used in CI |
| `win.signExts: [".dll"]` signs Electron's DLLs as well as the EXEs and the uninstaller | Smart App Control checks every DLL an app loads |
| The updater checks the update's signature: once OpenCrate is signed, an update signed by anyone else is refused | Protects users even if the release page were tampered with |
| The Health Check shows whether the installed copy is signed, and by whom | Easy to confirm a signed release |
| `package.json` no longer claims an MIT licence | It now points to the real (proprietary freeware) LICENSE |

In-app updates don't show the warning: the updater downloads the installer itself, so the file isn't marked as "downloaded from the internet".

## Getting rid of the warning: options

Since August 2024, **no certificate type gets an instant SmartScreen pass**. EV certificates lost their special treatment, and every signed file still builds reputation. Signing still matters a lot, though:
- Reputation builds up for the **publisher**, not just one file, so new versions inherit it instead of starting from zero.
- Smart App Control lets signed apps run.
- The dialog shows a real publisher name instead of "Unknown publisher".

### 1. A code-signing certificate (recommended next step)

| Option | Fits OpenCrate? | Notes |
|---|---|---|
| **Azure Artifact Signing** (formerly Trusted Signing) — USD 9.99/month | Only for individuals in the **USA/Canada**, or **organizations** in the US, Canada, EU or UK | The cheapest option and it works in CI, but an individual in Greece can't sign up. A registered business could. |
| **Standard (individual) code-signing certificate** from a CA such as Certum or SSL.com, stored in their cloud signing service | **Yes** | Since 2023, private keys must stay in a hardware token or cloud HSM. Use `npm run dist:win:signed` with the provider's desktop signing app signed in, then `-Publish` to upload. Check each provider's current price. |
| Free open-source signing (SignPath Foundation, Certum Open Source) | **No** | Requires an OSI open-source licence. OpenCrate's licence is proprietary freeware. |
| EV certificate | Not worth it | Costs more and no longer skips SmartScreen. |

After signing is set up, **keep the same certificate identity** between renewals and **timestamp every signature** (electron-builder does this). Reputation then carries forward.

#### Turning on signing in GitHub Actions

Add these repository secrets (**Settings → Secrets and variables → Actions**).

**Azure Artifact Signing**
- `AZURE_TENANT_ID`, `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`: an app registration with the *Artifact Signing Certificate Profile Signer* role.
- `AZURE_SIGNING_ENDPOINT`: e.g. `https://weu.codesigning.azure.net/`.
- `AZURE_SIGNING_ACCOUNT`, `AZURE_SIGNING_PROFILE`.
- `AZURE_SIGNING_PUBLISHER`: must equal the certificate's CN.

**Exportable .pfx certificate** (rare today)
- `WIN_CSC_LINK`: base64 of the .pfx.
- `WIN_CSC_KEY_PASSWORD`.

With no secrets, the build still works, unsigned, and shows a workflow warning.

#### Signing on your own PC (cloud or USB certificates)

```powershell
$env:OPENCRATE_CERT_SHA1 = '<thumbprint>'      # certmgr.msc → Personal → Certificates → Details
npm run dist:win:signed                      # builds, signs, verifies and writes SHA256SUMS.txt
.\scripts\build-signed.ps1 -Publish          # same, then uploads to the GitHub release (needs the GitHub CLI)
```

If you sign locally, don't also let the workflow publish unsigned files for the same tag. Either build the release only with `-Publish`, or let the workflow publish first and then run `-Publish`, which replaces the installers and `SHA256SUMS.txt`.

### 2. List OpenCrate in WinGet (free, do this now)

1. Make a release, then download the **OpenCrate-WinGet-Manifests** artifact from the workflow run. You can also run `npm run winget:manifest` after building.
2. Fork `microsoft/winget-pkgs`, put the three files in `manifests/v/Vasilakious/OpenCrate/<version>/`, and open a pull request.
3. For later versions, `wingetcreate update Vasilakious.OpenCrate -u <installer URL> -v <version> --submit` (or `komac update`) does it in one command.

Installs through WinGet, and through OpenCrate itself, don't trigger SmartScreen.

### 3. Microsoft Store (free; the only route with no warning at all)

- Developer registration is **free** for individuals (and, since 2026, for companies).
- **MSIX packages are signed by the Store**, so users never see SmartScreen.
- **EXE/MSI listings are not re-signed** by the Store; the installer must already be signed. That route therefore only makes sense after option 1.
- **Caveat for MSIX:** packaged desktop apps run with registry and AppData *virtualization*. Several OpenCrate features write to the real registry and settings: tweaks, preferences, browser plugins and leftovers. In an MSIX package those writes could land in a private copy and silently do nothing.
  - The fix is the restricted `unvirtualizedResources` capability, which the Store must approve.
  - The self-updater would also need to be switched off in the Store build.
  - Treat this as a separate, tested project.

### 4. Every release (free)

- Submit each new installer at **Microsoft Security Intelligence → Submit a file → Software developer** (https://www.microsoft.com/wdsi/filesubmission) and ask for a review as a false positive. Microsoft has no "allow list" programme, but this is the supported way to clear wrong detections.
- Release less often: bundle fixes so each version has time to build reputation.
- Point people to the EXE, not the MSI.
- Keep following Microsoft's *Objective Criteria* for well-behaved software. OpenCrate already asks before every change. Keep it that way for browser settings and add-ons in particular, because changing a browser without consent is a classic "potentially unwanted" behaviour.
