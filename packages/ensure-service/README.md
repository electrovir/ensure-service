# ensure-service

Restarts a configured service when its local HTTP health check fails. Most effective when run once per minute, which `ensure-service init` sets up.

## Install

For configuring an individual repo:

```sh
npm i -D ensure-service
```

For running this for any service on your computer/server:

```sh
npm i -g ensure-service
```

## Init

To set up this package and schedule it on a fresh server, run the following from the directory of the service you want to keep running:

```sh
npm init ensure-service@latest
```

Keep the `@latest`: without it, npm may reuse an older cached version of the initializer.

This installs the latest `ensure-service` globally, replacing any older global version, and then runs `ensure-service init`. If `ensure-service` is already installed globally, you can run `ensure-service init` directly. It:

1. Adds a service for the current directory to `~/.config/ensure-service/config.json`, creating the file if needed. Run it again from another directory to add another service.
2. Removes non-interactive Bash guards from `~/.bashrc` when present.
3. On macOS, installs and loads a LaunchAgent at `~/Library/LaunchAgents/com.electrovir.ensure-service.plist` that runs `ensure-service ensure ~/.config/ensure-service/config.json` once per minute in bash with `~/.bashrc` loaded. It does not touch your crontab. A LaunchAgent runs in your login session, so services it starts can read your login keychain. Processes started from cron cannot, which logs out tools that keep credentials there, such as Claude Code.
4. Elsewhere, adds the following to the top of your crontab, so every cron job runs in bash with `~/.bashrc` loaded, and adds a once-per-minute cron command that runs `ensure-service ensure ~/.config/ensure-service/config.json` to the end of your crontab:
    ```
    SHELL=/bin/bash
    HOME=<your home directory>
    BASH_ENV=$HOME/.bashrc
    ```
    - [explanation](https://electrovir.com/post/2025-08-16-T02-cron-jobs-that-dont-suck)
5. If any service in the config uses Tailscale, on Linux, prints the `sudo tailscale set --operator=<user>` command to run if you are not already Tailscale's operator, since Tailscale Services cannot be published from cron without it.

To only do steps 2 through 5, see [Scheduling an existing config](#scheduling-an-existing-config).

Init asks for each service's name, suggesting one based on its directory (lowercased, with other characters turned into `-`), and its port. It then asks for `serviceStartCommand`, `startServiceCwd`, `healthCheckUrl`, and `useTailscaleService` (see [Config](#config)). Leave an answer blank to keep that option at its default. `startServiceCwd` defaults to the current directory, and the others are left out of the config. Init skips the `useTailscaleService` question when the config already sets `useTailscaleService` at the top level. Each question is also skipped when its flag is given, so passing every prompted flag runs init without prompts. Pass `--skip-prompts` to skip every question, treating each one without a flag as left blank. Rerunning from a directory that is already configured leaves the config unchanged. If the existing config file is not a valid config, it is replaced with a new one containing only the current service.

| Flag                              | Description                                                                                                                              |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `--name`                          | Name for this service. When omitted, init asks for it.                                                                                   |
| `--port`                          | Port this service listens on. When omitted, init asks for it, suggesting one more than the highest port already in the config (or 3000). |
| `--service-start-command`         | `serviceStartCommand`. When omitted, init asks for it.                                                                                   |
| `--start-service-cwd`             | `startServiceCwd`, resolved against the current directory. When omitted, init asks for it.                                               |
| `--health-check-url`              | `healthCheckUrl`. When omitted, init asks for it.                                                                                        |
| `--use-tailscale-service`         | `useTailscaleService`, either `true` or `false`. When omitted, init asks for it unless the config sets it at the top level.              |
| `--health-check-timeout-seconds`  | `healthCheckTimeout`, in seconds.                                                                                                        |
| `--service-start-timeout-seconds` | `serviceStartTimeout`, in seconds.                                                                                                       |
| `--log-dir-path`                  | `logDirPath`, resolved against the current directory.                                                                                    |
| `--lock-file-path`                | `lockFilePath`, resolved against the current directory.                                                                                  |
| `--skip-prompts`                  | Skip every question. Options without a flag use their defaults.                                                                          |
| `--overwrite`                     | Replace the existing config with one containing only this service.                                                                       |

## Usage

This package is primarily intended to be used via CLI:

-   global install: `ensure-service ensure my-config.json`
-   repo install: `npx ensure-service ensure my-config.json`

Any file format supported by [`config-vir`](https://www.npmjs.com/package/config-vir) may be used for the config file.

There is also a JS API exported by this package that you can import and use (see the types exported by this package to know how to use it)

## Scheduling an existing config

Do steps 2 through 5 of [Init](#init) without adding a service, for example to schedule an existing `~/.config/ensure-service/config.json` on a new machine or to reload the LaunchAgent:

```sh
ensure-service install
```

If `~/.config/ensure-service/config.json` does not exist, it is created with no services. If the file is not a valid config, `install` fails without changing anything.

## Opening the config

Show `~/.config/ensure-service/config.json` (the file `ensure-service init` writes) in your file explorer:

```sh
ensure-service config
```

## Restarting services

Restart services from `~/.config/ensure-service/config.json` right away, even if they are healthy:

```sh
ensure-service restart api web-app
```

With no service names, it shows a list to select one or more services to restart from. It fails without restarting anything if a name is not in the config, and it fails for a service that a scheduled run is checking at the same moment. One failing service does not stop the others from restarting.

## Finding service processes

Each service started by ensure-service runs in its own process group, led by a shell labeled `ensure-service:<service-name>`. List every service in `~/.config/ensure-service/config.json`, with the running processes that ensure-service finds for each one:

```sh
ensure-service list
```

A configured service with no running labeled process group is listed with the result of its health check instead, run the same way as on each scheduled run. If it is unhealthy, no running process was found, and the path of its latest log is shown when it has one. If it is healthy, it is running where ensure-service cannot list it: it was started some other way, such as by hand in a terminal, or its labeled shell is gone, such as when its start command moves it into the background and exits. Running services that ensure-service started but that are no longer in the config are still listed.

To stop a service and everything it started, run `kill -- -<process group>` for each process group that `ensure-service list` prints for it.

## Config

The config lists every service to check under `services`, keyed by service name. All services are checked in parallel on each run, and one failing service does not stop the others.

```json
{
    "services": {
        "api": {
            "servicePort": 3000,
            "startServiceCwd": "/home/me/repos/api"
        },
        "web-app": {
            "servicePort": 8080,
            "serviceStartCommand": "npm run serve",
            "startServiceCwd": "/home/me/repos/web-app"
        }
    }
}
```

Set the optional top-level `useTailscaleService` to `true` to run every service as a Tailscale service. Each service can override it by setting its own `useTailscaleService`. The optional top-level `useTailscaleHttps` works the same way. See [Tailscale](#tailscale) for the required setup.

Service names must be a single DNS label: lowercase letters, digits, and hyphens, at most 63 characters, not starting or ending with a hyphen.

Each service requires `servicePort`. All other fields are optional: any field omitted, set to `undefined`, or set to `null` will fallback to its default noted below. Two services may not share a `servicePort`, `lockFilePath`, or `logDirPath`.

| Option                | Default                                       | Description                                                                                                                                              |
| --------------------- | --------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `healthCheckTimeout`  | `{seconds: 10}`                               | Maximum time to wait for the health-check request before considering the service unhealthy.                                                              |
| `healthCheckUrl`      | `http://127.0.0.1:<servicePort>/health`       | URL that must return a successful HTTP response for the service to be considered healthy. An `http:` URL is checked over HTTPS when its port speaks TLS. |
| `lockFilePath`        | `~/.config/ensure-service/<serviceName>/lock` | File used to prevent overlapping checks.                                                                                                                 |
| `logDirPath`          | `~/.config/ensure-service/<serviceName>/logs` | Directory where stdout and stderr from restarted services are written.                                                                                   |
| `serviceStartCommand` | `npm start`                                   | Shell command used to start the service after a failed health check.                                                                                     |
| `serviceStartTimeout` | `{minutes: 5}`                                | Grace period after a service start: a recently updated log directory prevents another restart while the service boots.                                   |
| `servicePort`         | Required                                      | Port whose listening processes are stopped before the service is restarted, along with every process from the service's previous start.                  |
| `startServiceCwd`     | Current working directory                     | Directory in which `serviceStartCommand` runs.                                                                                                           |
| `useTailscaleService` | Top-level `useTailscaleService`               | Run this service as a Tailscale service. See [Tailscale](#tailscale).                                                                                    |
| `useTailscaleHttps`   | Top-level `useTailscaleHttps`                 | Have Tailscale serve HTTPS with its own certificate, which makes this service's name public. See [Tailscale](#tailscale).                                |

Timeouts accept objects with one or more units, such as `{seconds: 30}` or `{minutes: 2, seconds: 30}`.

## Tailscale

Each service with `useTailscaleService` is published as the [Tailscale Service](https://tailscale.com/kb/1552/tailscale-services) `svc:<service name>`, reachable from your tailnet at `https://<service name>.<tailnet name>.ts.net`, or at `http://<service name>.<tailnet name>.ts.net` for a plain HTTP service in passthrough mode. Once the service passes its health check, ensure-service:

1. Creates the Tailscale Service, or adds the port it needs (443, or 80 for a plain HTTP service in passthrough mode) to an existing one. Its other settings are kept.
2. Runs `tailscale serve` so this machine forwards that port of the Service to the service's port. If this machine was already forwarding port 80 or 443 of the Service any other way, it turns that off first.
3. Approves this machine as a host of the Tailscale Service.

A service counts as HTTPS when its `healthCheckUrl` uses HTTPS or its port speaks TLS. Each service is forwarded in one of two modes:

-   **TLS passthrough (default)**: runs `tailscale serve --service=svc:<service name> --tcp=443 tcp://localhost:<servicePort>`. Tailscale forwards the raw TLS traffic and requests no certificate, so the name does not appear in Certificate Transparency logs. The service must serve HTTPS itself, with a certificate for `<service name>.<tailnet name>.ts.net` (or `*.<tailnet name>.ts.net`), and every client device must trust that certificate, such as by installing the private root CA that signed it. A plain HTTP service is forwarded on port 80 instead (`--tcp=80`), so it is reachable at `http://<service name>.<tailnet name>.ts.net`, unencrypted apart from Tailscale's own encryption between devices. Tailscale adds no identity headers and does not strip them, so the service must not trust a `Tailscale-User-Login` or similar header from a client.
-   **HTTPS (`useTailscaleHttps`)**: runs `tailscale serve --service=svc:<service name> --https=443 <target>`. Tailscale terminates HTTPS with a Let's Encrypt certificate for `<service name>.<tailnet name>.ts.net`. Every such certificate is published in public [Certificate Transparency](https://certificate.transparency.dev) logs, so anyone can see that name. An HTTPS service is forwarded to `https://localhost:<servicePort>`, so this machine must trust the service's certificate and the certificate must cover `localhost`. Otherwise Tailscale rejects it and requests fail. Tailscale strips any `Tailscale-User-*` headers a client sends and sets its own for clients owned by a user (tagged devices get none). Switching a service back to passthrough does not remove a certificate Tailscale already obtained from the logs.

This needs the `tailscale` CLI on this machine and a Tailscale OAuth client so ensure-service can call the Tailscale API:

1. Open the [Trust credentials](https://console.tailscale.com/admin/settings/trust-credentials) page of the Tailscale admin console and create an OAuth client. Only Owners, Admins, Network admins, and IT admins can create one.
2. Give it these two scopes and no others:
    - **Services**: read and write.
    - **Devices Core**: read and write. Add the tag this machine uses, such as `tag:server`.
3. Fill in the client ID and secret in `~/.config/ensure-service/tailscale-key.json`:
    ```json
    {
        "clientId": "<client ID>",
        "clientSecret": "tskey-client-..."
    }
    ```

Tailscale checks run at most once every 30 minutes per service, tracked in `~/.config/ensure-service/tailscale-progress.json`. Delete that file to check every service on the next run.

Tailscale only lets a machine host a Service if it is logged in with a tag, not a user account.
