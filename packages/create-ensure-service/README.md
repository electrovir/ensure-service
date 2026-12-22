# create-ensure-service

Installs the latest [`ensure-service`](https://www.npmjs.com/package/ensure-service) globally, replacing any older global version, and then runs `ensure-service init`, which adds the current directory as a service and runs it once per minute, through a LaunchAgent on macOS and a cron elsewhere.

## Usage

```sh
npm init ensure-service@latest
```
