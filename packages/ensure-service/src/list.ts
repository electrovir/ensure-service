import {check} from '@augment-vir/assert';
import {
    arrayToObject,
    getObjectTypedEntries,
    log,
    LogColorKey,
    logColors,
} from '@augment-vir/common';
import {homedir} from 'node:os';
import {loadDefaultConfigServices} from './config.js';
import {listServiceProcessGroups, type parseServiceProcessGroups} from './process.js';
import {findLatestLogPath, runHealthCheck, serviceProcessLabelPrefix} from './service.js';

/**
 * Log every service in the default config, plus any other running service that ensure-service
 * started. Services with a running process group labeled by ensure-service are listed with their
 * processes. The rest are listed with their health check result and, when unhealthy, their latest
 * log.
 *
 * @category Main
 * @throws Error if the default config file is invalid.
 */
export async function runList() {
    const processGroups = await listServiceProcessGroups();
    const foundServiceNames = processGroups.map(({serviceName}) => serviceName);

    formatServiceProcessList({
        servicesWithoutFoundProcesses: await arrayToObject(
            getObjectTypedEntries(await loadDefaultConfigServices()),
            async ([
                serviceName,
                service,
            ]) => {
                return foundServiceNames.includes(serviceName)
                    ? undefined
                    : {
                          key: serviceName,
                          value: {
                              isHealthy: await runHealthCheck(service),
                              latestLogPath: await findLatestLogPath(service.logDirPath),
                          },
                      };
            },
            {
                useRequired: true,
            },
        ),
        homePath: homedir(),
        processGroups,
    }).forEach(({colorKey, text}) => {
        log[colorKey](text);
    });
}

/**
 * Format {@link parseServiceProcessGroups} results for `ensure-service list` as lines to pass to the
 * matching `log` method: one block per service with a header, the command that stops it, and one
 * line per process. The leading shell's line shows the service's start command without the wrapper
 * ensure-service adds, and `homePath` is shortened to `~`. Each service in
 * `servicesWithoutFoundProcesses` gets a block with its health instead, sorted in among the others
 * by name.
 *
 * @category Internal
 */
export function formatServiceProcessList({
    servicesWithoutFoundProcesses,
    homePath,
    processGroups,
}: Readonly<{
    /**
     * Configured services with no running process group labeled by ensure-service. An unhealthy one
     * may have crashed or never been started. A healthy one was started some other way or no longer
     * has its labeled shell.
     */
    servicesWithoutFoundProcesses: Readonly<
        Record<
            string,
            Readonly<{
                isHealthy: boolean;
                latestLogPath: string | undefined;
            }>
        >
    >;
    homePath: string;
    processGroups: ReadonlyArray<Readonly<ReturnType<typeof parseServiceProcessGroups>[number]>>;
}>) {
    const servicesWithoutFoundProcessesEntries = getObjectTypedEntries(
        servicesWithoutFoundProcesses,
    );

    if (!processGroups.length && !servicesWithoutFoundProcessesEntries.length) {
        return [
            {
                colorKey: LogColorKey.Warning,
                text: 'No services are configured or started by ensure-service.',
            },
        ];
    }

    const processIdWidth = Math.max(
        ...processGroups.flatMap(({processes}) => {
            return processes.map(({processId}) => String(processId).length);
        }),
    );

    const withoutFoundProcessesBlocks = servicesWithoutFoundProcessesEntries.map(
        ([
            serviceName,
            {isHealthy, latestLogPath},
        ]) => {
            return {
                serviceName,
                summary: isHealthy ? 'healthy' : 'unhealthy',
                details: [
                    isHealthy
                        ? '  running, but not in a process ensure-service can list'
                        : [
                              '  no running process found',
                              latestLogPath &&
                                  `Latest log: ${shortenHomePath({
                                      homePath,
                                      path: latestLogPath,
                                  })}`,
                          ]
                              .filter(check.isTruthy)
                              .join('. '),
                ],
            };
        },
    );
    const processGroupBlocks = processGroups.map(({processes, processGroupIds, serviceName}) => {
        return {
            serviceName,
            summary: `${processes.length} ${processes.length === 1 ? 'process' : 'processes'}`,
            details: [
                [
                    '  stop: kill --',
                    ...processGroupIds.map((processGroupId) => -processGroupId),
                ].join(' '),
                ...processes.map(({command, processId}) => {
                    return `  ${String(processId).padEnd(processIdWidth)}  ${cleanServiceShellCommand(
                        command,
                    )
                        .split(' ')
                        .map((word) => {
                            return shortenHomePath({
                                homePath,
                                path: word,
                            });
                        })
                        .join(' ')}`;
                }),
            ],
        };
    });

    return [
        ...processGroupBlocks,
        ...withoutFoundProcessesBlocks,
    ]
        .toSorted((first, second) => first.serviceName.localeCompare(second.serviceName))
        .flatMap(({details, serviceName, summary}) => {
            return [
                {
                    colorKey: LogColorKey.Plain,
                    text: '',
                },
                {
                    colorKey: LogColorKey.Info,
                    text: `${logColors.bold}${serviceName}${logColors.normalWeight} (${summary})`,
                },
                ...details.map((detail) => {
                    return {
                        colorKey: LogColorKey.Faint,
                        text: detail,
                    };
                }),
            ];
        });
}

function shortenHomePath({
    homePath,
    path,
}: Readonly<{
    homePath: string;
    path: string;
}>) {
    return path === homePath || path.startsWith(`${homePath}/`)
        ? `~${path.slice(homePath.length)}`
        : path;
}

function cleanServiceShellCommand(command: string) {
    /** `ps` prints the newline before the wrapper's `exit $?` as `\012`. */
    return (
        new RegExp(
            String.raw`^/bin/sh -c (.*)(?:\\012|\n)exit \$\? ${serviceProcessLabelPrefix}\S+$`,
            's',
        ).exec(command)?.[1] || command
    );
}
