# Khisa — Android app

A simple Android app that opens your website (**https://khisa.in/pages/vault**) full‑screen,
like its own app. This project is ready to build — you just need to turn it into an
installable `.apk` file using one of the two options below.

You do **not** need to write any code. Option A builds the app for you in the cloud for free
and needs nothing installed on your computer. Option B builds it on your own machine.

---

## Option A — Build in the cloud for free (recommended, nothing to install)

This uses **GitHub Actions**, a free service that builds the app on GitHub's servers and hands
you back the finished `.apk`.

1. Create a free account at **https://github.com** if you don't have one.
2. Click **New repository**, give it any name (e.g. `khisa-app`), and create it.
3. On the new repository page, click **"uploading an existing file"**, then drag in
   **all the files and folders from this project** (keep the folder structure) and commit them.
   - Tip: the important thing is that `gradlew`, the `app/` folder, and the `.github/` folder
     all end up in the repository.
4. Go to the **Actions** tab. You'll see a workflow called **"Build APK"** run automatically
   (it takes about 2–3 minutes). Wait for the green check mark.
5. Click into that finished run, scroll to **Artifacts**, and download **`Khisa-APK`**.
   Inside is your `app-debug.apk`.

That `.apk` is your app. Jump to **"Installing the app on a phone"** below.

> Every time you change something and upload it again, GitHub rebuilds a fresh APK
> automatically. You can also trigger a build manually from the Actions tab using
> **"Run workflow"**.

---

## Option B — Build on your own computer with Android Studio

1. Install **Android Studio** (free): https://developer.android.com/studio
2. Open Android Studio, choose **Open**, and select this project folder.
3. Let it finish downloading the Android tools the first time (a few minutes).
4. Menu: **Build → Build App Bundle(s) / APK(s) → Build APK(s)**.
5. When it finishes, click **locate** in the notification. The file is at:
   `app/build/outputs/apk/debug/app-debug.apk`

---

## Installing the app on a phone

1. Copy `app-debug.apk` to your Android phone (email it to yourself, use a USB cable,
   Google Drive, etc.).
2. On the phone, tap the file. Android will ask to allow installing apps from this source —
   allow it.
3. The **Khisa** app installs with its own icon.

> This is a "debug" build, which is perfect for installing directly on phones (sideloading).
> If you ever want to publish on the **Google Play Store**, that needs a separately
> *signed release* build — happy to walk you through that when you get there.

---

## Making changes

**Change which page the app opens**
Edit one line in `app/src/main/java/in/khisa/vault/MainActivity.java`:

```java
private static final String START_URL = "https://khisa.in/pages/vault";
```

**Change the app name**
Edit `app/src/main/res/values/strings.xml` (the `app_name` value).

**Change the app icon**
Replace the `ic_launcher.png` / `ic_launcher_round.png` images in the
`app/src/main/res/mipmap-*` folders, and the colour/monogram in
`app/src/main/res/drawable/ic_launcher_foreground.xml` and `ic_launcher_background.xml`.

---

## Good to know (honest limitations)

- The app shows your **live website**, so it needs an internet connection and always reflects
  whatever is currently on that page. It does not work offline.
- Because it wraps your existing site, it behaves much like a dedicated browser for your store —
  links, cart, and checkout all work, and phone/email/UPI/WhatsApp links open in the right app.
- For a richer store experience (push notifications, offline browsing, a polished Play Store
  listing), a dedicated Shopify mobile‑app builder would go further than this wrapper. This
  project is the quick, free, self‑contained route to a real installable app.

## Technical summary

- Package / applicationId: `in.khisa.vault`
- Language: Java · single `WebView` activity (no third‑party libraries)
- minSdk 21 (Android 5.0) · targetSdk / compileSdk 34 (Android 14)
- Android Gradle Plugin 8.5.2 · Gradle 8.14.3 (via the included wrapper)
