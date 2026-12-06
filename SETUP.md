# Commonplace: setup guide

Commonplace is an offline-first notes app and second brain. It runs in Chrome on your PC and installs as an app on your Android phone. Each device keeps its own copy of everything in a local SQLite database, and the devices stay in step through a hidden app folder in your Google Drive.

Setup takes about 20 minutes, once:

1. Put the app on GitHub Pages (free hosting with an address you can open from any device).
2. Create a Google client ID (lets the app use your Drive).
3. Install the app on your PC and phone, then connect Drive on each.

---

## 1. Publish on GitHub Pages

1. Create a free account at https://github.com if you don't have one.
2. Create a new repository, for example `commonplace`. On the free plan, GitHub Pages needs a **public** repository. The code is public, but **your notes are not**: they never go to GitHub.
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

## 2. Create a Google client ID (for Drive sync)

The app asks only for the `drive.appdata` permission. It can see a hidden folder that it creates itself, and **cannot** read any of your other Drive files.

1. Open https://console.cloud.google.com and sign in with the Google account whose Drive should hold your notes.
2. Create a project (top bar → project picker → **New project**) and name it `Commonplace`.
3. **APIs & Services → Library**: search for **Google Drive API** and click **Enable**.
4. **Google Auth Platform** (called *OAuth consent screen* in older consoles):
   - **Branding**: app name `Commonplace`, with your email as support and developer contact.
   - **Audience**: user type **External**. Leave it in **Testing** and add your own Gmail address under **Test users**.
   - **Data access**: **Add or remove scopes** → add `https://www.googleapis.com/auth/drive.appdata`.
5. **Clients → Create client**:
   - Application type: **Web application**
   - **Authorised JavaScript origins**: add `https://<your-username>.github.io` (no path, no trailing slash). Also add `http://localhost:5173` if you want to run it on your PC during development.
   - No redirect URIs are needed. Click **Create**.
6. Copy the **Client ID** (it looks like `1234567890-abc123.apps.googleusercontent.com`). It is not a secret.

Optional: in your GitHub repository, open **Settings → Secrets and variables → Actions → Variables**, add `VITE_GOOGLE_CLIENT_ID` with that value, and re-run the deploy. Every device then has the ID built in. Otherwise, paste it into **Settings & sync** on each device.

Because the app stays in Testing mode, Google shows an "unverified app" screen the first time you connect. That is normal for a personal app: choose **Continue**.

## 3. Install and connect

**PC (Chrome or Edge):** open your app address, click the install icon at the right of the address bar (or menu → *Install Commonplace*), then go to **Settings & sync → Connect Google Drive**.

**Android phone (Chrome):** open the same address, tap **⋮ → Add to Home screen → Install**, open the app from the home screen, then **Settings & sync → Connect Google Drive** with the same Google account.

Anything you write on one device appears on the other within about a minute, as long as both are online. If you edit on both devices while offline, the edits are merged, so neither overwrites the other.

### Good to know

- **Google sign-in lasts one hour.** An app with no server of its own gets a one-hour Drive pass from Google. When it expires, sync pauses but your work keeps saving on the device, and the cloud icon in the sidebar shows a red dot. Tap **Reconnect Google Drive** in Settings to resume. It's one tap, with no password.
- **Voice capture** turns speech into text on your device with Whisper. The first recording downloads the speech model once (about 45 MB for "Fast", 90 MB for "Accurate"); after that it works offline. On a PC the shortcut is **Ctrl+Shift+M**.
- **Images** are stored in Drive. Each device downloads an image the first time you open it and keeps a copy. **Settings → Free space** removes local copies of images that are already safe in Drive.
- **Backups**: **Settings → Download backup** saves one `.zip` with every page, database and image, and restoring merges it into what you have. Drive sync is also a backup: on a new PC, connect the same Google account and everything comes back.
- Keep **one tab** of the app open per device. The local database supports one writer at a time.

## Running it on your PC (optional)

```powershell
npm install
npm run dev
```

Then open http://localhost:5173.
