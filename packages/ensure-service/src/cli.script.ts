#!/usr/bin/env node

/** The `ensure-service` CLI. Runs the {@link CliCommand} given as the first argument. */

import {assert} from '@augment-vir/assert';
import {getObjectTypedKeys, getObjectTypedValues, log} from '@augment-vir/common';
import {parseArgs} from 'cli-vir';
import {loadConfig} from 'config-vir';
import {resolve} from 'node:path';
import {CliCommand} from './cli-command.js';
import {configShape, defaultConfigPath} from './config.js';
import {ensureServices} from './ensure.js';
import {revealFile} from './file.js';
import {createInitParams, initArgs, runInit} from './init.js';
import {runList} from './list.js';
import {runRestart} from './restart.js';
import {installEnsureService} from './setup.js';

const commandDescriptions: Record<CliCommand, string> = {
    [CliCommand.Ensure]: `'${CliCommand.Ensure} <config-path>' checks every service in a JSON, YAML, TOML, JavaScript, or TypeScript config file once and restarts the unhealthy ones.`,
    [CliCommand.Init]: `'${CliCommand.Init}' adds the current directory as a service in the default config file and runs that config once per minute.`,
    [CliCommand.Install]: `'${CliCommand.Install}' only runs the default config file once per minute, creating it with no services if it is missing.`,
    [CliCommand.List]: `'${CliCommand.List}' lists every service in the default config file, with the running processes that ensure-service finds for each one, or its health when none are found.`,
    [CliCommand.Restart]: `'${CliCommand.Restart} [service-names...]' restarts services from the default config file.`,
    [CliCommand.Config]: `'${CliCommand.Config}' shows the default config file in your file explorer.`,
};

async function ensureConfigServices(resolvedConfigPath: string) {
    const config = await loadConfig({
        configPath: resolvedConfigPath,
        configShape,
    });

    const results = await ensureServices(config);
    const failedServiceNames = getObjectTypedKeys(results).filter(
        (serviceName) => results[serviceName] instanceof Error,
    );

    if (failedServiceNames.length) {
        throw new AggregateError(
            failedServiceNames.map((serviceName) => results[serviceName]),
            `Failed to ensure services: ${failedServiceNames.join(', ')}.`,
        );
    }
}

try {
    const {command, commandArgs, ...initArgValues} = parseArgs(
        process.argv,
        {
            command: {
                position: 0,
                required: true,
                type: CliCommand,
                description: [
                    'The command to run:',
                    ...getObjectTypedValues(commandDescriptions),
                ].join('\n'),
            },
            commandArgs: {
                position: {
                    rest: true,
                },
                description: `
                    With 'ensure', the path to the config file.
                    With 'restart', the names of the services to restart. When omitted, asks which services to restart.
                `,
            },
            ...initArgs,
        },
        {
            binName: 'ensure-service',
            importMeta: import.meta,
            packageJsonPath: resolve(import.meta.dirname, '..', 'package.json'),
        },
    );

    const commandHandlers: Record<CliCommand, () => Promise<void>> = {
        async [CliCommand.Ensure]() {
            assert.isLengthExactly(
                commandArgs,
                1,
                `'${CliCommand.Ensure}' requires exactly one config file path`,
            );
            await ensureConfigServices(resolve(commandArgs[0]));
        },
        async [CliCommand.Init]() {
            await runInit(createInitParams(initArgValues));
        },
        async [CliCommand.Install]() {
            log.success((await installEnsureService()).join('\n'));
        },
        [CliCommand.List]: runList,
        async [CliCommand.Restart]() {
            await runRestart(commandArgs);
        },
        async [CliCommand.Config]() {
            await revealFile(defaultConfigPath);
        },
    };

    await commandHandlers[command]();

    process.exit(0);
} catch (error) {
    log.error(error);
    process.exit(1);
}
