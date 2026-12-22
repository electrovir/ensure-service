import {shellQuote} from '@augment-vir/common';
import {CliCommand} from './cli-command.js';

const everyMinuteCronSchedule = '* * * * * ';
const ensureServiceCommandPrefix = 'ensure-service ';

/**
 * Create the shell command that the cron entry and the macOS LaunchAgent run.
 *
 * @category Internal
 */
export function createEnsureServiceCommand(configPath: string) {
    return `${ensureServiceCommandPrefix}${CliCommand.Ensure} ${shellQuote(configPath)}`;
}

/**
 * Create the idempotent crontab content that runs ensure-service once per minute: shell setup at
 * the top and the ensure-service entry last. Existing setup lines and entries are replaced.
 *
 * @category Internal
 */
export function createEnsureServiceCrontab({
    configPath,
    currentCrontab,
    homePath,
}: Readonly<{
    configPath: string;
    currentCrontab: string;
    homePath: string;
}>) {
    const environmentLines = [
        'SHELL=/bin/bash',
        `HOME=${homePath}`,
        'BASH_ENV=$HOME/.bashrc',
    ];
    const retainedCrontab = currentCrontab
        .split('\n')
        .filter((line) => {
            return (
                !environmentLines.includes(line) &&
                !line.startsWith(everyMinuteCronSchedule + ensureServiceCommandPrefix)
            );
        })
        .join('\n')
        .trim();

    return (
        [
            ...environmentLines,
            '',
            ...(retainedCrontab
                ? [
                      retainedCrontab,
                  ]
                : []),
            everyMinuteCronSchedule + createEnsureServiceCommand(configPath),
        ].join('\n') + '\n'
    );
}
