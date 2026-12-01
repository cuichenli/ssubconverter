# Clash subscription converter

Reads subscription URLs from the notes of login items in the Vaultwarden folder
`机场`, combines them into a Clash configuration, applies custom rules, and updates
the `clash` file in a GitHub Gist.

Run from the repository directory on Linux x64 with Node.js 24, pnpm, tar, and the
Bitwarden CLI installed (`npm install -g @bitwarden/cli@2025.12.0`):

```sh
pnpm install
pnpm test
pnpm run convert
```

Set these environment variables before running:

| Variable | Purpose |
| --- | --- |
| `VAULTWARDEN_SERVER_URL` | Vaultwarden server address |
| `API_CLIENT_ID` | Bitwarden API client ID |
| `API_CLIENT_SECRET` | Bitwarden API client secret |
| `MASTER_PASSWORD` | Password used to unlock the vault |
| `PROCESS_SCRIPTS_URL` | URL of the private JavaScript rules script defining `main(config)` |
| `GIST_ID` | Gist to update |
| `GIST_TOKEN` | GitHub token with permission to update the Gist |
| `SUBCONVERTER_VERSION` | Optional converter version; defaults to `0.9.8` |

`main.mjs` runs the workflow in order: read the vault, download subscriptions,
prepare subconverter, generate Clash YAML, apply rules, and publish. Failed
subscription downloads are skipped; at least one must succeed. The vault CLI is
logged out after reading subscriptions.

To change conversion settings, edit `pref.toml` or `generateClashConfig()` in
`main.mjs`. Rules run in this order: the private script's `main(config)`,
`cleanup.mjs` for invalid Hysteria proxies, then `gemini-manual.mjs` for Gemini
routing. The private script is downloaded and loaded as a module each run.

The final configuration is saved to `output.yaml` and published as `clash`.
Converter logs are in `out-clash.tmp`. Downloaded subscriptions, converter files,
and generated configuration are ignored by Git.

GitHub Actions runs tests and the same conversion command on pushes to `main`
and hourly. Supply the environment variables above through the existing `build`
environment's secrets, with `SUBCONVERTER_VERSION` as an optional variable.
