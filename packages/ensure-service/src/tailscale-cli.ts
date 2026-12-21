import {getObjectTypedEntries} from '@augment-vir/common';
import {convertDuration} from 'date-vir';
import {execFile} from 'node:child_process';
import {access} from 'node:fs/promises';
import {promisify} from 'node:util';
import {assertValidShape, defineShape, optionalShape, recordShape} from 'object-shape-tester';

/**
 * The parts of the local `tailscale` CLI that ensure-service uses.
 *
 * @category Internal
 */
export type TailscaleCli = {
    /** Read this device's stable node ID. */
    readDeviceId(): Promise<string>;
    /**
     * Read every port this device serves for a Tailscale Service, in the form
     * {@link TailscaleCli.serveService} takes.
     */
    readServiceServes(
        params: Readonly<{
            /** Includes the `svc:` prefix. */
            tailscaleServiceName: string;
        }>,
    ): Promise<TailscaleServe[]>;
    /**
     * Serve a port of a Tailscale Service, forwarding to a local target. A `tcp://` target forwards
     * raw TCP. Any other target gets HTTPS terminated by Tailscale. Fails if the port already
     * forwards in the other way.
     */
    serveService(params: Readonly<TailscaleServeParams>): Promise<void>;
    /** Stop serving a port of a Tailscale Service, which currently forwards to `target`. */
    stopServingService(params: Readonly<TailscaleServeParams>): Promise<void>;
};

/**
 * One port of a Tailscale Service and the local target it forwards to.
 *
 * @category Internal
 */
export type TailscaleServe = {
    port: number;
    /** Such as `http://localhost:3000`, `https://localhost:3000`, or `tcp://localhost:3000`. */
    target: string;
};

/**
 * Parameters for {@link TailscaleCli.serveService} and {@link TailscaleCli.stopServingService}.
 *
 * @category Internal
 */
export type TailscaleServeParams = TailscaleServe & {
    /** Includes the `svc:` prefix. */
    tailscaleServiceName: string;
};

const tailscaleStatusShape = defineShape({
    Self: {
        ID: '',
    },
});

/** Output of `tailscale serve status --json`, reduced to the parts ensure-service reads. */
const tailscaleServeStatusShape = defineShape({
    Services: optionalShape(
        recordShape({
            keys: '',
            values: {
                /** Keyed by port. */
                TCP: optionalShape(
                    recordShape({
                        keys: '',
                        values: {
                            /** `<host>:<port>` of a raw TCP forward. */
                            TCPForward: optionalShape(''),
                        },
                    }),
                ),
                /** Keyed by `<host name>:<port>`. */
                Web: optionalShape(
                    recordShape({
                        keys: '',
                        values: {
                            /** Keyed by URL path. */
                            Handlers: recordShape({
                                keys: '',
                                values: {
                                    Proxy: optionalShape(''),
                                },
                            }),
                        },
                    }),
                ),
            },
        }),
    ),
});

/** The macOS app's CLI is not on `PATH`, which cron's minimal `PATH` would miss anyway. */
async function findTailscaleCliPath() {
    const macAppCliPath = '/Applications/Tailscale.app/Contents/MacOS/Tailscale';

    try {
        await access(macAppCliPath);
        return macAppCliPath;
    } catch {
        return 'tailscale';
    }
}

function createPortFlag({port, target}: Readonly<TailscaleServe>) {
    return `${target.startsWith('tcp://') ? '--tcp' : '--https'}=${port}`;
}

/**
 * Create a {@link TailscaleCli} that runs this device's `tailscale` CLI.
 *
 * @category Internal
 */
export function createTailscaleCli(): TailscaleCli {
    async function runTailscale(args: ReadonlyArray<string>) {
        return await promisify(execFile)(await findTailscaleCliPath(), args, {
            env: {
                ...process.env,
                /**
                 * Without `TERM`, which cron does not set, the macOS app's binary tries to open the
                 * GUI instead of acting as a CLI, and never exits.
                 */
                TERM: process.env.TERM || 'dumb',
            },
            /** A hung command would otherwise hold up this and every later run. */
            timeout: convertDuration(
                {
                    minutes: 1,
                },
                {
                    milliseconds: true,
                },
            ).milliseconds,
        });
    }

    return {
        async readDeviceId() {
            const status: unknown = JSON.parse(
                (
                    await runTailscale([
                        'status',
                        '--json',
                    ])
                ).stdout,
            );
            assertValidShape(status, tailscaleStatusShape);

            return status.Self.ID;
        },
        async readServiceServes({tailscaleServiceName}) {
            const serveStatus: unknown = JSON.parse(
                (
                    await runTailscale([
                        'serve',
                        'status',
                        '--json',
                    ])
                ).stdout,
            );
            assertValidShape(serveStatus, tailscaleServeStatusShape);

            const serviceStatus = serveStatus.Services?.[tailscaleServiceName];

            return getObjectTypedEntries(serviceStatus?.TCP || {}).flatMap(
                ([
                    port,
                    tcpHandler,
                ]): TailscaleServe[] => {
                    const target = tcpHandler.TCPForward
                        ? `tcp://${tcpHandler.TCPForward}`
                        : getObjectTypedEntries(serviceStatus?.Web || {}).find(([hostPort]) => {
                              return hostPort.endsWith(`:${port}`);
                          })?.[1].Handlers['/']?.Proxy;

                    return target
                        ? [
                              {
                                  port: Number(port),
                                  target,
                              },
                          ]
                        : [];
                },
            );
        },
        async serveService({tailscaleServiceName, ...serve}) {
            await runTailscale([
                'serve',
                '--bg',
                '--yes',
                `--service=${tailscaleServiceName}`,
                createPortFlag(serve),
                serve.target,
            ]);
        },
        async stopServingService({tailscaleServiceName, ...serve}) {
            await runTailscale([
                'serve',
                '--yes',
                `--service=${tailscaleServiceName}`,
                createPortFlag(serve),
                'off',
            ]);
        },
    };
}
