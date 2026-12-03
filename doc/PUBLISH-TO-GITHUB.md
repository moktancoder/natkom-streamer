# Publishing Natkom Streamer on GitHub (maintainer guide)

How to put this project on GitHub as a **public** repository, from your Windows PC, step by step.
After this, anyone (including your own servers) can install it with `git clone`; see the main [README](../README.md).

You need: a Windows PC with the project folder, an internet connection, and an email address for GitHub.

---

## Before you publish: check these four things

1. **Permission.** A public repository can be read, copied and used by anyone. Make sure Natkom agrees to publish this software.
2. **License.** The file `LICENSE` is the MIT license (anyone may use, change and sell it, without warranty). Open it and make sure the name after
   "Copyright (c) 2026" is the owner you want (now: `Natkom`). If you want a different license, replace the file before publishing.
   Without any license file, nobody else would legally be allowed to use the code.
3. **No private data.** The file `.gitignore` already keeps `data/` (users, password hashes, login secret), `logs/`, `node_modules/` and `service/config.json` out of Git. You verify this in step 6.
   The screenshots in `docs/images` use example data only.
4. **Default password.** The application starts with `admin` / `admin123`. That is documented in the README, which is normal for a first login, but remind every user to change it.

---

## Step 1. Create a GitHub account (skip if you have one)

1. Open https://github.com/signup and create an account (email, password, username).
2. Confirm your email address when GitHub sends the message.
3. Remember your **username**: it becomes part of your repository address, `https://github.com/YOUR-GITHUB-USERNAME/natkom-streamer`.

## Step 2. Install Git on Windows (skip if `git --version` already works)

Open **PowerShell** and run:
```powershell
winget install --id Git.Git -e
```
Close PowerShell, open a new one, and check:
```powershell
git --version
```
Tell Git who you are (this name appears on your commits):
```powershell
git config --global user.name "Your Name"
git config --global user.email "you@example.com"
```
Use the email of your GitHub account. To keep the address private, use the "noreply" address shown in GitHub under *Settings, Emails*.

## Step 3. Create the empty repository on GitHub

1. Sign in to GitHub. Click the **+** at the top right, then **New repository**.
2. **Repository name**: `natkom-streamer`
3. **Description**: `Streaming relay and transcoder (UDP, SRT, RTMP, HLS) with a web dashboard. Windows and Linux.`
4. Choose **Public**.
5. **Leave all three boxes unticked**: *Add a README file*, *Add .gitignore*, *Choose a license*. This project already has them, and ticking them would make the first upload fail.
6. Click **Create repository**.

GitHub now shows a page with your repository address, for example `https://github.com/YOUR-GITHUB-USERNAME/natkom-streamer.git`. Keep that page open.

## Step 4. Put your username into the README

The README has the placeholder `YOUR-GITHUB-USERNAME` in its install commands. Replace it with your real GitHub username:

1. Open the project folder on your PC and open `README.md` in **Notepad** (or Visual Studio Code).
2. Notepad: **Edit, Replace** (Ctrl+H). Find what: `YOUR-GITHUB-USERNAME`. Replace with: your username. Click **Replace All**.
3. Save the file (Ctrl+S).

Check that none is left (this prints nothing when all are replaced):
```powershell
cd C:\path\to\natkom-streamer
findstr /s /i "YOUR-GITHUB-USERNAME" README.md docs\PUBLISH-TO-GITHUB.md
```
(The line inside this guide that mentions the placeholder as an example is fine.)

## Step 5. Turn the folder into a Git repository

In PowerShell, inside the project folder:
```powershell
cd C:\path\to\natkom-streamer
git init -b main
git add .
git status
```
`git status` lists everything that is about to be uploaded.

## Step 6. Check that nothing private is included (important)

