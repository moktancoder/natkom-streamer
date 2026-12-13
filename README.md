# Natkom Streamer

A streaming relay and transcoder with a web dashboard. Receive a live feed in one protocol and send it out in one or more
others: **UDP (unicast and multicast), MPEG-TS, RTMP, SRT and HLS**. Runs on **Windows and Linux (Ubuntu / Debian)**, starts by itself at boot,
and keeps your streams running 24/7. The dashboard can be encrypted with **HTTPS**, and the password is also encrypted inside the page, on both systems.

![Natkom Streamer dashboard](docs/images/dashboard.png)

- **Any protocol to any protocol**: one input, several outputs, each with its own protocol and quality (source / 1080p / 720p / 480p / 360p).
- **Network card selection** for UDP: send or receive through a chosen Ethernet adapter, with multicast support.
- **24/7 operation**: starts at boot, restarts after a crash or hang, resumes the streams that were running, daily cleanup.
- **System monitoring**: live CPU, memory, disk and network gauges and charts of the machine, with warning and alarm thresholds, an alarm history and a status badge on every page.
- **Users and roles**: admin, operator, technician, viewer.
- **Encrypted login** (identical on Windows and Ubuntu): HTTPS with an automatic certificate, plus the password is encrypted in the browser before it is sent.
- **Built on** Node.js (control and web UI) and FFmpeg (the media engine).

## Contents

