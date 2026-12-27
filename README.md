# Coco · Land of the Dead

A fan-made first-person city inspired by Pixar’s *Coco*. Cross the marigold aqueduct, follow the cobbled lantern street to the ofrenda and its winged alebrije, then climb from Belfry Walk into the Lantern Quarter and up to Crown Overlook. The outer stairways at the Arrival Gate and Crown Overlook lead into the Lower City. Follow its stone streets to the hillside staircases and climb to each row of houses.

## Visit locally

Requires Node.js 22.12+ (or 24+) and a WebGL 2 browser. Blender is **not** required to play.

```sh
npm ci
npm start
```

Open **http://127.0.0.1:4173**. Enter a visitor name and select **Cross the bridge**. By default the server listens only on this machine. You can use that URL in a second browser profile on the same machine.

### Invite another device on your LAN

1. Find the **IPv4 Address** of the host machine’s active Wi-Fi or Ethernet adapter (on Windows, run `ipconfig`). Use the private address, not the gateway. `HOST` accepts `127.0.0.1` or a private IPv4 address in `10.x.x.x`, `172.16–31.x.x`, or `192.168.x.x`; it does not bind to all interfaces.
2. Start the server with that address. Replace `192.168.1.42` below with the address you found:

   ```powershell
   # Windows PowerShell
   $env:HOST = '192.168.1.42'
   npm.cmd start
   ```

   ```sh
   # Bash or zsh
   HOST=192.168.1.42 npm start
   ```

3. Everyone, including the host, opens the **same** URL printed in the terminal (for example, `http://192.168.1.42:4173`) in a browser on that LAN. Use the literal IP and port, not `localhost`. Enter a name and select **Cross the bridge**. Set `PORT` to choose a different port.

Use a trusted LAN: anyone who can reach the address can join. The server does not change firewall settings, bypass Wi-Fi client isolation, or expose itself to the internet; do not port-forward it. Stop the LAN instance with `Ctrl+C` when finished. In PowerShell, run `Remove-Item Env:HOST` before restarting on loopback.

### Controls

- **WASD / arrows:** walk in the direction you are looking. **Shift:** run.
- **Mouse:** click the scene to capture the pointer and look; **Escape** releases it. If mouse capture is unavailable, drag to look.
- **Touch:** use the bottom-left joystick to move in any direction. Push it farther to run; drag the scene with another finger to look while moving. Chat starts collapsed.
- **Enter:** focus chat and release the cursor. **Escape:** close chat input focus and return to movement.
- **Mic off / Mic on:** toggle your microphone. It starts off; turning it off releases the microphone without muting nearby visitors. Voice fades after 3 m and is inaudible at 12 m or farther. Microphone capture requires HTTPS or loopback; the plain HTTP LAN URL supports text chat, but not microphone capture. Voice is relayed live and not recorded by the server.
- **Leave:** leave the room and return to the crossing. Closing the tab removes the visitor when its connection closes; a heartbeat removes broken connections that never report a close.
- Up to 24 visitors share positions and live chat. Chat is plain text, with no replay for new or returning visitors. No accounts, database, browser storage, or durable chat/session history.

## Production release for OCI

GitHub Actions runs tests and builds on pushes to `main`, pull requests, and manual runs. Successful pushes to `main` and manual runs publish a `coco-release-<commit SHA>` artifact (retained for 14 days) under the run’s **Artifacts** section. Download it and extract the enclosed `coco-release.tgz` for a manual release, or enable automatic installation on OCI below.

Target: `free-tier-amd-2` in `ap-osaka-1`, `VM.Standard.E2.1.Micro` (AMD x86-64, 1 OCPU, 1 GiB RAM). Build off-host so the VM runs just the production Node process.

On the build machine, from the project root:

```sh
npm ci
npm run build
tar -czf ../coco-release.tgz dist server shared package.json package-lock.json
```

For a future deployment, extract that archive into an empty release directory on the VM. From that directory, install only production dependencies and run the prebuilt server:

```sh
npm ci --omit=dev
NODE_ENV=production HOST=127.0.0.1 PORT=4173 PUBLIC_ORIGIN=https://coco.example.com node server/index.js
```

Replace the example URL with the final HTTPS origin, with no path. `PUBLIC_ORIGIN` requires a loopback bind. Do not use `npm start` on the VM: it rebuilds the client. Node and the production packages are sufficient; do not copy `node_modules` from the build machine.

Use an HTTPS reverse proxy for that hostname. Forward the page, assets, and `/room` to `http://127.0.0.1:4173`, preserve the public `Host` and browser `Origin` headers, and forward WebSocket upgrades. Players open the same public HTTPS URL; the browser uses `wss://` on that origin. Keep the Node port private. A Node restart clears the district.

### Enable automatic deployment

On the VM, provision an unprivileged deployment account with SSH key access, Node.js 24 and npm on its noninteractive PATH, and a persistent user systemd manager (an administrator can run `loginctl enable-linger <account>`). Under that account save the following as `~/.config/systemd/user/coco.service`, replacing the example HTTPS origin. Run `systemctl --user daemon-reload` and `systemctl --user enable coco.service`; the first deployment starts it.

```ini
[Unit]
Description=Coco district

[Service]
WorkingDirectory=%h/coco/current
Environment=NODE_ENV=production HOST=127.0.0.1 PORT=4173 PUBLIC_ORIGIN=https://coco.example.com
ExecStart=/usr/bin/env node server/index.js
Restart=on-failure

[Install]
WantedBy=default.target
```