```powershell
git ls-files | findstr /i "db.json config.json node_modules pids.json .log"
```
This must print **nothing**. It also should not show a `data` folder:
```powershell
git ls-files | findstr /i "^data/ ^logs/"
```
Also nothing. If either prints something, stop and do **not** commit; tell whoever maintains the project (or run `git rm --cached -r data logs` and check `.gitignore`).

You should see files such as `README.md`, `LICENSE`, `.gitignore`, `.gitattributes`, `package.json`, `server.js`, `selftest.js`, the `public`, `service` and `docs` folders.

## Step 7. Create the first commit and upload it

```powershell
git commit -m "Natkom Streamer 1.1.0"
git remote add origin https://github.com/YOUR-GITHUB-USERNAME/natkom-streamer.git
git push -u origin main
```
(Use your real username in the address.)

The first `git push` opens a **browser window** from Git Credential Manager (it comes with Git for Windows): click **Sign in with your browser**
and authorize. GitHub no longer accepts your account password on the command line, so do not type it; use the browser sign-in.
When the push finishes you see lines ending in `branch 'main' set up to track 'origin/main'`.

## Step 8. Look at the result on GitHub

Refresh your repository page. You should see:
- the file list, with `README.md` shown below it, including the dashboard screenshot and the contents links,
- **no** `data`, `logs` or `node_modules` folders,
- the license (MIT) detected in the right-hand column.

## Step 9. Optional but recommended polish

On the repository page:
1. **About** (the gear icon at the top right of the page): add the website field if you have one, and topics such as
   `streaming`, `ffmpeg`, `srt`, `rtmp`, `udp`, `hls`, `multicast`, `nodejs`.
2. **Create a release** so users can pick a stable version: in PowerShell
   ```powershell
   git tag -a v1.1.0 -m "Natkom Streamer 1.1.0"
   git push origin v1.1.0
   ```
   then on GitHub open **Releases, Draft a new release**, choose the tag `v1.1.0`, write a short note, and **Publish release**.
3. **Security**: under *Settings, Code security*, enable **Private vulnerability reporting** and **Dependabot alerts**, so problems can be reported to you privately and outdated libraries are flagged.

## Step 10. Prove that the public installation works

On a different computer (or a clean folder), follow the README exactly: install Git, Node.js and FFmpeg, then `git clone https://github.com/YOUR-GITHUB-USERNAME/natkom-streamer.git`, `npm install`, `npm start`, and open http://localhost:8080.
For servers use the Windows service installer or the Linux installer described in the README.

---

## Later: publishing a change

After you edit or fix something:
```powershell
cd C:\path\to\natkom-streamer
git status
git add .
git commit -m "Describe what you changed"
git push
```
Then on every machine that runs Natkom Streamer, update it as described in the README (section "Updating"): `git pull`, then restart.
For a new version number, change `"version"` in `package.json`, commit, and add a tag as in step 9.

## If something goes wrong

| Message | Meaning and fix |
|---|---|
| `fatal: not a git repository` | You are not in the project folder. `cd` into it first. |
| `remote: Repository not found` or `Permission denied` | Wrong username in the address, or you are signed in with another GitHub account. Check with `git remote -v`; fix with `git remote set-url origin https://github.com/YOUR-GITHUB-USERNAME/natkom-streamer.git`. |
| `failed to push some refs ... fetch first` | The repository on GitHub already has files (you ticked a box in step 3). Run `git pull origin main --allow-unrelated-histories`, resolve any message, then `git push`. |
| A browser sign-in window does not appear | Update Git for Windows (`winget upgrade Git.Git`), or create a Personal Access Token (GitHub, *Settings, Developer settings, Personal access tokens*) and use it as the password. |
| `src refspec main does not match any` | Nothing was committed yet. Run `git add .` then `git commit -m "..."`, then push again. |
| You committed a private file by mistake | Remove it, commit, and **change any password or secret that was in it**, because the old version stays in the history. Ask for help before pushing again. |
| Line-ending warnings (`LF will be replaced by CRLF`) | Harmless. `.gitattributes` makes sure scripts keep the right endings on every platform. |
