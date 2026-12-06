# Commonplace: setup guide

Commonplace is an offline-first notes app and second brain. It runs in Chrome on your PC and installs as an app on your Android phone. Each device keeps its own copy of everything in a local SQLite database, and the devices stay in step through a **private** GitHub repository that only you can see. It is free and needs no card.

Setup takes about 15 minutes, once:

1. Put the app on GitHub Pages (free hosting with an address you can open from any device).
2. Create a private repository for your notes and an access token for it.
3. Install the app on your PC and phone, then connect each one.

---

## 1. Publish on GitHub Pages

1. Create a free account at https://github.com if you don't have one.
2. Create a new repository, for example `commonplace`. On the free plan, GitHub Pages needs a **public** repository. The code is public, but **your notes are not**: they go to a separate private repository (step 2).
3. Upload this folder to the repository (everything except `node_modules` and `dist`). From this folder:

   ```powershell
   git init
   git add .
   git commit -m "Commonplace"
   git branch -M main
   git remote add origin https://github.com/<your-username>/commonplace.git
   git push -u origin main
   ```

4. On GitHub, open the repository's **Settings → Pages** and under *Build and deployment* choose **Source: GitHub Actions**.
5. Open the **Actions** tab and wait for "Deploy to GitHub Pages" to finish (about a minute).
   Your app is now at `https://<your-username>.github.io/commonplace/`.

Each push rebuilds the site. Installed apps pick up the new version the next time you open them.

## 2. Create the private data repository and a token

Your notes go to a second repository, separate from the app's code, and it must be **private**. The app refuses to sync to a public one.

1. Create the repository: on GitHub click **+ → New repository**, name it `my-notion-data`, choose **Private**, tick **Add a README file**, and click **Create repository**.
2. Create an access token that can reach only that repository:
   - Open **Settings & sync** in the app and click **Create a token on GitHub**. Or go to GitHub → your photo → **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
   - **Expiration**: up to 366 days.
   - **Repository access**: **Only select repositories** → `my-notion-data`.
   - **Permissions → Repository permissions → Contents**: **Read and write**. Leave everything else at *No access*. (*Metadata: Read-only* is added automatically.)
   - Click **Generate token** and copy it. It starts with `github_pat_`. GitHub shows it only once, so keep it in your password manager.

The token is stored only on the devices where you paste it. It cannot touch your other repositories or your account settings.

## 3. Install and connect

**PC (Chrome or Edge):** open your app address, click the install icon at the right of the address bar (or menu → *Install Commonplace*). Go to **Settings & sync**, check the repository (it is filled in as `<your-username>/my-notion-data`), paste the token and click **Connect**.

**Android phone (Chrome):** open the same address, tap **⋮ → Add to Home screen → Install**, open the app from the home screen, then do the same in **Settings & sync** with the same token.

Anything you write on one device appears on the other within about a minute, as long as both are online. If you edit on both devices while offline, the edits are merged, so neither overwrites the other.

### Good to know

- **The token expires** on the date you chose. When it does, sync pauses (the cloud icon in the sidebar shows a red dot) but your work keeps saving on the device. Create a new token the same way and paste it under **Settings & sync → Reconnect** on each device.
- **What the repository holds**: compressed sync files in `sync/` and images in `images/`. They are not readable notes; use **Export Markdown** for that. Each sync is a commit, and the app folds old sync files into one snapshot as they pile up.
- **Voice capture** turns speech into text on your device with Whisper. The first recording downloads the speech model once (about 45 MB for "Fast", 90 MB for "Accurate"); after that it works offline. On a PC the shortcut is **Ctrl+Shift+M**.
- **Images** are stored in the repository. Each device downloads an image the first time you open it and keeps a copy. **Settings → Free space** removes local copies of images that are already synced. Keep images modest: a GitHub repository works best under about 1 GB.
- **Backups**: **Settings → Download backup** saves one `.zip` with every page, database and image, and restoring merges it into what you have. The repository is also a backup: on a new PC, connect with a token and everything comes back.
- Keep **one tab** of the app open per device. The local database supports one writer at a time.

## Running it on your PC (optional)

```powershell
npm install
npm run dev
```

Then open http://localhost:5173.