1. [System requirements](#1-system-requirements)
2. [Install on Windows (from GitHub)](#2-install-on-windows-from-github)
3. [Install on Linux (Ubuntu / Debian, from GitHub)](#3-install-on-linux-ubuntu--debian-from-github)
4. [First login and your first stream](#4-first-login-and-your-first-stream)
5. [System monitoring](#5-system-monitoring)
6. [Updating, backup and removal](#6-updating-backup-and-removal)
7. [Configuration reference](#7-configuration-reference)
8. [Security measures](#8-security-measures)
9. [How it works](#9-how-it-works)
10. [Troubleshooting](#10-troubleshooting)
11. [Project layout and license](#11-project-layout-and-license)

---

## 1. System requirements

### Operating system

| Platform | Supported | Notes |
|---|---|---|
| Windows | Windows 10 (64-bit, version 1809 or newer), Windows 11, Windows Server 2019 / 2022 | PowerShell 5.1 (built in) is used by the service installer. |
| Linux | Ubuntu 22.04 LTS and 24.04 LTS, Debian 12 (x86-64 or arm64) | Needs systemd and `sudo` for the 24/7 service. Other distributions can run it manually with `npm start`. |

### Software

| Software | Version | Notes |
|---|---|---|
| Node.js | 18.15 or newer (22 LTS recommended) | Includes `npm`. Disk monitoring needs 18.15 or newer. |
| FFmpeg | with `libx264` and `libsrt` | Tested with FFmpeg 6.1.1. The version in Ubuntu 22.04 (4.4) is expected to work but is not tested. Check SRT support with `ffmpeg -protocols` (see below). |
| Git | any recent version | Used to download and update the application. |
| Web browser | current Chrome, Edge or Firefox | For the dashboard. |

Internet access is needed during installation (to download Git, Node.js, FFmpeg and the app's libraries). The HLS *Preview* button
loads the hls.js player from the internet once.

### Hardware

These figures were **measured** with this application's own FFmpeg commands on a single 2.1 GHz Xeon virtual CPU, using a busy
1080p / 25 fps / 6.5 Mbit/s test picture. Real video differs, so keep 30 to 50 percent spare capacity.

| What the stream does | CPU needed (of one core) | RAM per FFmpeg process |
|---|---|---|
| Relay only ("source", no re-encoding) | about 1 percent | about 60 MB |
| Transcode an output to 480p | about 0.4 core | about 115 MB |
| Transcode an output to 720p | about 0.6 core | about 155 MB |
| Transcode an output to 1080p | about 1.0 core | about 235 MB |

Every stream uses **one FFmpeg process for its input plus one per output**. The control application itself is small (about 100 MB, typical).

| Size | CPU | RAM | Good for |
|---|---|---|---|
| Minimum | 1 vCPU / core | 2 GB | A few relay-only streams (no transcoding) |
| Recommended | 4 vCPU / cores | 4 GB | Around 10 relay streams plus a couple of transcoded outputs |
| Heavier use | add the CPU and RAM from the table above for each transcoded output | | Example: one stream with 1080p + 720p + 480p outputs needs about 2 cores and 0.6 GB for the transcodes |

Rule of thumb for RAM: base system (Linux about 0.5 GB, Windows about 2 GB) + 60 MB for every FFmpeg process + the extra for transcoded outputs.

- **Disk**: 1 GB free is plenty. The application and its libraries are well under 100 MB; the rest is for FFmpeg, daily log files (kept 14 days) and temporary HLS segments.
- **Network**: wired Ethernet is strongly recommended. Plan for the **sum of all input and output bitrates plus about 15 percent** (SRT and RTMP overhead). A 1 Gbit/s network card is enough for several hundred Mbit/s of streams. A fixed IP address is recommended for a server.
- **Ports** (open only what you use):

| Used for | Protocol and port |
|---|---|
| Dashboard | TCP 5131 (local only by default; see the configuration reference) |
| SRT input or SRT listener output | UDP, your chosen port |
| UDP input | UDP, your chosen port |
| RTMP listener (input or output) | TCP, your chosen port (commonly 1935) |
| Push outputs (you send to another server) | no inbound port needed |

---

## 2. Install on Windows (from GitHub)

Replace `YOUR-GITHUB-USERNAME` with the GitHub account that owns this repository.

### Step 1. Install Git, Node.js and FFmpeg

Open **PowerShell** and run (Windows 10 1809+ and 11 include `winget`):

```powershell
winget install --id Git.Git -e
winget install --id OpenJS.NodeJS.LTS -e
winget install --id Gyan.FFmpeg -e
```

No `winget`? Download the installers instead: Git from https://git-scm.com/download/win, Node.js (LTS) from https://nodejs.org, and FFmpeg
from https://www.gyan.dev/ffmpeg/builds/ (then add its `bin` folder to PATH).

**Close PowerShell and open a new one** (this loads the new PATH), then check everything:

```powershell
git --version
node -v
npm.cmd -v
ffmpeg -version
ffmpeg -hide_banner -protocols | findstr /i "srt rtmp udp"
```
`node -v` must show v18 or newer, and the last command must list `srt`, `rtmp` and `udp`.

### Step 2. Download the application with Git

Use a simple folder such as `C:\natkom-streamer`. Avoid OneDrive, Desktop and Documents folders, and folders with spaces in the name.

```powershell
cd C:\
git clone https://github.com/moktancoder/natkom-streamer.git
cd natkom-streamer
```

### Step 3. Install the libraries and test it

```powershell
npm.cmd install --omit=dev
npm.cmd start
```
Open **http://localhost:5131** in your browser and sign in with **admin / admin123** (see [section 4](#4-first-login-and-your-first-stream)). Stop it with `Ctrl+C`.

Windows Defender Firewall may ask whether to allow `node.exe` and `ffmpeg.exe`. Allow them on private networks if other computers must send streams to this PC.

Optional full check of every protocol on your machine (about a minute or two): `npm.cmd run selftest`

> Use `npm.cmd` instead of `npm` in PowerShell. It avoids the message "running scripts is disabled on this system".

### Step 4. Run it 24/7 as a background service

1. Close the window where you ran `npm.cmd start`.
2. Open the folder `C:\natkom-streamer\service` in File Explorer and double-click **`install.cmd`**. Click **Yes** when Windows asks for administrator rights.
3. Wait for the green line *"Natkom Streamer is running: http://localhost:5131"*.

This registers a Windows Scheduled Task that starts Natkom Streamer 30 seconds after every boot, even when nobody is logged in, restarts it if it stops,
and adds a firewall rule for FFmpeg. Press **Start** once on every stream you want to run 24/7; from then on it comes back by itself after a reboot.

**Where things are kept (so nothing is ever lost).** The installer first checks that the folder you installed from is complete, then puts a private,
verified copy of the program in `C:\ProgramData\NatkomStreamer\app`, so the service never depends on your download or clone folder, Downloads, or OneDrive.
Your **streams and users** live separately in `C:\ProgramData\NatkomStreamer\data` and your **logs** in `C:\ProgramData\NatkomStreamer\logs`.
Updating, re-installing, or even deleting the folder you cloned never touches them. If a configuration already exists (for example from an earlier
installation that ran from another folder), the installer finds it and **copies it over automatically**. Only Administrators and the system can read these folders.

| Task | How |
|---|---|
| Check state, health and the latest log lines | double-click `service\status.cmd` |
| Restart it (running streams resume) | double-click `service\restart.cmd` |
| Remove the service (keeps your data) | double-click `service\uninstall.cmd` |
| Logs | `C:\ProgramData\NatkomStreamer\logs\natkom-streamer-YYYY-MM-DD.log` (one file per day, kept 14 days) |

Installer options (PowerShell, as administrator, inside the `service` folder): `.\install-service.ps1 -Port 5131 -Https -MaintHour 4 -DailyRestart -KeepAwake`
(`-Https` encrypts the dashboard and login, see [section 8](#8-security-measures); `-DailyRestart` also restarts the server once a day, `-KeepAwake` turns off sleep and hibernate on mains power).

### Step 5. Reboot test

Restart the PC, wait about a minute, and open http://localhost:5131. Your streams should be running again without any action from you.

---

## 3. Install on Linux (Ubuntu / Debian, from GitHub)

Works the same on a remote server over SSH. Replace `YOUR-GITHUB-USERNAME` with the account that owns this repository,
`USER` with your login name, and `SERVER_IP` with the server's address.

### Step 1. Log in and install the packages

From your PC (Windows PowerShell, macOS or Linux terminal):
```bash
ssh USER@SERVER_IP
```
Then on the server:
```bash
sudo apt update
sudo apt install -y git curl ca-certificates gnupg ffmpeg
sudo timedatectl set-timezone Asia/Kathmandu        # your time zone; list them with: timedatectl list-timezones
ffmpeg -hide_banner -protocols | grep -wE "srt|rtmp|udp"
```
The last command must list `srt`, `rtmp` and `udp`. The time zone matters because the daily cleanup runs at 04:00 server time.

### Step 2. Install Node.js 22 (LTS)

Ubuntu 22.04's own Node.js is too old, so use the official NodeSource repository (it also works on 24.04 and Debian 12):
```bash
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs
node -v          # must print v18 or newer, for example v22.x
```

### Step 3. Download the application with Git

```bash
cd ~
git clone https://github.com/moktancoder/natkom-streamer.git
```

### Step 4. Install and start it as a service

Choose one of the two ways to reach the dashboard (you can change your mind later by running the installer again):

```bash
# A) Safest: dashboard only on the server itself, reached through an SSH tunnel (step 5)
sudo bash natkom-streamer/service/install-linux.sh --https

# B) Reachable from your network, encrypted with HTTPS (then also do step 6, the firewall)
sudo bash natkom-streamer/service/install-linux.sh --https --host 0.0.0.0 --port 5131
```
`--https` is recommended in both cases: it encrypts the login and the cookie, and it turns on the in-page password encryption (see [section 8](#8-security-measures)).
Without any option the dashboard uses plain HTTP, which is only acceptable through an SSH tunnel or on the server itself.

The installer checks Node.js, FFmpeg and that the download is complete, creates a locked service account `natkom`, copies the program to `/opt/natkom-streamer`,
runs `npm install`, registers a **systemd service that starts at every boot and restarts itself**, starts it, and waits until it answers.
It then checks the login page, `seal.js` and the password-encryption key, and ends with a green "Natkom Streamer is running" message that shows the address,
the certificate and its **SHA-256 fingerprint**. If it prints an error instead, the message says what is missing.

| Option | Meaning |
|---|---|
| `--port 5131` | dashboard port. Use 1024 or higher (the service account cannot open lower ports, see Troubleshooting) |
| `--host 0.0.0.0` | allow the dashboard from the whole network (default `127.0.0.1` = this server only) |
| `--https` | encrypt the dashboard and login with HTTPS. A self-signed certificate is created automatically and renewed by itself when needed |
| `--no-https` | turn HTTPS off again |
| `--tls-cert FILE --tls-key FILE` | use your own certificate (company CA, Let's Encrypt) instead of the self-signed one. Run the installer again after the certificate is renewed |
| `--regen-cert` | throw away the automatic certificate; a new one is made at the next start |
| `--maint-hour 4` | hour of the daily cleanup in server time (`-1` = off) |
| `--daily-restart` / `--no-daily-restart` | also restart the server once a day (running streams resume after about 15 s) |

**The installer remembers your choices.** Run it again after `git pull` with no options and the port, host, HTTPS and maintenance settings stay as they were;
add an option only to change something. Your streams, users and certificate (in `/opt/natkom-streamer/data`) are never touched.
If you tried the program first with `npm start` inside the cloned folder, the installer copies that `data` folder over automatically (only when the service has no settings yet).

### Step 5. Open the dashboard

**Option A, SSH tunnel (default, nothing is exposed to the network).** On your own PC, in a new terminal (leave it open):
```bash
ssh -L 5131:127.0.0.1:5131 USER@SERVER_IP
```
Then open **https://localhost:5131** (or `http://localhost:5131` if you installed without `--https`). Your browser shows a one-time certificate warning, see [section 8.2](#82-the-one-time-browser-warning).
If your PC says "Address already in use", use another local port, for example `-L 5132:127.0.0.1:5131` and open `https://localhost:5132`.

**Option B, from your network.** Install with `--https --host 0.0.0.0`, allow only your own network in the firewall, then open `https://SERVER_IP:5131`:
```bash
sudo ufw allow from 192.168.1.0/24 to any port 5131 proto tcp      # use your own network range
```
Do not expose the dashboard to the internet.

### Step 6. Open the firewall for your streams

Ubuntu's firewall (ufw) is off by default. If yours is on, or your hosting provider has a firewall, open only what you use:

```bash
sudo ufw allow OpenSSH            # FIRST, or you will lock yourself out when ufw is enabled
sudo ufw allow 9000/udp           # example: SRT or UDP input on port 9000
sudo ufw allow 1935/tcp           # example: RTMP listener on port 1935
sudo ufw allow 5131/tcp           # example: Allow Web GUI Port on 5131
sudo ufw enable
sudo ufw status numbered
```
SRT and UDP use **UDP**; RTMP uses **TCP**. Push outputs need no inbound port.

### Step 7. Reboot test and daily commands

Start at least one stream with its **Start** button, then `sudo reboot`. After about a minute, reconnect: the service and the stream are back.

| Task | Command |
|---|---|
| Full status (service, health, certificate, settings, newest log lines) | `sudo bash /opt/natkom-streamer/service/status-linux.sh` |
| Is it running? | `sudo systemctl status natkom-streamer` |
| Live log | `sudo journalctl -u natkom-streamer -f` |
| Daily log files | `sudo ls /opt/natkom-streamer/logs/` (the folder is private to the service account) |
| Restart (streams resume) | `sudo systemctl restart natkom-streamer` |
| Health check | `curl -k https://127.0.0.1:5131/healthz` (without `-k` and with `http://` if HTTPS is off) |
| Listening ports | `sudo ss -lunp` (UDP) and `sudo ss -ltnp` (TCP) |

### Run without the service (testing only)

```bash
cd ~/natkom-streamer
npm install --omit=dev
npm start
```
This runs in the foreground on http://127.0.0.1:5131 and stops when you close the terminal. For HTTPS use `HTTPS=1 npm start` and open https://127.0.0.1:5131.

---

## 4. First login and your first stream

Open the dashboard and sign in with **admin / admin123**. **Change this password immediately**: open the *Users* tab and set a new one.
Add one user per operator with the role that fits.

| Role | Permissions |
|---|---|
| admin | everything, including users |
| operator | add, edit and delete streams; start and stop |
| technician | start and stop; view logs |
| viewer | read-only |

**Create a test stream.** Click *Add stream*:
- **Input**: SRT, mode *Listen*, address `0.0.0.0`, port `9000`
- **Output 1**: SRT, mode *Listen*, address `0.0.0.0`, port `9100`
- Save, then press **Start**. The status shows *Waiting for input*.

Send a test picture from any computer that has FFmpeg (replace `SERVER_IP`; use `127.0.0.1` on the same machine):
```
ffmpeg -re -f lavfi -i testsrc2=size=1280x720:rate=25 -f lavfi -i sine=frequency=440 -c:v libx264 -preset ultrafast -tune zerolatency -g 50 -c:a aac -f mpegts "srt://SERVER_IP:9000?mode=caller"
```
The status turns **Live**. Play the output in VLC (Media, Open Network Stream): `srt://SERVER_IP:9100?mode=caller`.

Useful things to know:
- **Push to another server**: Output SRT, mode *Push*, enter its address and port, and the **Stream ID** if the server needs one (for MediaMTX use `publish:name`).
- **UDP through a chosen network card**: in a UDP input or output, pick the adapter's IP in *Send / Receive through network card*. The list refreshes each time you click it.
- **Multicast**: choose mode *Multicast*, a group such as `239.255.10.10`, and the network card IP. Any player on that network can then join `udp://@239.255.10.10:5000`.
- **Start order**: for listener *inputs* start the stream first, then your sender. Listener *outputs* open once the input is flowing.
- **Resume after a reboot**: a stream you started with **Start** is started again after any restart. **Stop** means "keep it stopped".

---

## 5. System monitoring

The **System Monitoring** tab shows the health of the machine Natkom Streamer runs on, in real time (refreshed every 2 seconds), so you can react before a problem
stops your streams. Every signed-in user can open it. A badge in the page header (**System OK / Warning / Alarm**) is visible on every tab; click it to open the details.

![System Monitoring, normal](docs/images/monitoring.png)

When a limit is exceeded, the banner and gauges change colour and every active item is listed with its limit and start time:

![System Monitoring, active alarms](docs/images/monitoring-alarm.png)

**What you see**

| Part | Content |
|---|---|
| Gauges | CPU, memory, fullest disk and network traffic. The ring is green (OK), amber (warning) or red (alarm). |
| Charts | CPU usage (with one bar per core), memory (and swap), network in and out, disk throughput. Choose **5 min** (live), **1 hour** or **24 hours**. Move the mouse over a chart for exact values. Dashed lines mark your warning and alarm limits. |
| Disk volumes | Usage bar, used / total and free space for every disk; the volume that holds your settings is marked. |
| Network interfaces | IP address, link speed, current in and out rate, errors and drops. |
| System and application | Operating system, CPU, memory, uptime, load average, how many streams are running, and how many ffmpeg processes with their total CPU and RAM (Linux). |
| Alarm history | Every warning and alarm with its start time, peak value and duration. |

**Warnings and alarms.** Each check has a *warning* limit and a higher *alarm* limit. Defaults:

| Check | Warning at | Alarm at | Note |
|---|---|---|---|
| CPU usage | 80 % | 95 % | must stay over the limit for 30 s |
| Memory usage | 80 % | 90 % | must stay over the limit for 30 s |
| Disk usage | 80 % | 90 % | checked for every volume |
| Network traffic (in + out) | off | off | set Mbps limits if you want this check |

An administrator changes them in the **Alarm thresholds** panel (a limit of 0 switches that check off) and presses **Save thresholds**.

- A value must stay over its limit for the *sustain time* (default 30 s) before it is reported, so short spikes do not raise alarms. It is cleared after it has stayed clearly below the limit (2 points lower) for 15 s, so alarms do not flap.
- When something is raised, a banner at the top lists every active item with its value, limit and start time, the header badge turns amber or red on **every** tab, and the browser tab title shows `[ALARM]` or `[WARNING]`.
- Tick **Sound alert** for a beep when the level gets worse (one beep for a warning, three for an alarm). Browsers only allow sound after you have clicked on the page once, and the setting is remembered per browser.
- The alarm history keeps the last 200 entries and survives restarts. An alarm that was still open when the server stopped is closed and marked "server restarted". Administrators can clear closed entries.
- Roles: everyone can view; only an **admin** can change thresholds or clear the history.

**What to do when it alarms**

| Alarm | Typical actions |
|---|---|
| CPU high | Transcoded outputs (1080p, 720p, 480p, 360p) are the usual cause: use quality *source* where you can, remove unused outputs, or move streams to another machine. Check the ffmpeg CPU in *System and application*. |
| Memory high | Every output is one ffmpeg process (about 60 MB for a relayed stream, more for transcoding). Stop unused streams or add RAM. Swap in use means the machine is short of memory. |
| Disk high | Free space: delete old files in the folders listed under *Disk volumes*, remove old logs, or enlarge the disk. A full disk can stop the settings from being saved. |
| Network high | Compare in and out with the link speed. Reduce bitrates or the number of outputs, or use a faster link. |

**Try it.** Lower *CPU warning* to `1` and the sustain time to `5`, press Save, and the warning appears after about 5 seconds. Put your real limits back afterwards.

**Platform notes.** Linux shows everything. On **Windows**, disk throughput and the per-process ffmpeg CPU and RAM are not available, and the network figure is the combined traffic of all adapters
(it appears after about 10 seconds because Windows needs two readings). The check `npm run selftest` includes a *System monitoring* section that confirms what your machine can read.
The charts are kept in memory and start empty after a restart; the alarm history and thresholds are saved (`monitor.json` in the settings folder). Monitoring is very light: about 0.3 ms of CPU every 2 seconds, measured.

---

## 6. Updating, backup and removal

### Update to the newest version

Windows (PowerShell):
```powershell
cd C:\natkom-streamer
git pull
.\service\install.cmd          # copies the new files, keeps all your settings, restarts the service (accept the administrator prompt)
```
Linux:
```bash
cd ~/natkom-streamer
git pull
sudo bash service/install-linux.sh        # no options needed: port, host and HTTPS are remembered
```
Your streams, users and logs are kept (they live in `data/` and `logs/`, which Git never touches). Running streams resume automatically.

**Moving an existing installation to the new default port 5131.** New installations use port 5131 for the dashboard. A Linux service that was installed earlier remembers its old port, so give the new one once:
`sudo bash service/install-linux.sh --port 5131`. On Windows the installer uses 5131 by default; run `service\install.cmd` again. Afterwards use `:5131` in your browser, SSH tunnel and firewall rules
(for example `sudo ufw delete allow from 192.168.1.0/24 to any port 8080 proto tcp`, then `sudo ufw allow from 192.168.1.0/24 to any port 5131 proto tcp`).

No Git on a machine? On the GitHub page choose **Code, Download ZIP**, unzip it, and follow the same steps from inside that folder. Updating then means downloading the ZIP again.

### Back up and restore streams and users

Everything is in one file, `db.json` (Windows service: `C:\ProgramData\NatkomStreamer\data\db.json`, Linux service: `/opt/natkom-streamer/data/db.json`,
manual `npm start`: the `data` folder inside the project). It contains password hashes and the login secret, so keep copies private.

You do not have to make backups yourself to be safe: every save is atomic, the previous version is kept as `db.json.bak`, and a daily snapshot goes to
`data/backups/` (newest 14 kept). If `db.json` is ever damaged or deleted, the server restores it from these copies by itself at the next start and logs a `[config]` line.

Linux (the `data` folder is private to the service account, so use `sudo`; copy `data/tls/` as well if you want to keep the same certificate):
```bash
sudo cp /opt/natkom-streamer/data/db.json ~/natkom-backup-$(date +%F).json          # back up
sudo systemctl stop natkom-streamer                                                  # restore:
sudo cp ~/natkom-backup-DATE.json /opt/natkom-streamer/data/db.json
sudo chown natkom:natkom /opt/natkom-streamer/data/db.json
sudo systemctl start natkom-streamer
```
Windows: as administrator stop the service (`Stop-ScheduledTask NatkomStreamer`), replace the file in `C:\ProgramData\NatkomStreamer\data`, and start it again (`Start-ScheduledTask NatkomStreamer`).
When moving between Windows and Linux, edit any stream whose *network card* IP does not exist on the new machine; Start tells you which IPs are available.

### Remove

- Windows: double-click `service\uninstall.cmd` (keeps your streams and users in `C:\ProgramData\NatkomStreamer`). To delete everything, including your settings, run `.\service\uninstall-service.ps1 -Purge` as administrator.
- Linux: `sudo bash /opt/natkom-streamer/service/uninstall-linux.sh` (keeps your data) or add `--purge` to delete the data, logs and the `natkom` account too.

---

## 7. Configuration reference

The installers store their settings in `service/config.json` (keys: `port`, `host`, `https`, `tlsCert`, `tlsKey`, `maintHour`, `maintRestart`, `ffmpeg`; you normally never edit it, run the installer again instead). For manual runs you can use environment variables
(Windows PowerShell: `$env:PORT = 9000; npm.cmd start`; Linux: `PORT=9000 npm start`).

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `5131` | dashboard port |
| `HOST` | `127.0.0.1` | `127.0.0.1` = this machine only; `0.0.0.0` = whole network (use a firewall, and turn on `HTTPS`) |
| `HTTPS` | off | `1` = encrypt the dashboard and login with TLS, so the password cannot be read on the network. A self-signed certificate is created automatically in `<data>/tls/` and renewed by itself when it is about to expire or the machine's IP address changes |
| `TLS_CERT`, `TLS_KEY` | (auto) | optional paths to your own certificate and key (PEM) instead of the self-signed one |
| `FFMPEG_PATH` | `ffmpeg` | full path to ffmpeg if it is not on PATH |
| `FF_LOGLEVEL` | `warning` | set `info` for verbose FFmpeg logs |
| `NATKOM_DATA` | `./data` | folder for `db.json` (users and streams), its backups and HLS files. The Windows service sets it to `C:\ProgramData\NatkomStreamer\data` |
| `MAINT_HOUR` | `4` | hour of the daily cleanup, 0 to 23 in local time, `-1` = off |
| `MAINT_RESTART` | `0` | `1` = also restart the server after the daily cleanup (needs the service/supervisor) |
| `MEM_LIMIT_MB` | `1024` | if memory ever exceeds this, clean up and restart (needs the service/supervisor) |

**Security:** see [section 8](#8-security-measures) (HTTPS, passwords, firewall).

---

## 8. Security measures

By default the dashboard speaks plain HTTP. On your own machine or through an SSH tunnel that is fine, but on a network anyone between the
browser and the server can read the **password** you type. These simple measures prevent that. None of them needs special skills.

### 8.1 Turn on HTTPS (encrypts the password and the login cookie)

HTTPS encrypts everything between your browser and the server, so a middle man on the network sees only unreadable data.

| How you run it | Command |
|---|---|
| Linux (Ubuntu / Debian) service | `sudo bash natkom-streamer/service/install-linux.sh --https --host 0.0.0.0` (`--https` encrypts the login, `--host 0.0.0.0` lets other computers on the network reach it; leave `--host` out to keep it on this server only). It is remembered when you run the installer again |
| Windows service | `.\install-service.ps1 -Https` (PowerShell as administrator, inside the `service` folder) |
| Manual run (Linux) | `HTTPS=1 HOST=0.0.0.0 npm start` |
| Manual run (Windows PowerShell) | `$env:HTTPS = 1; $env:HOST = '0.0.0.0'; npm.cmd start` |

Then open **`https://<server-ip>:5131`** (note the `s`). Running the installer again with the option is safe: your streams and users are kept.

What it does:
- The first start creates a self-signed certificate in `<data>/tls/` (`cert.pem` and `key.pem`) and reuses it afterwards. It is valid for 10 years and
  covers `localhost`, the server name and the server's IP addresses. If the server later gets a new IP address (for example from DHCP) or the certificate is within 30 days of expiry,
  a new one is made automatically at the next start and the old one is kept as `cert.pem.old`; the log shows a `[https]` line with the reason and the certificate's SHA-256 fingerprint.
- On Linux the private key `key.pem` is readable by the service account only (mode 600, in a private folder).
- The login cookie is marked `Secure`, so the browser never sends it over plain HTTP.
- The login page shows an orange warning if it is opened over plain HTTP from another computer.

**Second layer: the password is also encrypted inside the page.** Before sign-in, the browser asks the server for a one-time public key and encrypts
the password with it. The request then carries only `{"enc":"..."}`, so a proxy such as Burp Suite, a reverse-proxy log or a browser extension
that watches network traffic does not see the password. Each code works once and expires after 2 minutes, so a copied request cannot be replayed.
The same applies to creating a user and resetting a password in the *Users* tab. Rules:
- With HTTPS on, the server **refuses** a password sent in the clear.
- Passwords up to about 100 characters fit; longer ones show "Could not encrypt the password".
- It needs HTTPS or `localhost`, because browsers disable the encryption function on plain HTTP pages.
- It does not protect against someone who controls your PC or can change the page's code. Such a person can read what you type before it is encrypted.

### 8.2 The one-time browser warning

A self-signed certificate is not known to your browser, so the first visit shows *"Your connection is not private"*. The traffic **is** encrypted;
the browser only cannot prove who made the certificate.
- Quick way: click **Advanced**, then **Continue to the site**. Do this only when the address is your own server.
- Clean way (no warning at all): copy `<data>/tls/cert.pem` to your PC and import it as a trusted certificate
  (Windows: double-click it, *Install Certificate*, *Local Machine*, store *Trusted Root Certification Authorities*;
  Linux/Chrome: *Settings, Privacy and security, Manage certificates, Authorities, Import*;
  Ubuntu system-wide: `sudo cp cert.pem /usr/local/share/ca-certificates/natkom.crt && sudo update-ca-certificates`, which is what `curl` and similar tools use).
  To get the file from an Ubuntu server: `scp USER@SERVER_IP:/tmp/cert.pem .` after `sudo cp /opt/natkom-streamer/data/tls/cert.pem /tmp/cert.pem && sudo chmod 644 /tmp/cert.pem`.
  Check you have the right certificate by comparing its SHA-256 fingerprint with the one the installer printed (or `sudo bash /opt/natkom-streamer/service/status-linux.sh`).
  After that your browser also detects a **fake** server, which protects against an active middle man.
- Best way: use your own certificate (for example from your company CA or Let's Encrypt). Linux service: `sudo bash service/install-linux.sh --tls-cert /path/fullchain.pem --tls-key /path/privkey.pem` (the files are copied into the private data folder; run it again after each renewal). Manual run: `TLS_CERT=/path/fullchain.pem TLS_KEY=/path/privkey.pem`.

Where `<data>` is: Windows service `C:\ProgramData\NatkomStreamer\data`; Linux service `/opt/natkom-streamer/data`; manual run the `data` folder in the program folder.

### 8.3 Passwords and accounts

- **Change the default password on first login.** The built-in account is `admin / admin123`: open the *Users* tab and set a new password (6+ characters; use 12 or more).
- Give each person their own account and the lowest role that fits (viewer, technician, operator, admin). Delete accounts nobody uses.
- Passwords are stored only as bcrypt hashes, never as plain text. Wrong passwords are answered with the same message for a wrong user name and a wrong password.
- A login lasts 8 hours; use *Sign out* on shared computers.

### 8.4 Network exposure

- Safest default: keep `HOST` at `127.0.0.1` and use an SSH tunnel (section 3, step 5). Nothing is then reachable from the network.
- If you must open it to the network (`--host 0.0.0.0` / `HOST=0.0.0.0`), **always** use HTTPS and allow only your own network in the firewall, for example
  `sudo ufw allow from 192.168.1.0/24 to any port 5131 proto tcp`.
- Do **not** publish the dashboard directly to the internet. Use a VPN, or an HTTPS reverse proxy with its own access control.
- The HLS player ports and the stream ports you create (UDP, SRT, RTMP, MPEG-TS) are separate from the dashboard and are **not** encrypted by this setting. Open only the ones you use.

### 8.5 Protect the settings file

`data/db.json` holds the password hashes and the login secret, and `<data>/tls/key.pem` is the private key of the certificate. Keep both private:
never copy them to GitHub, e-mail or a shared folder (`.gitignore` already excludes `data/`). Back them up only to a place that only you can read. On Linux the installer makes `data/` private to the `natkom` service account (mode 700, files 600) and the service runs with a restrictive umask, so other users on the server cannot read them.
If a key or `db.json` ever leaks: make a new certificate (Linux: `sudo bash service/install-linux.sh --regen-cert`; Windows: delete the `tls` folder and restart the task) and change every password.

### 8.6 Quick checklist

- [ ] HTTPS is on and the address starts with `https://`
- [ ] The `admin` password has been changed from `admin123`
- [ ] Every user has their own account with the lowest role needed
- [ ] The firewall allows only your own network to the dashboard port
- [ ] The dashboard is not exposed directly to the internet
- [ ] `data/` (with `db.json` and `tls/key.pem`) is not published or shared

### 8.7 Check on Ubuntu that it is really encrypted

```bash
sudo bash /opt/natkom-streamer/service/status-linux.sh                  # service, health, certificate, fingerprint
curl -k -s https://127.0.0.1:5131/api/key | head -c 120; echo           # the one-time public key used to encrypt passwords
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5131/healthz   # plain HTTP must NOT work when HTTPS is on (prints 000)
openssl s_client -connect 127.0.0.1:5131 </dev/null 2>/dev/null | openssl x509 -noout -subject -enddate -fingerprint -sha256
```
To see for yourself that the password is not readable on the wire, open the browser developer tools (F12, *Network*), sign in, and look at the `login` request:
its body is only `{"enc":"..."}` and never contains your password. Both checks work the same on a Windows server.

### 8.8 Windows and Ubuntu side by side

| | Windows | Ubuntu / Debian |
|---|---|---|
| Install with HTTPS | `.\install-service.ps1 -Https` | `sudo bash service/install-linux.sh --https` |
| Turn HTTPS off | `-NoHttps` | `--no-https` |
| HTTPS is remembered on re-install | yes | yes |
| Network access | a firewall rule for FFmpeg is added; allow the dashboard port yourself | `--host 0.0.0.0` plus `ufw allow from <your network> to any port 5131 proto tcp` |
| Certificate and key | `C:\ProgramData\NatkomStreamer\data\tls` | `/opt/natkom-streamer/data/tls` (private, key mode 600) |
| Your own certificate | `TLS_CERT` / `TLS_KEY` | `--tls-cert FILE --tls-key FILE` |
| New certificate | delete the `tls` folder, restart | `--regen-cert` (also automatic when the IP changes) |
| Status | `service\status.cmd` | `sudo bash /opt/natkom-streamer/service/status-linux.sh` |
| Password encryption inside the page | on | on |

---

## 9. How it works

A stream is **one input and one or more outputs**. The input and each output choose their own protocol, so any conversion works.
Each output has its own quality choice (source, 1080p, 720p, 480p, 360p); "source" copies the codecs without re-encoding.

| Protocol | Input modes | Output modes |
|---|---|---|
| UDP | receive on a network card (unicast), or join a multicast group | send to a host, or multicast through a network card |
| MPEG-TS (TCP) | listen (sender pushes) or pull | push to a remote, or listen (clients pull) |
| RTMP | listen (publisher pushes) or pull | push to a remote, or listen (client pulls) |
| SRT | listener or caller | caller (push) or listener (clients pull) |
| HLS | pull a playlist URL | serve locally (clients pull) or push via HTTP PUT |

HLS cannot be pushed *into* Natkom Streamer (FFmpeg has no HLS ingest server), so HLS input is pull only. UDP is connectionless, so it only receives (in) and sends (out).

**System monitoring.** The server reads CPU, memory, disk and network counters of the machine every 2 seconds (Linux: `/proc`; Windows: the Node.js `os` module, file system statistics and `netstat -e`), keeps 5 minutes in detail and 24 hours per minute, and runs a small alarm engine against the thresholds (see section 5).

**Under the hood.** One input FFmpeg receives the source (no re-encoding) and Node fans the MPEG-TS out to **one FFmpeg per output**.
Outputs are isolated: a listener output waiting for a client, a push target that is down, or a crashed output never blocks the input or the other outputs.
Listener outputs re-open for the next client and push outputs retry every 2 seconds. **Stop** ends the whole process tree of the stream and waits until its ports are free,
so Start always begins with a clean slate. Leftover processes from an earlier crash are detected and stopped automatically.

**Your configuration is protected.** Users, streams and the login secret live in one file, `db.json`. Every save is written to a temporary file, flushed to disk and renamed
into place, so a power cut or reboot can never leave a half-written file. The previous version is kept as `db.json.bak`, a daily snapshot goes to `backups/`, and a damaged
or deleted file is restored from those copies (the damaged one is kept as `db.damaged-...json`). A file that only cannot be read at that moment (for example an antivirus lock)
makes the server wait and retry; it is never replaced by an empty configuration. The start-up log shows which settings folder is used and how many streams were loaded.

**No bare errors.** If a web file is ever missing, the server shows an explanation page with the fix instead of "Cannot GET", keeps your streams running, and logs the problem.
Unknown addresses go back to the login page, and the supervisor checks every 30 seconds that the server answers and that the login page is really served.

**24/7 service.** A small supervisor (`service/supervisor.js`) keeps the server alive: it restarts it if it exits or stops answering `/healthz`, and writes daily log files.
At 04:00 (server time) a cleanup trims old log lines, deletes leftover HLS files of stopped streams and forces a memory cleanup, without interrupting running streams.

**Notes**
- RTMP/FLV needs H.264 video and AAC audio. If your source differs, choose a transcode preset on that output.
- A listener output serves one client at a time. For many viewers use HLS or a fan-out server such as MediaMTX.
- Extra options are appended to the URL, for example `latency=200&passphrase=...&pbkeylen=16` for SRT (passphrases are masked in the UI and logs).
- **HLS preview**: use the *Preview* button on the output, or open the URL in VLC. To test HLS input, create a second stream whose input is *HLS pull* with the first stream's HLS URL.

**Verify your installation.** `npm run selftest` (Windows: `npm.cmd run selftest`) runs every protocol combination on loopback with your FFmpeg
(ports 41000 and up, a separate data folder, safe to run beside the server). Each line is PASS or FAIL with the reason (including the *System monitoring* checks), and everything is saved to `selftest-report.txt`.
Close stray FFmpeg processes first. If everything passes, any remaining problem is in your stream settings, ports or firewall.

---

## 10. Troubleshooting

| Problem | What to do |
|---|---|
| Browser says "Your connection is not private" after turning on HTTPS | Expected with the self-signed certificate. Click *Advanced, Continue*, or import `cert.pem` as trusted (section 8.2). |
| Log says `[ERROR] HTTPS: cannot create a certificate` | Run `npm install` (installs the certificate library), or install `openssl`, or set `TLS_CERT` and `TLS_KEY`. |
| Login says "The page has expired. Reload it and try again" | The one-time code is older than 2 minutes, or the server restarted. Reload the page and sign in again. |
| Linux: the service starts but HTTPS does not answer, log shows `cannot create a certificate` | `sudo apt install -y openssl`, then `sudo bash service/install-linux.sh` again (the installer runs `npm install`, which provides the certificate library; `openssl` is the fallback). |
| Linux: `--port 443` (or any port below 1024) fails with `EACCES` | The service account may not open low ports. Use a port of 1024 or higher (for example 8443), or allow it: `sudo setcap 'cap_net_bind_service=+ep' $(readlink -f $(which node))`, then `sudo systemctl restart natkom-streamer`. |
| Linux: after changing the server's IP address the browser warns about a name mismatch | Restart the service: `sudo systemctl restart natkom-streamer`. A new certificate for the new address is made automatically (or force it with `sudo bash service/install-linux.sh --regen-cert`). Import the new `cert.pem` again if you had trusted the old one. |
| Linux: "Permission denied" when looking into `/opt/natkom-streamer/data` or `logs` | Expected: these folders are private to the service account. Put `sudo` in front of the command. |
| `http://...` no longer works after `--https` | Use `https://` with the same address and port. The dashboard answers only one of the two. |
| Certificate shows the wrong IP or name | Delete the `tls` folder in the data folder and restart: a new certificate is made for the current addresses. |
| PowerShell: "running scripts is disabled on this system" | Use `npm.cmd` instead of `npm`, or run commands in Command Prompt. |
| `winget` is not recognised | Install Git, Node.js and FFmpeg from their websites (links in the Windows step 1). |
| `node`, `git` or `ffmpeg` "is not recognised" right after installing | Close the terminal and open a new one so the new PATH is loaded. |
| Linux installer: "Node.js is too old" or "not installed" | Repeat Linux step 2 (NodeSource). |
| Linux installer: "This folder is incomplete: public/seal.js is missing" | The download is not complete. `git pull` (or clone again) and run the installer from that folder. |
| Linux installer: "Port 5131 is already used by another program" | Stop a leftover `npm start` (Ctrl+C) or choose another port with `--port`. |
| Linux installer: `pipefail\r: invalid option name` | A script has Windows line endings. Fix: `sed -i 's/\r$//' ~/natkom-streamer/service/*.sh` (cloning with Git avoids this thanks to `.gitattributes`). |
| `npm install failed` | The machine needs internet access (and a proxy setting if you use one). Fix it and run the installer again. |
| Dashboard does not open (Linux) | Is the SSH tunnel window still open? On the server: `sudo systemctl status natkom-streamer` and `sudo journalctl -u natkom-streamer -n 50 --no-pager`. |
| Dashboard does not open (Windows) | Run `service\status.cmd` (it shows the task, health, settings file and the newest log lines). |
| System Monitoring shows no disks | Disk monitoring needs Node.js 18.15 or newer (`node -v`). |
| System Monitoring network shows n/a (Windows) | Wait about 10 seconds for the first two readings; per-adapter rates are not available on Windows. Run `npm.cmd run selftest` to see what is readable. |
| Browser shows "Cannot GET /login.html" (older versions) or a page saying "web files are missing" | The program folder the service runs from is incomplete or was moved. Update to the current version: download or `git pull` the **complete** project and run `service\install.cmd` (Windows) or `sudo bash service/install-linux.sh` (Linux). It checks completeness, installs a verified copy and keeps your settings. |
| After a reinstall the dashboard is empty (no streams, `admin / admin123`) | The settings were not found. Check the first lines of the log for `Settings folder: ...` and `[config]`. Windows: your old settings are in the `data` folder of the folder the old service ran from; copy its `db.json` into `C:\ProgramData\NatkomStreamer\data` (service stopped) and start the service. |
| "Port N/UDP is already in use by another program" | Another program owns the port. Windows: `netstat -ano -p UDP \| findstr :N` then `tasklist /FI "PID eq <pid>"`. Linux: `sudo ss -lunp \| grep :N`. Close it or choose another port. Leftovers of Natkom Streamer itself are cleaned automatically. |
| "...already used by the running stream X" | Two streams use the same port. SRT shares UDP's port space; RTMP, TCP and HLS share TCP's. Give each stream its own ports. |
| "X is not an address of this computer" | The chosen network card IP does not exist on this machine (stale DHCP address, cable unplugged, or moved from another computer). Pick one from the list. |
| Input stays at "Waiting for input" | Nothing is sending. For listener inputs start the stream first, then the sender; for pull inputs the remote must be reachable. Also check the firewall (SRT and UDP are UDP). |
| Output says "waiting for input" | Outputs only open once the input is flowing. |
| RTMP or SRT output fails with a refused connection | Push mode needs a server at the destination. For testing use *Listen* mode and connect a player. |
| Multicast input receives nothing (Linux) | Choose the right network card IP. Try `sudo sysctl -w net.ipv4.conf.all.rp_filter=2` and check with `sudo tcpdump -ni eth0 host 239.255.10.10` (your interface and group). |
| Dropped packets at very high bitrates (Linux) | `sudo sysctl -w net.core.rmem_max=26214400` (persist it in `/etc/sysctl.d/99-natkom.conf`). |
| Daily cleanup runs at the wrong hour | It uses the machine's time zone (Linux: `timedatectl`). |

If something else goes wrong, collect `selftest-report.txt` and the newest log file (`logs/` folder, or `sudo journalctl -u natkom-streamer -n 100 --no-pager` on Linux).

---

## 11. Project layout and license

```
natkom-streamer/
  server.js            web server, API, stream engine
  monitor.js           system monitoring: CPU, memory, disk, network sampling and alarms
  selftest.js          protocol self-test
  package.json
  public/              dashboard (index.html, login.html, seal.js = in-page password encryption, monitor.js, monitor.css, logo.svg)
  service/             24/7 service
    supervisor.js        keeps the server running, writes daily logs
    install.cmd, install-service.ps1, uninstall.cmd, restart.cmd, status.cmd   Windows service
    install-linux.sh, status-linux.sh, uninstall-linux.sh                      Linux (systemd) service
  docs/                screenshots and the maintainer guide (publishing to GitHub)
  data/                created by a manual run: users, streams, and tls/ (HTTPS certificate) (not in Git); the Windows service keeps them in C:\ProgramData\NatkomStreamer\data, the Linux service in /opt/natkom-streamer/data
  logs/                created by a manual run (not in Git); the Windows service writes to C:\ProgramData\NatkomStreamer\logs
```

Released under the [MIT License](LICENSE). Maintainers: see [docs/PUBLISH-TO-GITHUB.md](docs/PUBLISH-TO-GITHUB.md).
