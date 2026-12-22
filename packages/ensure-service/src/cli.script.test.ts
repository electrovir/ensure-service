import {assert} from '@augment-vir/assert';
import {ensureArray, logColors, selectFrom, shellQuote} from '@augment-vir/common';
import {runShellCommand} from '@augment-vir/node';
import {describe, it} from '@augment-vir/test';
import {once} from 'node:events';
import {access, mkdir, mkdtemp, readdir, readFile, rm, writeFile} from 'node:fs/promises';
import {createServer, type Server} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {type ServiceOptions} from './config.js';
import {killServiceProcessGroups} from './process.js';

function createCheckServerOptions({
    logDirPath,
    lockFilePath,
    port,
}: Readonly<{
    logDirPath: string;
    lockFilePath: string;
    port: number;
}>) {
    return {
        healthCheckTimeout: {
            seconds: 1,
        },
        healthCheckUrl: `http://127.0.0.1:${port}/`,
        logDirPath,
        lockFilePath,
        servicePort: port,
        serviceStartCommand: process.execPath,
        startServiceCwd: process.cwd(),
    } satisfies ServiceOptions;
}

async function listenOnAvailablePort(server: Server) {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');

    const serverAddress = server.address();

    assert.isDefined(serverAddress);
    assert.isNotString(serverAddress);

    return serverAddress.port;
}

async function closeServer(server: Server) {
    server.close();
    await once(server, 'close');
}

async function runEnsureServiceCli(
    cliArgs: string | ReadonlyArray<string>,
    env: NodeJS.ProcessEnv = process.env,
) {
    return runShellCommand(
        [
            'tsx',
            shellQuote(join(import.meta.dirname, 'cli.script.ts')),
            ...ensureArray(cliArgs).map((cliArg) => shellQuote(cliArg)),
        ].join(' '),
        {
            env,
        },
    );
}

/** Points the default config path into `homePath`. */
async function writeDefaultConfig(homePath: string, config: unknown) {
    const configDirPath = join(homePath, '.config', 'ensure-service');

    await mkdir(configDirPath, {
        recursive: true,
    });
    await writeFile(join(configDirPath, 'config.json'), JSON.stringify(config));
}

