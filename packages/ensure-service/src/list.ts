import {
    arrayToObject,
    getObjectTypedEntries,
    getObjectTypedKeys,
    log,
    LogColorKey,
    logColors,
} from '@augment-vir/common';
import {homedir} from 'node:os';
import {loadDefaultConfigServices} from './config.js';
import {listServiceProcessGroups, type parseServiceProcessGroups} from './process.js';
import {runHealthCheck, serviceProcessLabelPrefix} from './service.js';

/**
 * Log every service in the default config, plus any other running service that ensure-service
 * started. Services that ensure-service started are listed with their processes. The rest are
 * listed with their health check result, since their processes cannot be found.
 *
 * @category Main
 * @throws Error if the default config file is missing or invalid.
 */
export async function runList() {
    const processGroups = await listServiceProcessGroups();
    const startedServiceNames = processGroups.map(({serviceName}) => serviceName);

    formatServiceProcessList({
        notStartedServiceHealth: await arrayToObject(
            getObjectTypedEntries(await loadDefaultConfigServices()),
            async ([
                serviceName,
                service,
            ]) => {
                return startedServiceNames.includes(serviceName)
                    ? undefined
                    : {
                          key: serviceName,
                          value: await runHealthCheck(service),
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
 * `notStartedServiceHealth` gets a block with its health instead, sorted in among the others by
 * name.
 *
 * @category Internal
 */
export function formatServiceProcessList({
    notStartedServiceHealth,
    homePath,
    processGroups,
}: Readonly<{
    /** Health check results of configured services that ensure-service did not start. */
    notStartedServiceHealth: Readonly<Record<string, boolean>>;
    homePath: string;
    processGroups: ReadonlyArray<Readonly<ReturnType<typeof parseServiceProcessGroups>[number]>>;
}>) {
    const notStartedServiceNames = getObjectTypedKeys(notStartedServiceHealth);

    if (!processGroups.length && !notStartedServiceNames.length) {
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

    const notStartedServiceBlocks = notStartedServiceNames.map((serviceName) => {
        return {
            serviceName,
            summary: notStartedServiceHealth[serviceName] ? 'healthy' : 'unhealthy',
            details: [
                '  not started by ensure-service, so its processes cannot be listed',
            ],
        };
    });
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
                            return word.startsWith(homePath)
                                ? `~${word.slice(homePath.length)}`
                                : word;
                        })
                        .join(' ')}`;
                }),
            ],
        };
    });

    return [
        ...processGroupBlocks,
        ...notStartedServiceBlocks,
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

function cleanServiceShellCommand(command: string) {
    /** `ps` prints the newline before the wrapper's `exit $?` as `\012`. */
    return (
        new RegExp(
            String.raw`^/bin/sh -c (.*)(?:\\012|\n)exit \$\? ${serviceProcessLabelPrefix}\S+$`,
            's',
        ).exec(command)?.[1] || command
    );
}
