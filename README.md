# Cambridge

Use your iPhone as a webcam on Windows 11. Cambridge streams video from Safari over a local connection and makes it available to apps through a Windows virtual camera.

DirectLink supports wireless 1080p at 60 fps on compatible hardware. Actual frame rates depend on the camera, network and PC.

## Build and run

Use Windows 11 x64, Node.js 22.14 or later, Visual Studio C++ Build Tools and the Windows SDK.

```powershell
npm.cmd exec --yes --package=pnpm@11.22.0 -- pnpm install --frozen-lockfile
npm.cmd run setup:electron
npm.cmd run check
npm.cmd run camera:build
npm.cmd run performance
```

## Connect

1. Choose **Pair New iPhone** and select DirectLink or your local network.
2. Follow the certificate setup on first use. Open the displayed HTTPS address in Safari.
3. Match the pairing code, approve the phone and tap **Start camera**.
4. Follow the [virtual camera setup](docs/CAMERA.md) to use Cambridge in Discord or OBS.

## License

[MIT](LICENSE)
