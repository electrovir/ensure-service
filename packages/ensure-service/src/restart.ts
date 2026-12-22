import {assertWrap, check} from '@augment-vir/assert';
import {
    awaitedBlockingMap,
    combineErrors,
    ensureErrorAndPrependMessage,
    getObjectTypedKeys,
    log,
} from '@augment-vir/common';
import {checkbox} from '@inquirer/prompts';
import {rm} from 'node:fs/promises';
import {defaultConfigPath, loadDefaultConfigServices, type Service} from './config.js';
import {restartService} from './ensure.js';
import {acquireLock} from './file.js';

/**
 * Restart each named service from the default config, whether or not it is healthy. When no names
 * are given, asks which services to restart, or logs a warning when none are configured.
 *
 * @category Main
 * @throws Error before restarting anything if a name is not in the config.
 * @throws Error after trying every service if any failed to restart, such as one being checked by
 *   another ensure-service run at the same time.
 */
export async function runRestart(serviceNames: ReadonlyArray<string>) {
    const services = await loadDefaultConfigServices();
    const configServiceNames = getObjectTypedKeys(services);

    const missingServiceNames = serviceNames.filter(
        (serviceName) => !configServiceNames.includes(serviceName),
    );

    if (missingServiceNames.length) {
        throw new Error(
            `No service named '${missingServiceNames.join("', '")}' in ${defaultConfigPath}.`,
        );
    } else if (!configServiceNames.length) {
        log.warning(`No services are configured in ${defaultConfigPath}.`);
        return;
    }

    const selectedServiceNames = serviceNames.length
        ? serviceNames
        : await checkbox({
              message: 'Services to restart:',
              choices: configServiceNames,
              required: true,
          });

    const errors = (
        await awaitedBlockingMap(selectedServiceNames, async (serviceName) => {
            try {
                await lockAndRestartService({
                    ...assertWrap.isDefined(services[serviceName]),
                    serviceName,
                });
                return undefined;
            } catch (error) {
                return ensureErrorAndPrependMessage(error, `Failed to restart '${serviceName}'`);
            }
        })
    ).filter(check.isDefined);

    if (errors.length) {
        throw combineErrors(errors);
    }
}

async function lockAndRestartService(service: Readonly<Service & {serviceName: string}>) {
    if (!(await acquireLock(service.lockFilePath, service.serviceStartTimeout))) {
        throw new Error('It is being checked by another ensure-service run. Try again shortly.');
    }

    try {
        const {logPath} = await restartService(service);

        log.success(`Restarted '${service.serviceName}'. Logs: ${logPath}`);
    } finally {
        await rm(service.lockFilePath, {
            force: true,
        });
    }
}
