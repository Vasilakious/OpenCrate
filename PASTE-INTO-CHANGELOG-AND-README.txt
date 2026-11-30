These snippets are NOT files to replace. Paste them into your own CHANGELOG.md and README.md,
so your own edits there are kept.

------------------------------------------------------------------------------
1) CHANGELOG.md, inside the "## 1.6.4 ..." section.
   If you already pasted a "### Migrating — choose a different Linux app" section from the
   previous patch, REPLACE that section with the text below (it's updated).
   Otherwise put it above "### Installed-app detection (Windows)".
------------------------------------------------------------------------------

### Migrating — choose a different Linux app

- **Don't like the suggested Linux app? Pick another.** Click the name of any suggested app — for example **Kate** for Notepad++, or **Firefox** in “The same app on Linux” — and a list of other Linux apps that do the same job opens (Sublime Text, Neovim, VSCodium…). Click one to use it instead; click it again to go back to the suggestion.
- **On Windows**, your choices are saved in the Crate file, and the Linux version picks them for you when you open it. **On Linux**, the app you choose replaces the suggestion in the install selection.
- Apps with **no Linux version** now show **Similar Linux apps** when there are apps that do a similar job (Deezer → Spotify, Strawberry…).
- The saved migration report lists the other options and your choices.

### Tune-up

- **Simple mode:** the bars for the hidden **advanced tweaks** and **background services** now sit at the top of the right-hand column — right where they open — instead of at the very bottom of the page.

### Update window

- The crate that hops along while OpenCrate updates now moves like a real object: it squashes flat and wide when it lands, springs up stretched tall and thin, is its normal shape in mid-air, and always lands on a flat side.

------------------------------------------------------------------------------
2) README.md, in the list under "### What's new in 1.6.4".
   If you already added the "Migrating" line from the previous patch, replace it with these two lines:
------------------------------------------------------------------------------

- **Migrating:** click a suggested Linux app to see other apps that do the same job, and pick the one you like instead — on Windows your choice is saved in the Crate file.
- **Simple mode:** advanced tweaks and background services are announced at the top of the page, not the bottom.