Ensure the systemd service PATH also contains Node. Keep the HTTPS reverse proxy as described above, and ensure the Actions runner can reach SSH without opening the Node port. In GitHub, protect `main` with an active repository ruleset (blocking direct pushes, force pushes, and deletions, and requiring pull requests plus the `ci-gate` status check) and configure environment `oci-production` with custom deployment branch policies restricted exclusively to `main`. Add environment secrets `OCI_HOST`, `OCI_USER`, `OCI_SSH_KEY` (a dedicated deployment key, not a personal SSH key), and `OCI_KNOWN_HOSTS` (the VM host key verified out of band, in OpenSSH known_hosts format). Set the **repository** Actions variable `OCI_DEPLOY_ENABLED=true` only after those prerequisites are ready. See [`ops/github-protection-runbook.md`](ops/github-protection-runbook.md) for the exact `gh api` setup commands and run `ops/check-github-protection.sh` to audit live settings for policy drift.

Only a push to `main` that passes CI can deploy. The deployment downloads the artifact built for that run and commit, installs it into `~/coco/releases`, switches `current`, and restarts the service. PRs, feature branches, and manual workflow runs cannot deploy. If restart or the loopback HTTP check fails, it restores the previous release (or stops the first release). After the health check succeeds, older release directories are pruned automatically, retaining the active `current` release plus the `KEEP_RELEASES` most recent previous releases (default `3`). Deployments clear active multiplayer sessions.

## Scene scale

One world unit is **one metre**. These are authored dimensions, not measurements from the film.

| Feature | Dimensions |
| --- | --- |
| Marigold Bridge deck | 45.5 m × 8.4 m |
| First-person eye / visitor / market doorway | 1.64 m eye height / about 1.76 m tall / 1.09 m wide × 2.16 m tall |
| Arrival stairs | Six 0.15 m rises, 1 m treads |
| Plaza floor / Belfry Walk | 0.9 m / 2.7 m above the bridge |
| Lookout stairs | Twelve 0.15 m rises, 0.5 m treads |
| Plaza / rear elevated crossing | 30 m × 24 m / 58 m long |
| Lantern Quarter / Crown Overlook | 5.4 m / 8.1 m above the bridge |
| Crown Overlook deck | 38 m × 12 m |

You can walk to every building’s door, including on the upper terraces, and step inside through 524 building entrances into 527 enterable interiors. Edges, walls, the ofrenda and the alebrije’s plinth block movement. The district map shows the routes from above; staircases connect walkways that share the same footprint.

## Blender source

[`art/build_city.py`](art/build_city.py) builds the geometry in a separate metric Blender scene and writes the Draco-compressed [`ciudad.glb`](public/assets/ciudad.glb) plus the [`shared collision map`](shared/district.json). The browser loads that exported asset; no models or textures are fetched from outside this workspace.

To regenerate with Blender 5.x, use the Blender Python Console or the Blender MCP `execute_blender_code` tool:

```python
import runpy
city = runpy.run_path(r"/absolute/path/to/art/build_city.py")
city["export"](city["build"]())
```

The shipped scene was built in Blender 5.3.1 via the registered `uvx blender-mcp` stdio server: `get_scene_info` inspected the active scene, and `execute_blender_code` built the district and ran the glTF/Draco export. Reference only: [Disney’s marigold crossing](https://thewaltdisneycompany.com/app/uploads/Coco59c2b7f613a36-1024x429.jpg), [terraced city](https://thewaltdisneycompany.com/app/uploads/Coco59a0917a0a349-1024x525.jpg), and [arrival checkpoint](https://www.youtube.com/watch?v=FRLkTKDXuqY). No film assets were copied into the scene.

## Verification

- `npm test`: routes from the bridge to every doorstep, navigation at overlapping elevations, and the room protocol.
- `npm run test:bench`: opt-in serial wall-clock benchmarks (`test/bench/*.bench.test.js`) for navigation, city batching, district map updates, and room passcode hashing.
- `npm run test:browser`: two isolated installed Chrome sessions; first-person mouse and touchscreen look, chat focus, a continuous walk from the bridge to Crown Overlook, and same-origin restart. Set `BROWSER_CHANNEL=msedge` to use Edge.
- `npm run test:voice`: two browser sessions with a simulated microphone cover permission, capture release, nearby playback with the listener's mic off, and walking out of range and back.
- `npm run test:reconnect`: desktop and mobile auto-reconnect, offline retry, Leave/Return teardown, and transit ETA restoration.
- `npm run check`, `shellcheck`, `actionlint`, and `npm audit --omit=dev --audit-level=high`: Biome linting and formatting, shell script static analysis, GitHub Actions workflow linting, and production dependency auditing. See [`AGENTS.md`](AGENTS.md) for full local verification details.
- Screenshots: [arrival vista](evidence/01-arrival-vista.jpg), [multiplayer crossing](evidence/02-marigold-bridge-multiplayer.jpg), [ofrenda](evidence/03-plaza-street-level.jpg), [Belfry Walk](evidence/04-belfry-walk.jpg), [Lantern Quarter](evidence/05-lantern-quarter.jpg), [Crown Overlook](evidence/06-crown-overlook.jpg), [alebrije](evidence/07-plaza-alebrije.jpg), [touch look](evidence/08-touch-look.jpg).