describe('cli.script.ts', () => {
    it('loads service options from a config with unrelated properties', async () => {
        const server = createServer((_request, response) => {
            response.end();
        });
        const port = await listenOnAvailablePort(server);
        const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ensure-service-'));
        const configPath = join(temporaryDirectory, 'ensure-service.config.json');

        await writeFile(
            configPath,
            JSON.stringify({
                services: {
                    'test-service': {
                        ...createCheckServerOptions({
                            logDirPath: join(temporaryDirectory, 'logs'),
                            lockFilePath: join(temporaryDirectory, 'ensure.lock'),
                            port,
                        }),
                        healthTimeout: {
                            seconds: 1,
                        },
                    },
                },
                unrelated: true,
            }),
        );

        try {
            assert.deepEquals(
                selectFrom(
                    await runEnsureServiceCli([
                        'ensure',
                        configPath,
                    ]),
                    {
                        error: true,
                        exitCode: true,
                        exitSignal: true,
                    },
                ),
                {
                    error: undefined,
                    exitCode: 0,
                    exitSignal: undefined,
                },
            );
        } finally {
            await closeServer(server);
            await rm(temporaryDirectory, {
                force: true,
                recursive: true,
            });
        }
    });

    it('rejects a config with an invalid service name', async () => {
        const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ensure-service-'));
        const configPath = join(temporaryDirectory, 'ensure-service.config.json');

        await writeFile(
            configPath,
            JSON.stringify({
                services: {
                    Invalid_Name: {
                        servicePort: 3000,
                    },
                },
            }),
        );

        try {
            assert.isDefined(
                (
                    await runEnsureServiceCli([
                        'ensure',
                        configPath,
                    ])
                ).error,
            );
        } finally {
            await rm(temporaryDirectory, {
                force: true,
                recursive: true,
            });
        }
    });

    it('exits with an error when a service fails', async () => {
        const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ensure-service-'));
        const configPath = join(temporaryDirectory, 'ensure-service.config.json');

        await writeFile(
            configPath,
            JSON.stringify({
                services: {
                    'test-service': createCheckServerOptions({
                        logDirPath: join(temporaryDirectory, 'logs'),
                        lockFilePath: join(temporaryDirectory, 'ensure.lock'),
                        port: 0,
                    }),
                },
            }),
        );

        try {
            const {error, stderr} = await runEnsureServiceCli([
                'ensure',
                configPath,
            ]);

            assert.isDefined(error);
            assert.isTrue(stderr.includes('Failed to ensure services: test-service.'));
        } finally {
            await rm(temporaryDirectory, {
                force: true,
                recursive: true,
            });
        }
    });

    it('rejects a config path without a command', async () => {
        const {error, stderr} = await runEnsureServiceCli('ensure-service.config.json');

        assert.isDefined(error);
        assert.isTrue(stderr.includes('Invalid command argument'));
    });

    it('rejects ensuring without a config path', async () => {
        const {error, stderr} = await runEnsureServiceCli('ensure');

        assert.isDefined(error);
        assert.isTrue(stderr.includes("'ensure' requires exactly one config file path"));
    });

    it('restarts the named services from the default config', async () => {
        const server = createServer();
        const port = await listenOnAvailablePort(server);
        /** Nothing may listen on the port, or the restart would kill this test's own process. */
        await closeServer(server);
        const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ensure-service-'));
        const logDirPath = join(temporaryDirectory, 'logs');

        await writeDefaultConfig(temporaryDirectory, {
            services: {
                'test-service': createCheckServerOptions({
                    logDirPath,
                    lockFilePath: join(temporaryDirectory, 'ensure.lock'),
                    port,
                }),
            },
        });

        try {
            const {error, stdout} = await runEnsureServiceCli(
                [
                    'restart',
                    'test-service',
                ],
                {
                    ...process.env,
                    HOME: temporaryDirectory,
                },
            );

            assert.isUndefined(error);
            assert.isTrue(stdout.includes("Restarted 'test-service'."));
            assert.isLengthExactly(await readdir(logDirPath), 1);
        } finally {
            await rm(temporaryDirectory, {
                force: true,
                recursive: true,
            });
        }
    });

    it('restarts the remaining services when one is locked', async () => {
        const server = createServer();
        const port = await listenOnAvailablePort(server);
        /** Nothing may listen on the port, or the restart would kill this test's own process. */
        await closeServer(server);
        const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ensure-service-'));
        const lockedServiceLockPath = join(temporaryDirectory, 'locked.lock');

        await writeFile(lockedServiceLockPath, '');
        await writeDefaultConfig(temporaryDirectory, {
            services: {
                'locked-service': createCheckServerOptions({
                    logDirPath: join(temporaryDirectory, 'locked-logs'),
                    lockFilePath: lockedServiceLockPath,
                    port: 3000,
                }),
                'test-service': createCheckServerOptions({
                    logDirPath: join(temporaryDirectory, 'logs'),
                    lockFilePath: join(temporaryDirectory, 'ensure.lock'),
                    port,
                }),
            },
        });

        try {
            const {error, stderr, stdout} = await runEnsureServiceCli(
                [
                    'restart',
                    'locked-service',
                    'test-service',
                ],
                {
                    ...process.env,
                    HOME: temporaryDirectory,
                },
            );

            assert.isDefined(error);
            assert.isTrue(stderr.includes("Failed to restart 'locked-service'"));
            assert.isTrue(stdout.includes("Restarted 'test-service'."));
            await access(lockedServiceLockPath);
        } finally {
            await rm(temporaryDirectory, {
                force: true,
                recursive: true,
            });
        }
    });

    it('rejects restarting a service that is not in the default config', async () => {
        const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ensure-service-'));
        const logDirPath = join(temporaryDirectory, 'logs');

        await writeDefaultConfig(temporaryDirectory, {
            services: {
                'test-service': createCheckServerOptions({
                    logDirPath,
                    lockFilePath: join(temporaryDirectory, 'ensure.lock'),
                    port: 3000,
                }),
            },
        });

        try {
            const {error, stderr} = await runEnsureServiceCli(
                [
                    'restart',
                    'test-service',
                    'missing-service',
                ],
                {
                    ...process.env,
                    HOME: temporaryDirectory,
                },
            );

            assert.isDefined(error);
            assert.isTrue(stderr.includes("No service named 'missing-service'"));
            await assert.throws(access(logDirPath));
        } finally {
            await rm(temporaryDirectory, {
                force: true,
                recursive: true,
            });
        }
    });

    it('lists configured services without found processes with their health and latest log', async () => {
        const server = createServer((_request, response) => {
            response.end();
        });
        const healthyPort = await listenOnAvailablePort(server);
        const closedServer = createServer();
        const unhealthyPort = await listenOnAvailablePort(closedServer);
        await closeServer(closedServer);
        const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ensure-service-'));

        await mkdir(join(temporaryDirectory, 'unhealthy-logs'));
        await writeFile(join(temporaryDirectory, 'unhealthy-logs', 'service-1.log'), '');
        await writeDefaultConfig(temporaryDirectory, {
            services: {
                'healthy-service': createCheckServerOptions({
                    logDirPath: join(temporaryDirectory, 'healthy-logs'),
                    lockFilePath: join(temporaryDirectory, 'healthy.lock'),
                    port: healthyPort,
                }),
                'unhealthy-service': createCheckServerOptions({
                    logDirPath: join(temporaryDirectory, 'unhealthy-logs'),
                    lockFilePath: join(temporaryDirectory, 'unhealthy.lock'),
                    port: unhealthyPort,
                }),
            },
        });

        try {
            const {error, stdout} = await runEnsureServiceCli('list', {
                ...process.env,
                HOME: temporaryDirectory,
            });

            assert.isUndefined(error);
            assert.isTrue(
                stdout.includes(
                    `${logColors.bold}healthy-service${logColors.normalWeight} (healthy)`,
                ),
            );
            assert.isTrue(
                stdout.includes(
                    `${logColors.bold}unhealthy-service${logColors.normalWeight} (unhealthy)`,
                ),
            );
            assert.isTrue(
                stdout.includes(
                    'no running process found. Latest log: ~/unhealthy-logs/service-1.log',
                ),
            );
        } finally {
            await closeServer(server);
            await rm(temporaryDirectory, {
                force: true,
                recursive: true,
            });
        }
    });

    it('lists the processes of a configured service that ensure-service started', async () => {
        const server = createServer();
        const port = await listenOnAvailablePort(server);
        /** Nothing may listen on the port, or the restart would kill this test's own process. */
        await closeServer(server);
        const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ensure-service-'));
        const serviceName = `list-test-${port}`;
        const env = {
            ...process.env,
            HOME: temporaryDirectory,
        };

        await writeDefaultConfig(temporaryDirectory, {
            services: {
                [serviceName]: {
                    ...createCheckServerOptions({
                        logDirPath: join(temporaryDirectory, 'logs'),
                        lockFilePath: join(temporaryDirectory, 'ensure.lock'),
                        port,
                    }),
                    serviceStartCommand: `${shellQuote(process.execPath)} -e 'setInterval(() => {}, 1000)'`,
                },
            },
        });

        try {
            assert.isUndefined(
                (
                    await runEnsureServiceCli(
                        [
                            'restart',
                            serviceName,
                        ],
                        env,
                    )
                ).error,
            );

            const {error, stdout} = await runEnsureServiceCli('list', env);

            assert.isUndefined(error);
            assert.isTrue(
                stdout.includes(
                    `${logColors.bold}${serviceName}${logColors.normalWeight} (2 processes)`,
                ),
            );
        } finally {
            await killServiceProcessGroups(serviceName);
            await rm(temporaryDirectory, {
                force: true,
                recursive: true,
            });
        }
    });

    it('reports that no services are configured when the default config is missing', async () => {
        const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ensure-service-'));
        const env = {
            ...process.env,
            HOME: temporaryDirectory,
        };

        try {
            const listResult = await runEnsureServiceCli('list', env);
            const restartResult = await runEnsureServiceCli('restart', env);

            assert.isUndefined(listResult.error);
            assert.isUndefined(restartResult.error);
            assert.isTrue(
                [
                    restartResult.stdout,
                    restartResult.stderr,
                ]
                    .join('')
                    .includes('No services are configured in'),
            );
            assert.isEmpty(await readdir(temporaryDirectory));
        } finally {
            await rm(temporaryDirectory, {
                force: true,
                recursive: true,
            });
        }
    });

    it('rejects installing an invalid default config, before changing anything', async () => {
        const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ensure-service-'));
        const configDirectory = join(temporaryDirectory, '.config', 'ensure-service');
        const invalidConfig = 'not a config';
        await mkdir(configDirectory, {
            recursive: true,
        });
        await writeFile(join(configDirectory, 'config.json'), invalidConfig);

        try {
            const {error} = await runEnsureServiceCli('install', {
                ...process.env,
                HOME: temporaryDirectory,
            });

            assert.isDefined(error);
            assert.deepEquals(await readdir(temporaryDirectory), ['.config']);
            assert.strictEquals(
                await readFile(join(configDirectory, 'config.json'), 'utf8'),
                invalidConfig,
            );
        } finally {
            await rm(temporaryDirectory, {
                force: true,
                recursive: true,
            });
        }
    });
});
