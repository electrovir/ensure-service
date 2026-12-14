// cspell:word bootout

import {log, shellQuote, wrapInTry} from '@augment-vir/common';
import {runShellCommand} from '@augment-vir/node';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir, userInfo} from 'node:os';
import {dirname, join} from 'node:path';
import {createEnsureServiceCrontab} from './cron.js';
import {
    createEnsureServiceLaunchAgentPath,
    createEnsureServiceLaunchAgentPlist,
    ensureServiceLaunchAgentLabel,
} from './launch-agent.js';

/**
 * Add the managed ensure-service command and shell environment to the user's crontab.
 *
 * @category Internal
 * @returns Whether the crontab was changed. It is left alone when it already matches.
 */
export async function installEnsureServiceCron({
    configPath,
    homePath,
}: Readonly<{
    configPath: string;
    homePath: string;
}>) {
    return await updateCrontab((currentCrontab) => {
        return createEnsureServiceCrontab({
            configPath,
            currentCrontab,
            homePath,
        });
    });
}

/**
 * Install and load the macOS LaunchAgent from {@link createEnsureServiceLaunchAgentPlist}.
 *
 * @category Internal
 * @returns Whether the LaunchAgent was changed. It is left alone when it already matches and is
 *   loaded.
 */
export async function installEnsureServiceLaunchAgent({
    configPath,
    homePath,
}: Readonly<{
    configPath: string;
    homePath: string;
}>) {
    const plistPath = createEnsureServiceLaunchAgentPath(homePath);
    const plist = createEnsureServiceLaunchAgentPlist({
        configPath,
        homePath,
    });

    const domain = `gui/${userInfo().uid}`;
    const serviceTarget = `${domain}/${ensureServiceLaunchAgentLabel}`;

    if (
        (await wrapInTry(() => readFile(plistPath, 'utf8'), {
            fallbackValue: undefined,
        })) === plist &&
        !(await runShellCommand(`launchctl print ${serviceTarget}`)).error
    ) {
        return false;
    }

    await mkdir(dirname(plistPath), {
        recursive: true,
    });
    await writeFile(plistPath, plist);

    /** Fails when the agent is not loaded yet, which is fine. */
    await runShellCommand(`launchctl bootout ${serviceTarget}`);
    await runShellCommand(`launchctl bootstrap ${domain} ${shellQuote(plistPath)}`, {
        hookUpToConsole: true,
        rejectOnError: true,
    });

    return true;
}

async function updateCrontab(createNewCrontab: (currentCrontab: string) => string) {
    const crontabOutput = await runShellCommand('crontab -l');

    if (crontabOutput.error && !crontabOutput.stderr.includes('no crontab')) {
        log.error('Unable to read the current crontab.');
        return false;
    }

    const currentCrontab = crontabOutput.error ? '' : crontabOutput.stdout;
    const newCrontab = createNewCrontab(currentCrontab);

    if (newCrontab.trim() === currentCrontab.trim()) {
        return false;
    }

    const temporaryDirectory = await mkdtemp(join(tmpdir(), 'ensure-service-'));
    const crontabFilePath = join(temporaryDirectory, 'crontab');

    try {
        await writeFile(crontabFilePath, newCrontab);
        await runShellCommand(
            [
                'crontab',
                shellQuote(crontabFilePath),
            ].join(' '),
            {
                hookUpToConsole: true,
                rejectOnError: true,
            },
        );
    } finally {
        await rm(temporaryDirectory, {
            force: true,
            recursive: true,
        });
    }

    return true;
}
