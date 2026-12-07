# Natkom Streamer

A streaming relay and transcoder with a web dashboard. Receive a live feed in one protocol and send it out in one or more
others: **UDP (unicast and multicast), MPEG-TS, RTMP, SRT and HLS**. Runs on **Windows and Linux**, starts by itself at boot,
and keeps your streams running 24/7.

![Natkom Streamer dashboard](docs/images/dashboard.png)

- **Any protocol to any protocol**: one input, several outputs, each with its own protocol and quality (source / 1080p / 720p / 480p / 360p).
- **Network card selection** for UDP: send or receive through a chosen Ethernet adapter, with multicast support.
- **24/7 operation**: starts at boot, restarts after a crash or hang, resumes the streams that were running, daily cleanup.
- **System monitoring**: live CPU, memory, disk and network gauges and charts of the machine, with warning and alarm thresholds, an alarm history and a status badge on every page.
- **Users and roles**: admin, operator, technician, viewer.
- **Built on** Node.js (control and web UI) and FFmpeg (the media engine).

## Contents

1. [System requirements](#1-system-requirements)
2. [Install on Windows (from GitHub)](#2-install-on-windows-from-github)
3. [Install on Linux (Ubuntu / Debian, from GitHub)](#3-install-on-linux-ubuntu--debian-from-github)
4. [First login and your first stream](#4-first-login-and-your-first-stream)
5. [System monitoring](#5-system-monitoring)
6. [Updating, backup and removal](#6-updating-backup-and-removal)
7. [Configuration reference](#7-configuration-reference)
8. [How it works](#8-how-it-works)
9. [Troubleshooting](#9-troubleshooting)
10. [Project layout and license](#10-project-layout-and-license)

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
| Dashboard | TCP 8080 (local only by default; see the configuration reference) |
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
git clone https://github.com/YOUR-GITHUB-USERNAME/natkom-streamer.git
cd natkom-streamer
```

### Step 3. Install the libraries and test it

```powershell
npm.cmd install --omit=dev
npm.cmd start
```
Open **http://localhost:8080** in your browser and sign in with **admin / admin123** (see [section 4](#4-first-login-and-your-first-stream)). Stop it with `Ctrl+C`.

Windows Defender Firewall may ask whether to allow `node.exe` and `ffmpeg.exe`. Allow them on private networks if other computers must send streams to this PC.

Optional full check of every protocol on your machine (about a minute or two): `npm.cmd run selftest`

> Use `npm.cmd` instead of `npm` in PowerShell. It avoids the message "running scripts is disabled on this system".

### Step 4. Run it 24/7 as a background service

1. Close the window where you ran `npm.cmd start`.
2. Open the folder `C:\natkom-streamer\service` in File Explorer and double-click **`install.cmd`**. Click **Yes** when Windows asks for administrator rights.
3. Wait for the green line *"Natkom Streamer is running: http://localhost:8080"*.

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

Installer options (PowerShell, as administrator, inside the `service` folder): `.\install-service.ps1 -Port 8080 -MaintHour 4 -DailyRestart -KeepAwake`
(`-DailyRestart` also restarts the server once a day, `-KeepAwake` turns off sleep and hibernate on mains power).

### Step 5. Reboot test

Restart the PC, wait about a minute, and open http://localhost:8080. Your streams should be running again without any action from you.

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
git clone https://github.com/YOUR-GITHUB-USERNAME/natkom-streamer.git
```

### Step 4. Install and start it as a service

```bash
sudo bash natkom-streamer/service/install-linux.sh
```
The installer checks Node.js and FFmpeg, creates a locked service account `natkom`, copies the program to `/opt/natkom-streamer`,
runs `npm install`, registers a **systemd service that starts at every boot and restarts itself**, starts it, and waits until it answers.
It ends with a green "Natkom Streamer is running" message. If it prints an error instead, the message says what is missing.

| Option | Meaning |
|---|---|
| `--port 8080` | dashboard port |
| `--host 0.0.0.0` | allow the dashboard from the whole network (default `127.0.0.1` = this server only) |
| `--maint-hour 4` | hour of the daily cleanup in server time (`-1` = off) |
| `--daily-restart` | also restart the server once a day (running streams resume after about 15 s) |

### Step 5. Open the dashboard

By default the dashboard listens only on the server itself, which keeps the login page off the network. Reach it with an **SSH tunnel**.
On your own PC, in a new terminal (leave it open):
```bash
ssh -L 8080:127.0.0.1:8080 USER@SERVER_IP
```
Then open **http://localhost:8080** in your browser. If your PC says "Address already in use", use another local port,
for example `-L 8081:127.0.0.1:8080` and open `http://localhost:8081`.

To open it from your network without a tunnel, install with `--host 0.0.0.0` and allow only your own network, for example
`sudo ufw allow from 192.168.1.0/24 to any port 8080 proto tcp`. The login page is plain HTTP: do not expose it to the internet.

### Step 6. Open the firewall for your streams

Ubuntu's firewall (ufw) is off by default. If yours is on, or your hosting provider has a firewall, open only what you use:

```bash
sudo ufw allow OpenSSH            # FIRST, or you will lock yourself out when ufw is enabled
sudo ufw allow 9000/udp           # example: SRT or UDP input on port 9000
sudo ufw allow 1935/tcp           # example: RTMP listener on port 1935
sudo ufw enable
sudo ufw status numbered
```
SRT and UDP use **UDP**; RTMP uses **TCP**. Push outputs need no inbound port.

### Step 7. Reboot test and daily commands

Start at least one stream with its **Start** button, then `sudo reboot`. After about a minute, reconnect: the service and the stream are back.

| Task | Command |
|---|---|
| Is it running? | `sudo systemctl status natkom-streamer` |
| Live log | `sudo journalctl -u natkom-streamer -f` |
| Daily log files | `ls /opt/natkom-streamer/logs/` |
| Restart (streams resume) | `sudo systemctl restart natkom-streamer` |
| Health check | `curl http://127.0.0.1:8080/healthz` |
| Listening ports | `sudo ss -lunp` (UDP) and `sudo ss -ltnp` (TCP) |

### Run without the service (testing only)

```bash
cd ~/natkom-streamer
npm install --omit=dev
npm start
```
This runs in the foreground on http://127.0.0.1:8080 and stops when you close the terminal.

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
sudo bash service/install-linux.sh
```
Your streams, users and logs are kept (they live in `data/` and `logs/`, which Git never touches). Running streams resume automatically.

No Git on a machine? On the GitHub page choose **Code, Download ZIP**, unzip it, and follow the same steps from inside that folder. Updating then means downloading the ZIP again.

### Back up and restore streams and users

Everything is in one file, `db.json` (Windows service: `C:\ProgramData\NatkomStreamer\data\db.json`, Linux service: `/opt/natkom-streamer/data/db.json`,
manual `npm start`: the `data` folder inside the project). It contains password hashes and the login secret, so keep copies private.

You do not have to make backups yourself to be safe: every save is atomic, the previous version is kept as `db.json.bak`, and a daily snapshot goes to
`data/backups/` (newest 14 kept). If `db.json` is ever damaged or deleted, the server restores it from these copies by itself at the next start and logs a `[config]` line.

Linux:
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

The installers store their settings in `service/config.json`. For manual runs you can use environment variables
(Windows PowerShell: `$env:PORT = 9000; npm.cmd start`; Linux: `PORT=9000 npm start`).

| Variable | Default | Meaning |
|---|---|---|
| `PORT` | `8080` | dashboard port |
| `HOST` | `127.0.0.1` | `127.0.0.1` = this machine only; `0.0.0.0` = whole network (use a firewall; the login is plain HTTP) |
| `FFMPEG_PATH` | `ffmpeg` | full path to ffmpeg if it is not on PATH |
| `FF_LOGLEVEL` | `warning` | set `info` for verbose FFmpeg logs |
| `NATKOM_DATA` | `./data` | folder for `db.json` (users and streams), its backups and HLS files. The Windows service sets it to `C:\ProgramData\NatkomStreamer\data` |
| `MAINT_HOUR` | `4` | hour of the daily cleanup, 0 to 23 in local time, `-1` = off |
| `MAINT_RESTART` | `0` | `1` = also restart the server after the daily cleanup (needs the service/supervisor) |
| `MEM_LIMIT_MB` | `1024` | if memory ever exceeds this, clean up and restart (needs the service/supervisor) |

**Security**
- Change the default `admin` password on first login.
- The dashboard has no built-in HTTPS. Keep it on `127.0.0.1` and use an SSH tunnel, or put a reverse proxy with HTTPS in front of it.
- `data/db.json` holds password hashes and the login secret. It is excluded from Git by `.gitignore`; never publish it.

---

## 8. How it works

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

## 9. Troubleshooting

| Problem | What to do |
|---|---|
| PowerShell: "running scripts is disabled on this system" | Use `npm.cmd` instead of `npm`, or run commands in Command Prompt. |
| `winget` is not recognised | Install Git, Node.js and FFmpeg from their websites (links in the Windows step 1). |
| `node`, `git` or `ffmpeg` "is not recognised" right after installing | Close the terminal and open a new one so the new PATH is loaded. |
| Linux installer: "Node.js is too old" or "not installed" | Repeat Linux step 2 (NodeSource). |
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

## 10. Project layout and license

```
natkom-streamer/
  server.js            web server, API, stream engine
  monitor.js           system monitoring: CPU, memory, disk, network sampling and alarms
  selftest.js          protocol self-test
  package.json
  public/              dashboard (index.html, login.html, monitor.js, monitor.css, logo.svg)
  service/             24/7 service
    supervisor.js        keeps the server running, writes daily logs
    install.cmd, install-service.ps1, uninstall.cmd, restart.cmd, status.cmd   Windows service
    install-linux.sh, uninstall-linux.sh                                       Linux (systemd) service
  docs/                screenshots and the maintainer guide (publishing to GitHub)
  data/                created by a manual run: users, streams (not in Git); the Windows service keeps them in C:\ProgramData\NatkomStreamer\data
  logs/                created by a manual run (not in Git); the Windows service writes to C:\ProgramData\NatkomStreamer\logs
```

Released under the [MIT License](LICENSE). Maintainers: see [docs/PUBLISH-TO-GITHUB.md](docs/PUBLISH-TO-GITHUB.md).
