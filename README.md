<p align="center"><img src="assets/spreadr.svg" width="96" alt="Spreadr"></p>

# Spreadr

English · [Deutsch](README.de.md)

[![Release](https://img.shields.io/github/v/release/Dschonas04/spreadr?style=flat-square)](https://github.com/Dschonas04/spreadr/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue?style=flat-square)](LICENSE)
[![Platforms](https://img.shields.io/badge/platforms-Windows%20%7C%20macOS%20%7C%20Linux-555?style=flat-square)](https://github.com/Dschonas04/spreadr/releases)

Spreadr lends the graphics card of a Windows PC or Mac to a
[llama.cpp](https://github.com/ggml-org/llama.cpp) server on your local network. The server
then splits a language model across its own GPUs and the borrowed one, so models that did not
fit before now run fully in the combined VRAM.

<p align="center"><img src="docs/freigabe.png" width="640" alt="Spreadr: sharing the GPU"></p>

Spreadr uses the RPC backend of llama.cpp and handles everything around it:

- **Downloads llama.cpp itself**, matching the GPU (NVIDIA CUDA 13 or 12, Vulkan, Apple Metal
  or CPU only), optionally in exactly the build number the server runs.
- **Only lets allowed servers in.** The llama.cpp RPC server has no authentication. Spreadr
  binds it to `127.0.0.1` and forwards outside connections only from addresses on its list.
  With no server on the list, nothing is shared.
- **Drops dead connections.** If the server crashes or the network goes away, the RPC server
  would otherwise hang and refuse new connections.
- **Keeps the machine awake** while sharing. The screen may still turn off.
- **Starts at login** if you want (Windows: the user's Run key, macOS: a LaunchAgent, neither
  needs admin rights).
- **Keeps running in the background:** close the window while sharing and Spreadr stays in the
  tray (Windows) or menu bar (macOS), where sharing can be switched on and off.
- **Reports updates** in the app as soon as a new version is released on GitHub.
- **Cleans up:** quitting Spreadr also stops the RPC server.

The app itself is in German. The labels below are given as they appear on screen.

## Installation

From [Releases](https://github.com/Dschonas04/spreadr/releases):

- **Windows:** download and run `Spreadr-Setup.exe`. It installs per user into
  `%LOCALAPPDATA%\Programs\Spreadr`, without admin rights, with a Start menu entry. Uninstall
  via Settings, Apps. If you do not want to install anything, use `Spreadr.exe`. The first
  time you share, Windows Firewall asks whether Spreadr may be reached on private networks.
- **macOS:** open `Spreadr.dmg` and drag Spreadr to Applications. The app is not notarized by
  Apple: on first launch, right-click Spreadr and choose Open.
- **Linux:** `spreadr-linux-x86_64` from the same page.

## Usage

<p align="center"><img src="docs/einstellungen.png" width="640" alt="Spreadr: settings"></p>

1. Open Spreadr, go to **Einstellungen** (settings), enter the server address under
   **Erlaubte Server** (allowed servers), e.g. `192.168.1.10`, and under **Build** the same
   llama.cpp build number the server uses (e.g. `b13019`). Save.
2. Click **Grafikkarte freigeben** (share GPU). The first time, Spreadr downloads llama.cpp.
3. Add the displayed `--rpc <address>:50052` to the server command, for example:

   ```sh
   llama-server -m model.gguf -ngl 999 --rpc 192.168.1.20:50052
   ```

   The server must be built with RPC support (`-DGGML_RPC=ON`; the prebuilt llama.cpp
   packages include it).

### Without a window

```sh
Spreadr --ohne-fenster
```

shares with the saved settings and logs to the console, handy over SSH. Other switches:
`--hintergrund` (start in the tray without a window and share right away, this is what
autostart uses) and `--version`.

### At boot (Windows)

Tick "Schon beim Hochfahren starten, ohne Anmeldung (Agent)" in the settings (or run
`Spreadr --hochfahren an` as administrator). Task Scheduler then starts Spreadr at boot and
after every logout as a windowless agent, so the machine is available to the hub even when
nobody logs in, for example after a Wake-on-LAN. If someone opens Spreadr after logging in,
the agent exits and the window takes over. Windows asks for admin rights once while setting
this up. `Spreadr --hochfahren aus` removes the task again.

## Several machines

The server can use any number of Spreadr machines at once, separated by commas:

```sh
llama-server -m model.gguf -ngl 999 --rpc 192.168.1.20:50052,192.168.1.21:50052
```

llama.cpp distributes the layers by free VRAM. Machines on Wi-Fi slow things down noticeably,
a cable is worth it.

## Spreadr hub

Instead of maintaining the `--rpc` line by hand, run the Spreadr hub (Spreadr-Zentrale) on the
server. It is a web interface:

<p align="center"><img src="docs/zentrale.png" width="720" alt="Spreadr hub: which model runs on which card"></p>

- **Finds Spreadr machines on the network** (mDNS) and pairs with them.
- **Controls the machines:** sharing on and off, build, flavour, devices, keep awake.
- **Placement plan:** models are rows, graphics cards are columns. A click puts a model on a
  card, on one machine or spread over several, with a share per card. "Processor only" works
  too. The hub writes a `verbund.ini` with `rpc`, `device` and `tensor-split` per model and
  restarts llama-server. If a machine a model needs is off, the model waits for it.
- **Models from your own preset file** can be placed as well and reset to their defaults.
- **Endpoints:** fixed names such as `standard` that point to a model. Repoint one and your
  programs keep working unchanged.
- **Downloads models** from Hugging Face, including split ones.
- **Sign-in** via OpenID Connect (Keycloak and others) or local accounts.

Spreadr is the agent, the hub is the head.

### Agents from the hub (no code)

Under **Rechner → Rechner hinzufügen** (machines, add machine) the hub offers Spreadr
for Windows (installer or single file), macOS and Linux. Every download carries its own
invitation (7 days, one machine): install and start it, Spreadr joins the hub by itself and
shows up under **Rechner**.

- **Windows/Linux:** the invitation is appended to the file and Spreadr reads itself on start
  (the installer passes it on with `--einladung`). Linux without a display runs as an agent
  right away; `spreadr --hochfahren an` sets up a systemd user service.
- **macOS:** a zip with Spreadr.app and `Spreadr-Einladung.spreadr` next to it (the app keeps
  its signature). Spreadr looks for the file next to the app and in Downloads, or you drop it
  on the window. Because anyone can put files there, Spreadr shows such invitations with name
  and fingerprint and only joins after you click "Verbinden" (connect).
- If Spreadr no longer finds the hub at the invitation's addresses, it searches for it by
  fingerprint via mDNS.

**Post-quantum:** on first start the hub creates an ML-DSA-65 identity (FIPS 204); its
fingerprint is in every invitation. To join, Spreadr sends X25519 and ML-KEM-768 keys
(FIPS 203) and proves via HMAC that it knows the invitation's 256-bit secret without sending
it. The hub answers with its ciphertext and an ML-DSA signature over the whole exchange. The
remote management key depends on the secret, X25519 and ML-KEM together. Pairing with a code
has been hybrid too since 1.5.0 (X25519 + ML-KEM-768), and the web interface speaks TLS 1.3
with X25519MLKEM768.

### Pairing with a code

Without a download, pair from the Spreadr side:

<p align="center"><img src="docs/server.png" width="640" alt="Spreadr: servers"></p>

- Under **Server**, Spreadr lists the hubs on the LAN (mDNS), or you enter the address by
  hand. **Koppeln** (pair) sends a request to the hub (port 50054).
- Both sides show the same six-digit code. Confirm "Code stimmt" in Spreadr and the request
  under **Rechner** in the hub: Spreadr adds the hub to its allowed servers and turns on
  remote management. The shared key is derived via X25519 on both sides and never crosses the
  wire. Spreadr only reveals its public key after the hub has committed to its own (first only
  as a hash), so the code exposes a man in the middle.
- Without a window: `Spreadr --koppeln 192.168.1.10`.
- Still possible: turn on remote management in Spreadr, copy the key and enter it in the hub
  under **Von Hand koppeln** (pair manually). Or skip the hub, enter the server in the
  settings and maintain the `--rpc` line yourself.

### As a container

```sh
docker run -d --name spreadr-zentrale --network host --restart unless-stopped \
  -v spreadr-zentrale:/daten -v /srv/llama:/llama \
  -e LLAMA_URL=http://127.0.0.1:8080 \
  ghcr.io/dschonas04/spreadr-zentrale
```

- Web interface at `https://<server>:8430`, agent port 50054. Host networking so agents can
  find the hub via mDNS (otherwise `-p 8430:8430 -p 50054:50054 -e ZENTRALE_IP=<server IP>`).
- On first start the hub creates its identity (ML-DSA-65), a self-signed certificate
  (ECDSA P-384 for all its own addresses; the SHA-256 is in the log and the interface) and the
  account `admin`: `docker exec spreadr-zentrale cat /daten/erstes-passwort.txt`. Own
  certificate: `ZENTRALE_ZERTIFIKAT` and `ZENTRALE_ZERTIFIKAT_SCHLUESSEL`.
  `ZENTRALE_NUR_PQ=1` allows post-quantum key exchange only.
- The image contains Spreadr for all systems in the same version, with their SHA-256 built
  into the hub. The binary without a container downloads them from the release and checks them.
- `/llama` is the folder with `verbund.ini` and `models/`. Restarting llama-server when
  `verbund.ini` changes is up to the host (for example a systemd path unit, see below).

### Setup without a container

1. Pair under **Server** in Spreadr, or download Spreadr from the hub.
2. On the server, put `spreadr-zentrale-linux-amd64` from the releases at
   `/usr/local/bin/spreadr-zentrale` and run it as a service (example below).
3. Run llama-server in router mode with a preset file that gets `verbund.ini` appended:

   ```ini
   # in the llama-server unit
   ExecStartPre=/bin/sh -c 'cat /srv/llama/modelle.ini /srv/llama/verbund.ini > /srv/llama/gesamt.ini'
   ExecStart=/opt/llama.cpp/llama-server --models-preset /srv/llama/gesamt.ini ...
   ```

   With `--models-memory-margin` the router measures every model at startup and evicts as
   needed. A model with `load-on-startup = true` loads during those measurements, though, and
   occupies the cards: the pooled model's measurement then fails and the router does not make
   room for it later (`CUDA error: out of memory`). Load the main model only after the
   measurements, e.g. via `POST /models/load` once `GET /models` no longer reports any model as
   `unmeasured` or `measuring`.

4. The hub listens on `127.0.0.1:28430`. Put a TLS proxy in front. In the hub, pair the
   discovered machine under **Rechner** and add a model to the pool under **Modelle**.

```ini
[Service]
Environment=ZENTRALE_ADRESSE=127.0.0.1:28430
Environment=LLAMA_URL=http://127.0.0.1:8080
Environment=LLAMA_MODELLE=/srv/llama/models
Environment=VERBUND_INI=/srv/llama/verbund.ini
Environment=LLAMA_BUILD=b13019
Environment=LLAMA_PROGRAMM=/opt/llama.cpp/llama-server
Environment=LLAMA_OEFFENTLICH=https://llama.example:11434
Environment=LLAMA_RPC_KOPF=/opt/llama.cpp-src/ggml/include/ggml-rpc.h
ExecStart=/usr/local/bin/spreadr-zentrale
StateDirectory=spreadr-zentrale
```

With `LLAMA_DIENST=` (empty) the hub runs unprivileged as the llama-server user; a path unit
then takes care of the restart:

```ini
# llama-verbund.path
[Path]
PathChanged=/srv/llama/verbund.ini
Unit=llama-verbund.service
# llama-verbund.service
[Service]
Type=oneshot
ExecStart=/usr/bin/systemctl restart llama-server
```

For pairing it listens on `ZENTRALE_AGENTEN` (default `0.0.0.0:50054`). `ZENTRALE_SSO_AUS=1`
disables sign-in in case you locked yourself out.

## Is it worth it?

The network is the bottleneck: every layer on the borrowed machine costs a network round
trip. A model that already fits on the server tends to get slower. Spreadr pays off for models
that only run fully on GPUs with the extra VRAM, instead of partly on the CPU.

Measured on a home network (1 Gbit/s), gemma4 26B A4B, only the borrowed RTX 5080 via Spreadr:

| | Prompt (tokens/s) | Generation (tokens/s) |
|---|---|---|
| directly at the RPC server | 4085 | 65 |
| through Spreadr | 3577 | 61 |

## Security

- Joining and pairing are post-quantum (ML-KEM-768 hybrid with X25519, hub signature with
  ML-DSA-65). A downloaded file is an invitation: whoever has it can let one machine join,
  once, within 7 days. Open invitations can be revoked in the hub.
- The connection between server and Spreadr is neither encrypted nor authenticated, it is
  only protected by the sender address. Spreadr belongs on a trusted home network, not on the
  internet.
- Remote management (off until you turn it on) only accepts requests from allowed servers,
  signed with HMAC-SHA256. The key never crosses the wire, every signature is valid once and
  for at most 60 seconds. Traffic on the home network can still be read, it is not encrypted.
- The RPC server listens internally on `127.0.0.1`. Programs on the same machine can reach it,
  but anything already running there has access to the GPU anyway.

## Files

| | Windows | macOS |
|---|---|---|
| Settings | `%APPDATA%\Spreadr\einstellungen.json` | `~/Library/Application Support/Spreadr/einstellungen.json` |
| llama.cpp and log | `%LOCALAPPDATA%\Spreadr` | `~/Library/Application Support/Spreadr` |

## Changes

See [CHANGELOG.md](CHANGELOG.md) (German).

## Building

```sh
cargo build --release
```

Rust 1.88 or newer.

## License

MIT
