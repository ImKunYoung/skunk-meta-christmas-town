# Coco · Land of the Dead

A fan-made, walkable district inspired by Pixar’s *Coco*. Cross the marigold aqueduct and customs gate, follow the papel picado into the Plaza of Memories, then take either stair up to the lookouts and Belfry Walk.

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

- **WASD / arrows:** walk. **Shift:** run. **Drag:** look around. **Scroll:** zoom.
- **Enter:** focus chat. **Escape:** return to movement. A touch D-pad is available on touch screens.
- **Leave:** leave the room and return to the crossing. Closing the tab removes the visitor when its connection closes; a heartbeat removes broken connections that never report a close.
- Up to 24 visitors share positions and live chat. Chat is plain text, with no replay for new or returning visitors. No accounts, database, browser storage, or durable chat/session history.

## Production release for OCI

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

## Scene scale

One world unit is **one metre**. These are authored dimensions, not measurements from the film.

| Feature | Dimensions |
| --- | --- |
| Walkable district envelope | 72 m east–west × 108 m north–south |
| Marigold Bridge deck | 45.5 m × 8.4 m |
| Visitor / market doorway | About 1.76 m tall / 1.09 m wide × 2.16 m tall |
| Arrival stairs | Six 0.15 m rises, 1 m treads |
| Plaza floor / Belfry Walk | 0.9 m / 2.7 m above the bridge |
| Lookout stairs | Twelve 0.15 m rises, 0.5 m treads |
| Plaza / rear elevated crossing | 30 m × 24 m / 58 m long |

The decorative city, distant aqueducts and abyss extend beyond the playable routes. Bridge and balcony edges, customs towers, market buildings and the central fountain block movement.

## Blender source

[`art/build_city.py`](art/build_city.py) builds the geometry in a separate metric Blender scene and writes the Draco-compressed [`ciudad.glb`](public/assets/ciudad.glb) plus the [`shared collision map`](shared/district.json). The browser loads that exported asset; no models or textures are fetched from outside this workspace.

To regenerate with Blender 5.x, use the Blender Python Console or the Blender MCP `execute_blender_code` tool:

```python
import runpy
city = runpy.run_path(r"/absolute/path/to/art/build_city.py")
city["build"]()
city["export"]()
```

The shipped scene was built in Blender 5.3.1 via the registered `uvx blender-mcp` stdio server: `get_scene_info` inspected the active scene, and `execute_blender_code` built the district and ran the glTF/Draco export. Reference only: [Disney’s marigold crossing](https://thewaltdisneycompany.com/app/uploads/Coco59c2b7f613a36-1024x429.jpg), [terraced city](https://thewaltdisneycompany.com/app/uploads/Coco59a0917a0a349-1024x525.jpg), and [arrival checkpoint](https://www.youtube.com/watch?v=FRLkTKDXuqY). No film assets were copied into the scene.

## Verification

- `npm test`: navigation geometry and room protocol.
- `npm run test:browser`: two isolated installed Chrome sessions, the walk from bridge to plaza and up to Belfry Walk, and same-origin restart. Set `BROWSER_CHANNEL=msedge` to use Edge. Screenshots: [arrival](evidence/01-arrival-vista.jpg), [multiplayer crossing](evidence/02-marigold-bridge-multiplayer.jpg), [plaza](evidence/03-plaza-street-level.jpg), [Belfry Walk](evidence/04-belfry-walk.jpg).